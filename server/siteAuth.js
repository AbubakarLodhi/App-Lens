import { detectAccessGate, isTurnstileSatisfied, waitForAccessGate } from "./accessGate.js";
import {
  closeBrowserSafely,
  connectToChrome,
  launchDetachedChrome,
  newPreparedPage,
  tagChromeProcess,
} from "./puppeteerUtils.js";
import {
  consumeManualLoginContinue,
  setScanJobAwaitingLogin,
} from "./scanJobs.js";

const DEFAULT_USERNAME_SELECTORS = [
  'input[type="email"]',
  'input[name="username"]',
  'input[name="email"]',
  'input[name="user"]',
  'input[id="username"]',
  'input[id="email"]',
  'input[autocomplete="username"]',
  'input[autocomplete="email"]',
  'input[type="text"]',
];

const DEFAULT_PASSWORD_SELECTORS = [
  'input[type="password"]',
  'input[name="password"]',
  'input[id="password"]',
  'input[autocomplete="current-password"]',
];

const DEFAULT_SUBMIT_SELECTORS = [
  'button[type="submit"]',
  'input[type="submit"]',
  'button[name="login"]',
  'button[id="login"]',
];

const LOGIN_PATH_CANDIDATES = [
  "/login",
  "/signin",
  "/sign-in",
  "/auth/login",
  "/account/login",
  "/user/login",
];

const LOGIN_LINK_PATTERN = /log\s*in|sign\s*in|signin|sign-in/i;
const SUBMIT_TEXT_PATTERN = /sign\s*in|log\s*in|^login$|submit|continue/i;

export function isAuthEnabled(auth) {
  if (!auth?.enabled) return false;
  if (!(auth?.loginUrl || auth?.targetUrl)) return false;
  if (auth?.manualLogin) return true;
  return !!(auth?.username && auth?.password);
}

export function isLoginPath(pathname) {
  return /\/login|\/signin|sign-in|\/auth(?:\/|$)/i.test(pathname || "");
}

export function resolvePostLoginTargetUrl(targetUrl = "", loginUrl = "") {
  const candidate = (targetUrl || loginUrl || "").trim();
  if (!candidate) return "";

  try {
    const url = new URL(candidate);
    let loginRef = url;
    try {
      if (loginUrl?.trim()) loginRef = new URL(loginUrl.trim());
    } catch {
      // keep url
    }

    if (!isLoginPath(url.pathname)) {
      return url.href;
    }

    for (const key of ["redirect", "next", "returnUrl", "return_to", "continue"]) {
      const value = loginRef.searchParams.get(key) || url.searchParams.get(key);
      if (value) {
        return new URL(value, loginRef.origin).href;
      }
    }

    return `${url.origin}/`;
  } catch {
    return candidate;
  }
}

export function normalizeAuth(auth, targetUrl = "") {
  if (!auth) return null;
  const loginUrl = (auth.loginUrl || targetUrl || "").trim();
  const rawTarget = (targetUrl || auth.targetUrl || loginUrl).trim();
  const resolvedTarget = resolvePostLoginTargetUrl(rawTarget, loginUrl);
  return {
    enabled: !!auth.enabled,
    loginUrl,
    username: auth.username ?? "",
    password: auth.password ?? "",
    usernameSelector: auth.usernameSelector?.trim() || "",
    passwordSelector: auth.passwordSelector?.trim() || "",
    submitSelector: auth.submitSelector?.trim() || "",
    loginRole: (auth.loginRole || "user").toLowerCase(),
    targetUrl: resolvedTarget || rawTarget,
    manualLogin: !!auth.manualLogin,
    cfClearance: (auth.cfClearance ?? "").trim(),
  };
}

async function isVisibleHandle(page, handle) {
  return page.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.visibility !== "hidden" &&
      style.display !== "none" &&
      style.pointerEvents !== "none"
    );
  }, handle);
}

/** Reject emails/passwords accidentally saved as CSS selectors. */
function isUsableCssSelector(selector) {
  const value = typeof selector === "string" ? selector.trim() : "";
  if (!value) return false;
  // Emails / raw values are not selectors
  if (value.includes("@") && !/\[.*=.*@/.test(value)) return false;
  if (/\s{2,}/.test(value)) return false;
  if (value.length > 200) return false;
  // Must look like a CSS selector fragment
  if (!/^[a-zA-Z0-9#.[\]:*='"_()\s\\-]+$/.test(value)) return false;
  return true;
}

function sanitizeSelectorList(customSelector, defaults) {
  const custom = typeof customSelector === "string" ? customSelector.trim() : "";
  if (custom && isUsableCssSelector(custom)) return [custom];
  return defaults;
}

async function queryFirstVisible(page, selectors) {
  for (const selector of selectors) {
    if (!isUsableCssSelector(selector)) continue;
    let handles = [];
    try {
      handles = await page.$$(selector);
    } catch {
      // Invalid selector — skip
      continue;
    }
    for (const handle of handles) {
      if (await isVisibleHandle(page, handle)) {
        return { handle, selector };
      }
    }
  }
  return null;
}

async function waitForVisiblePassword(page, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const match = await queryFirstVisible(page, DEFAULT_PASSWORD_SELECTORS);
    if (match) return match;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return null;
}

async function fillField(page, handle, value) {
  await handle.focus().catch(() => {});
  await handle.evaluate((el, val) => {
    el.focus();
    const proto =
      el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) {
      setter.call(el, val);
    } else {
      el.value = val;
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);

  const applied = await handle.evaluate((el, val) => el.value === val, value);
  if (!applied) {
    await handle.click({ clickCount: 3 });
    await handle.evaluate((el) => {
      el.value = "";
    });
    await handle.type(value, { delay: 15 });
  }
}

async function selectLoginRole(page, preferredRole = "user") {
  const selected = await page.evaluate((role) => {
    const roleButtons = Array.from(document.querySelectorAll("button")).filter((btn) =>
      /^(user|expert|publisher)$/i.test((btn.textContent ?? "").trim()),
    );
    if (roleButtons.length === 0) return null;

    const normalized = String(role || "user").toLowerCase();
    const preferred =
      roleButtons.find((btn) => (btn.textContent ?? "").trim().toLowerCase() === normalized) ??
      roleButtons.find((btn) => /^user$/i.test((btn.textContent ?? "").trim())) ??
      roleButtons[0];
    preferred.click();
    return (preferred.textContent ?? "").trim();
  }, preferredRole);

  if (selected) {
    await new Promise((resolve) => setTimeout(resolve, 400));
  }

  return selected;
}

function isAuthLoginResponse(response) {
  const url = response.url();
  const method = response.request().method();
  return method === "POST" && /\/api\/auth\/|\/auth\/|\/login|signin|session/i.test(url);
}

async function readLoginApiResult(response) {
  if (!response) return { success: null, message: null };

  try {
    const data = await response.json();
    const success = data.success ?? response.ok();
    const message = data.error || data.message || null;
    return { success, message };
  } catch {
    return { success: response.ok(), message: null };
  }
}

async function extractLoginErrorFromPage(page) {
  return page.evaluate(() => {
    const patterns = [
      /invalid (?:email|username) or password/i,
      /invalid credentials/i,
      /incorrect (?:email|username|password)/i,
      /wrong password/i,
      /authentication failed/i,
      /account (?:is )?locked/i,
      /too many attempts/i,
      /unauthorized/i,
    ];
    const text = document.body.innerText;
    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match) return match[0];
    }
    return null;
  });
}

async function waitForLoginOutcome(page, passwordSelectors, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const domError = await extractLoginErrorFromPage(page);
    if (domError) return { status: "error", message: domError };

    const stillOnLogin = await queryFirstVisible(page, passwordSelectors);
    if (!stillOnLogin) return { status: "success" };

    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return { status: "pending" };
}

async function navigateAfterLogin(page, targetUrl, loginUrl, onStep, accessGateOptions = {}) {
  const destination = resolvePostLoginTargetUrl(targetUrl, loginUrl) || targetUrl;
  let target;
  try {
    target = new URL(destination);
  } catch {
    return page.url();
  }

  const current = page.url();
  let currentPath = "/";
  try {
    currentPath = new URL(current).pathname;
  } catch {
    // keep default
  }

  const onLoginScreen =
    isLoginPath(currentPath) || (await queryFirstVisible(page, DEFAULT_PASSWORD_SELECTORS));

  if (isLoginPath(target.pathname)) {
    if (!onLoginScreen) {
      onStep?.(`Signed in — staying at ${current}`);
      return current;
    }
    throw new Error(
      "Login did not complete. Check credentials, or set Base URL to the page after login (not /login).",
    );
  }

  const sameDestination =
    current === target.href ||
    (new URL(current).pathname === target.pathname && !onLoginScreen);

  if (sameDestination && !onLoginScreen) {
    onStep?.(`Already on target page: ${current}`);
    return current;
  }

  onStep?.(`Opening target page after login: ${target.href}`);
  await page.goto(target.href, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForNetworkIdle({ idleTime: 500, timeout: 8000 }).catch(() => {});
  await waitForAccessGate(page, accessGateOptions);

  const landedOnLogin = isLoginPath(new URL(page.url()).pathname);
  if (landedOnLogin) {
    throw new Error(
      `Login appeared to succeed but ${target.href} redirected back to the login page. Check credentials or account access.`,
    );
  }

  return page.url();
}

async function verifyLoginSucceeded(page, loginUrl, passwordSelectors, apiResult) {
  if (apiResult?.success === false) {
    throw new Error(apiResult.message || "Login rejected by the server.");
  }

  if (apiResult?.success === true) {
    return true;
  }

  await page.waitForNetworkIdle({ idleTime: 500, timeout: 8000 }).catch(() => {});

  const cookies = await page.cookies();
  const hasAuthCookie = cookies.some((cookie) => /token|session|auth|jwt|sid/i.test(cookie.name));

  let currentUrl;
  try {
    currentUrl = new URL(page.url());
  } catch {
    currentUrl = null;
  }

  let loginPath;
  try {
    loginPath = new URL(loginUrl).pathname;
  } catch {
    loginPath = "/login";
  }

  const leftLogin =
    currentUrl && currentUrl.pathname !== loginPath && !page.url().includes("/login");

  if (hasAuthCookie || leftLogin) {
    return true;
  }

  const domError = await extractLoginErrorFromPage(page);
  if (domError) {
    throw new Error(domError);
  }

  if (apiResult?.message) {
    throw new Error(apiResult.message);
  }

  const stillOnLogin = await queryFirstVisible(page, passwordSelectors);
  if (stillOnLogin) {
    const unlocked = await isLoginSubmitUnlocked(page).catch(() => null);
    if (unlocked === false) {
      throw new Error(
        "Login failed — Cloudflare Turnstile did not complete (Sign in stayed disabled). Wait for Success in the Chrome window, or enable Force manual sign-in.",
      );
    }
    const turnstilePending = await pageHasTurnstileWidget(page);
    const turnstileOk = turnstilePending
      ? await isTurnstileReadyForSubmit(page).catch(() => false)
      : true;
    if (turnstilePending && !turnstileOk) {
      throw new Error(
        "Login failed — Cloudflare Turnstile was not completed. Wait for Success in Chrome (cf_clearance does not unlock Sign in on this site).",
      );
    }
    throw new Error(
      "Login failed — the site still shows the login form. Double-check email, password, and account type (User/Expert/Publisher) in Project settings.",
    );
  }

  return true;
}

async function submitLoginForm(page, submitMatch, passwordMatch, loginUrl, passwordSelectors, onStep) {
  // Never click a disabled Sign in (AiyuBot keeps it disabled until Turnstile Success).
  const unlocked = await isLoginSubmitUnlocked(page).catch(() => null);
  if (unlocked === false) {
    throw new Error(
      "Cannot submit yet — Sign in is still disabled. Wait for Cloudflare Turnstile to show Success in Chrome, then run the scan again.",
    );
  }

  const loginResponsePromise = page
    .waitForResponse(isAuthLoginResponse, { timeout: 15000 })
    .catch(() => null);

  const navigationPromise = page
    .waitForNavigation({ waitUntil: "domcontentloaded", timeout: 15000 })
    .catch(() => null);

  onStep?.("Submitting login form...");
  if (submitMatch) {
    const disabled = await submitMatch.handle
      .evaluate((el) => !!(el.disabled || el.getAttribute("aria-disabled") === "true"))
      .catch(() => false);
    if (disabled) {
      throw new Error(
        "Sign in button is disabled — Cloudflare Turnstile has not passed yet. Wait for Success in Chrome, then try again.",
      );
    }
    await submitMatch.handle.click();
  } else {
    await passwordMatch.handle.press("Enter");
  }

  const [loginResponse] = await Promise.all([loginResponsePromise, navigationPromise]);
  const apiResult = await readLoginApiResult(loginResponse);

  const outcome = await waitForLoginOutcome(page, passwordSelectors);
  if (outcome.status === "error") {
    throw new Error(outcome.message);
  }

  await verifyLoginSucceeded(page, loginUrl, passwordSelectors, apiResult);
  onStep?.(`Signed in — browser is now at ${page.url()}`);
}

async function findLoginLink(page) {
  return page.evaluate(() => {
    const candidates = Array.from(document.querySelectorAll("a[href], button, [role='button']"));
    for (const el of candidates) {
      const text = (el.textContent ?? "").trim();
      const href = el.getAttribute("href") ?? "";
      const isLoginText = /^log\s*in$/i.test(text) || /^sign\s*in$/i.test(text);
      const isLoginHref = /\/login|\/signin|sign-in|\/auth/i.test(href);
      if (!isLoginText && !isLoginHref) continue;

      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (style.visibility === "hidden" || style.display === "none") continue;

      if (el.tagName === "A") {
        try {
          return { type: "link", href: new URL(href, window.location.href).href, text };
        } catch {
          continue;
        }
      }

      el.click();
      return { type: "button", text };
    }
    return null;
  });
}

async function discoverLoginPage(page, startUrl, accessGateOptions = {}) {
  let origin;
  try {
    origin = new URL(startUrl).origin;
  } catch {
    return null;
  }

  const existing = await waitForVisiblePassword(page, 1500);
  if (existing) return page.url();

  const loginLink = await findLoginLink(page);
  if (loginLink?.type === "link") {
    await page.goto(loginLink.href, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForNetworkIdle({ idleTime: 400, timeout: 5000 }).catch(() => {});
    await waitForAccessGate(page, accessGateOptions).catch(() => {});
    const found = await waitForVisiblePassword(page, 8000);
    if (found) return page.url();
  } else if (loginLink?.type === "button") {
    await page.waitForNetworkIdle({ idleTime: 400, timeout: 5000 }).catch(() => {});
    const found = await waitForVisiblePassword(page, 8000);
    if (found) return page.url();
  }

  for (const path of LOGIN_PATH_CANDIDATES) {
    const candidate = `${origin}${path}`;
    try {
      await page.goto(candidate, { waitUntil: "domcontentloaded", timeout: 20000 });
      await page.waitForNetworkIdle({ idleTime: 400, timeout: 5000 }).catch(() => {});
      await waitForAccessGate(page, accessGateOptions).catch(() => {});
      const found = await waitForVisiblePassword(page, 5000);
      if (found) return candidate;
    } catch {
      // try next candidate
    }
  }

  return null;
}

async function applyCloudflareCookie(page, loginUrl, cfClearance) {
  const value = typeof cfClearance === "string" ? cfClearance.trim() : "";
  if (!value) return false;

  let origin;
  let hostname;
  try {
    const parsed = new URL(loginUrl);
    origin = parsed.origin;
    hostname = parsed.hostname;
  } catch {
    return false;
  }

  // Cookie must be bound to the site origin before navigation for Chromium to send it.
  const cookie = {
    name: "cf_clearance",
    value,
    url: origin,
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "None",
  };

  await page.setCookie(cookie);

  const parts = hostname.split(".");
  if (parts.length > 2) {
    await page.setCookie({
      name: "cf_clearance",
      value,
      domain: `.${parts.slice(-2).join(".")}`,
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "None",
    }).catch(() => {});
  }

  return true;
}

/**
 * When cf_clearance is saved, Turnstile often passes on its own — wait briefly,
 * then continue even if the checkbox never shows Success (previous auto behavior).
 */
async function isLoginSubmitUnlocked(page) {
  return page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll("button, input[type='submit']"));
    const signInButtons = buttons.filter((btn) => {
      const text = ((btn.textContent ?? "") + " " + (btn.getAttribute("value") ?? "")).trim();
      return /sign\s*in|log\s*in|^login$/i.test(text);
    });

    // AiyuBot keeps Sign in disabled until Turnstile Success — that is the reliable signal.
    if (signInButtons.length > 0) {
      return signInButtons.some(
        (btn) => !btn.disabled && btn.getAttribute("aria-disabled") !== "true",
      );
    }

    return null;
  });
}

/**
 * Turnstile token OR unlocked Sign in button. cf_clearance alone is not enough on
 * embedded Turnstile login pages (AiyuBot) — Sign in stays disabled until Success.
 */
async function isTurnstileReadyForSubmit(page) {
  if (await isTurnstileSatisfied(page).catch(() => false)) return true;
  const unlocked = await isLoginSubmitUnlocked(page).catch(() => null);
  if (unlocked === true) return true;
  if (unlocked === false) return false;
  // No Sign in button found — fall back to token-only (already false above).
  return false;
}

async function waitForTurnstileBeforeSubmit(page, { onStep, shouldCancel }) {
  const turnstileOnPage = await pageHasTurnstileWidget(page);
  if (!turnstileOnPage) return;

  if (await isTurnstileReadyForSubmit(page)) {
    onStep?.("Turnstile ready — continuing login...");
    return;
  }

  onStep?.(
    "Waiting for Cloudflare Turnstile Success (often automatic in normal Chrome). Do not click repeatedly.",
  );

  // Do not bringToFront / click the widget — that breaks Cloudflare auto-pass.

  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    if (shouldCancel?.()) throw new Error("Scan cancelled by user.");
    if (await isTurnstileReadyForSubmit(page)) {
      onStep?.("Turnstile Success — Sign in is enabled.");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  onStep?.(
    "Turnstile still pending. Click “Verify you are human” once in Chrome if needed — AppLens continues when Sign in unlocks.",
  );

  const manualDeadline = Date.now() + 300000;
  while (Date.now() < manualDeadline) {
    if (shouldCancel?.()) throw new Error("Scan cancelled by user.");
    if (await isTurnstileReadyForSubmit(page)) {
      onStep?.("Turnstile Success — continuing login...");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }

  throw new Error(
    "Login blocked: Cloudflare Turnstile did not show Success. Refresh Chrome (Cmd+R), wait for Success, or enable Force manual sign-in in Project settings.",
  );
}

async function pickLoginTab(browser, loginPageUrl) {
  const pages = await browser.pages();
  for (const candidate of pages) {
    const url = candidate.url();
    if (!url || url.startsWith("chrome://") || url === "about:blank") continue;
    try {
      const pageHost = new URL(url).hostname;
      const loginHost = new URL(loginPageUrl).hostname;
      if (
        pageHost === loginHost ||
        pageHost.endsWith(`.${loginHost}`) ||
        loginHost.endsWith(`.${pageHost}`)
      ) {
        return candidate;
      }
    } catch {
      // keep looking
    }
  }
  return (
    pages.find((p) => {
      const url = p.url();
      return url && !url.startsWith("chrome://") && url !== "about:blank";
    }) ?? pages[0]
  );
}

/**
 * Cloudflare-safe auto login: real Chrome without Puppeteer attached so Turnstile
 * can auto-pass (same as before), then reconnect and fill saved credentials.
 */
async function authenticateWithDetachedAutoLogin(auth, options = {}) {
  const { onStep, shouldCancel, jobId = null } = options;
  const log = (message) => onStep?.(message);
  const config = normalizeAuth(auth, auth?.targetUrl || "");
  const loginPageUrl = resolveAuthLoginPageUrl(config);

  log(`Opening Cloudflare-safe Chrome for login: ${loginPageUrl}`);

  const { port, child } = await launchDetachedChrome("about:blank");
  let browser = await connectToChrome(port);
  tagChromeProcess(browser, { port, child });

  try {
    let page = await newPreparedPage(browser, { skipPatches: true });

    if (config.cfClearance) {
      const applied = await applyCloudflareCookie(page, loginPageUrl, config.cfClearance);
      if (applied) {
        log("Applied Cloudflare cookie (cf_clearance) from project settings.");
      } else {
        log("Could not apply Cloudflare cookie — check the value in Project settings.");
      }
    }

    await page.goto(loginPageUrl, { waitUntil: "domcontentloaded", timeout: 30000 });

    // Disconnect so Turnstile sees a normal browser — this is what made Success work before.
    log("Letting Cloudflare Turnstile run in normal Chrome (automation detached)...");
    await browser.disconnect().catch(() => {});
    browser = null;
    page = null;

    const quietWaitMs = 12000;
    const quietStart = Date.now();
    while (Date.now() - quietStart < quietWaitMs) {
      if (shouldCancel?.()) throw new Error("Scan cancelled by user.");
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    browser = await connectToChrome(port);
    tagChromeProcess(browser, { port, child });
    page = await pickLoginTab(browser, loginPageUrl);
    if (!page) {
      throw new Error("Chrome login tab not found after Turnstile wait.");
    }

    const passwordVisible = !!(await queryFirstVisible(page, DEFAULT_PASSWORD_SELECTORS));
    const turnstileOnPage = await pageHasTurnstileWidget(page);
    const gate = await detectAccessGate(page).catch(() => ({ blocked: false }));

    if (gate.blocked && !passwordVisible) {
      log("Cloudflare challenge still blocking — switching to manual sign-in.");
      await browser.disconnect().catch(() => {});
      return { ...(await openBrowserForAuth(auth, options)), mode: "manual" };
    }

    if (turnstileOnPage) {
      log("Login form ready — confirming Turnstile Success, then filling saved credentials.");
    } else if (config.cfClearance) {
      log("Cloudflare cookie applied — signing in with saved credentials...");
    } else {
      log("Signing in automatically with saved credentials...");
    }

    const result = await performLogin(
      page,
      {
        ...auth,
        loginUrl: loginPageUrl,
        targetUrl: config.targetUrl,
      },
      {
        navigateToTarget: true,
        liveScan: true,
        shouldCancel,
        jobId,
        forceAuto: true,
        skipInitialGoto: true,
        waitTurnstileBeforeFill: true,
      },
    );

    return {
      browser,
      page,
      finalUrl: result.finalUrl,
      title: result.title,
      mode: "auto",
    };
  } catch (err) {
    if (browser) {
      await closeBrowserSafely(browser, { timeoutMs: 5000 }).catch(() => {});
    }
    throw err;
  }
}

async function isManualLoginComplete(page, loginUrl, targetUrl) {
  return verifyPageLoggedIn(page, loginUrl, targetUrl);
}

async function verifyPageLoggedIn(page, loginPageUrl, targetUrl) {
  const passwordMatch = await queryFirstVisible(page, DEFAULT_PASSWORD_SELECTORS);
  if (passwordMatch) return false;

  let current;
  try {
    current = new URL(page.url());
  } catch {
    return false;
  }

  if (isLoginPath(current.pathname)) return false;

  const looksLikeLoginScreen = await page
    .evaluate(() => {
      const text = document.body?.innerText?.slice(0, 3000) ?? "";
      const hasPassword = !!document.querySelector('input[type="password"]');
      return hasPassword && /welcome back|sign in|log in/i.test(text);
    })
    .catch(() => false);
  if (looksLikeLoginScreen) return false;

  const normPath = (p) => p.replace(/\/+$/, "") || "/";

  if (targetUrl) {
    try {
      const target = new URL(targetUrl);
      if (
        current.origin === target.origin &&
        normPath(current.pathname) === normPath(target.pathname)
      ) {
        return true;
      }
    } catch {
      // ignore
    }
  }

  const cookies = await page.cookies();
  const hasAuthCookie = cookies.some((cookie) =>
    /token|session|auth|jwt|sid|connect|access|refresh|user|sb-|next-auth/i.test(cookie.name),
  );
  if (hasAuthCookie) return true;

  const hasStoredAuth = await page
    .evaluate(() => {
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i) ?? "";
          if (/token|session|auth|jwt|user/i.test(key)) {
            const val = localStorage.getItem(key);
            if (val && val.length > 10) return true;
          }
        }
      } catch {
        // ignore
      }
      return false;
    })
    .catch(() => false);
  if (hasStoredAuth) return true;

  return !isLoginPath(current.pathname);
}

async function pickAuthPage(browser, targetUrl, loginPageUrl) {
  const pages = await browser.pages();
  const normPath = (p) => p.replace(/\/+$/, "") || "/";

  if (targetUrl) {
    try {
      const target = new URL(targetUrl);
      const match = pages.find((p) => {
        try {
          const u = new URL(p.url());
          return (
            u.origin === target.origin && normPath(u.pathname) === normPath(target.pathname)
          );
        } catch {
          return false;
        }
      });
      if (match) return match;
    } catch {
      // ignore
    }
  }

  const nonLogin = pages.find((p) => {
    const u = p.url();
    if (!u || u.startsWith("chrome://") || u === "about:blank") return false;
    try {
      return !isLoginPath(new URL(u).pathname);
    } catch {
      return false;
    }
  });
  if (nonLogin) return nonLogin;

  return pages.find((p) => !p.url().startsWith("chrome://")) ?? pages[0];
}

async function findVerifiedAuthPage(browser, loginPageUrl, targetUrl) {
  const pages = await browser.pages();
  for (const candidate of pages) {
    const u = candidate.url();
    if (!u || u.startsWith("chrome://") || u === "about:blank") continue;
    if (await verifyPageLoggedIn(candidate, loginPageUrl, targetUrl)) {
      return candidate;
    }
  }
  const fallback = await pickAuthPage(browser, targetUrl, loginPageUrl);
  if (await verifyPageLoggedIn(fallback, loginPageUrl, targetUrl)) {
    return fallback;
  }
  return null;
}

/** Login page to open in Chrome — never the post-login dashboard URL. */
function resolveAuthLoginPageUrl(config) {
  const targetHref = config.targetUrl || config.loginUrl || "";
  const rawLogin = (config.loginUrl || "").trim();
  try {
    const target = new URL(targetHref);
    if (!rawLogin) {
      return new URL("/login", target.origin).href;
    }
    const login = new URL(rawLogin, target.origin);
    const norm = (p) => p.replace(/\/+$/, "") || "/";
    const sameAsTarget = login.origin === target.origin && norm(login.pathname) === norm(target.pathname);
    if (sameAsTarget || (!isLoginPath(login.pathname) && !isLoginPath(target.pathname))) {
      return new URL("/login", target.origin).href;
    }
    return login.href;
  } catch {
    return rawLogin || targetHref;
  }
}

async function pageHasTurnstileWidget(page) {
  return page.evaluate(() =>
    !!(
      document.querySelector(
        '.cf-turnstile, #cf-turnstile, iframe[src*="turnstile"], iframe[src*="challenges.cloudflare"], iframe[title*="Cloudflare" i]',
      ) || document.querySelector('input[name="cf-turnstile-response"]')
    ),
  );
}

async function waitForManualSessionDetached(options = {}) {
  const {
    port: _port,
    onStep,
    shouldCancel,
    jobId = null,
    timeoutMs = 900000,
  } = options;

  if (jobId) setScanJobAwaitingLogin(jobId, true);

  onStep?.(
    "Sign in in Chrome (Turnstile → email → password → Sign in). Click “Continue scan” in AppLens ONLY after you see the dashboard — not before.",
  );

  const start = Date.now();

  try {
    while (Date.now() - start < timeoutMs) {
      if (shouldCancel?.()) throw new Error("Scan cancelled by user.");

      if (jobId && consumeManualLoginContinue(jobId)) {
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    throw new Error(
      "Manual sign-in timed out. Sign in in Chrome, then click Continue scan in AppLens.",
    );
  } finally {
    if (jobId) setScanJobAwaitingLogin(jobId, false);
  }
}

/**
 * Smart login for scans:
 * - Uses Cloudflare-safe detached Chrome so Turnstile can auto-pass
 * - Apply cf_clearance cookie when saved
 * - Auto-fill username/password after Turnstile Success
 * - manualLogin / missing credentials → manual sign-in
 */
export async function authenticateForScan(auth, options = {}) {
  const { onStep } = options;
  const log = (message) => onStep?.(message);

  const config = normalizeAuth(auth, auth?.targetUrl || "");
  if (!isAuthEnabled(config)) {
    throw new Error("Site authentication is not configured.");
  }

  if (config.manualLogin) {
    log("Manual sign-in enabled in project settings.");
    const session = await openBrowserForAuth(auth, options);
    return { ...session, mode: "manual" };
  }

  if (!config.username || !config.password) {
    log("No username/password saved — using manual sign-in.");
    const session = await openBrowserForAuth(auth, options);
    return { ...session, mode: "manual" };
  }

  return authenticateWithDetachedAutoLogin(auth, options);
}

/**
 * Open a normal Chrome window (no Puppeteer during login), wait for sign-in, then connect.
 * Avoids Cloudflare bot detection on Turnstile login pages.
 */
export async function openBrowserForAuth(auth, options = {}) {
  const { onStep, shouldCancel, jobId = null } = options;
  const log = (message) => onStep?.(message);

  const config = normalizeAuth(auth, auth?.targetUrl || "");
  if (!isAuthEnabled(config)) {
    throw new Error("Site authentication is not configured.");
  }

  let loginPageUrl;
  try {
    loginPageUrl = resolveAuthLoginPageUrl(config);
  } catch {
    throw new Error("Invalid login URL.");
  }

  const targetUrl = config.targetUrl || loginPageUrl;
  log(`Opening Chrome login page: ${loginPageUrl}`);

  const { port, child } = await launchDetachedChrome(loginPageUrl);
  log(
    "Normal Chrome opened — complete Turnstile, sign in, then click “Continue scan” in AppLens when you reach the dashboard.",
  );

  const deadline = Date.now() + 900000;
  let browser;
  let page;

  while (Date.now() < deadline) {
    if (shouldCancel?.()) throw new Error("Scan cancelled by user.");

    await waitForManualSessionDetached({
      port,
      onStep: log,
      shouldCancel,
      jobId,
      timeoutMs: Math.max(deadline - Date.now(), 60000),
    });

    browser = await connectToChrome(port);
    tagChromeProcess(browser, { port, child });

    page = await findVerifiedAuthPage(browser, loginPageUrl, targetUrl);
    const verified = !!page;

    if (verified) break;

    const tabs = await browser.pages();
    const tabUrls = tabs.map((p) => p.url()).filter(Boolean).join(", ") || "(none)";
    log(
      `Login check failed — Chrome tabs: ${tabUrls}. Open the dashboard tab, then click “Continue scan” again.`,
    );
    await browser.disconnect().catch(() => {});
    browser = null;
  }

  if (!browser || !page) {
    throw new Error("Manual sign-in timed out. Sign in in Chrome, then click Continue scan.");
  }

  if (targetUrl) {
    try {
      const target = new URL(targetUrl);
      const current = new URL(page.url());
      if (target.origin !== current.origin || target.pathname !== current.pathname) {
        log(`Opening target page: ${target.href}`);
        await page.goto(target.href, { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForNetworkIdle({ idleTime: 500, timeout: 8000 }).catch(() => {});
        if (!(await verifyPageLoggedIn(page, loginPageUrl, targetUrl))) {
          throw new Error(
            "Could not verify login on the target page. Sign in in Chrome and try again.",
          );
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("Could not verify")) throw err;
      // stay on current page
    }
  }

  const title = await page.title().catch(() => "");
  log(`Login verified — ${title || page.url()}`);
  return { browser, page, finalUrl: page.url(), title };
}

async function waitForManualSession(page, options = {}) {
  const {
    loginUrl,
    targetUrl,
    onStep,
    shouldCancel,
    jobId = null,
    timeoutMs = 900000,
  } = options;

  if (jobId) setScanJobAwaitingLogin(jobId, true);

  onStep?.(
    "Manual sign-in: AppLens will not touch the page while you sign in. In Chrome — wait for Turnstile Success, enter email/password, click Sign in. Then click “Continue scan” in AppLens.",
  );

  let failureHinted = false;
  let turnstileReadyHinted = false;
  const start = Date.now();

  try {
    while (Date.now() - start < timeoutMs) {
      if (shouldCancel?.()) throw new Error("Scan cancelled by user.");

      // Do not call bringToFront() or any DOM automation here — it steals focus while typing.

      const gate = await detectAccessGate(page);
      if (gate.failed && !failureHinted) {
        failureHinted = true;
        onStep?.(
          "Cloudflare error in Chrome — refresh the page (Cmd+R), wait for Turnstile Success, then sign in. AppLens will keep waiting.",
        );
      }

      if (!turnstileReadyHinted && (await isTurnstileSatisfied(page))) {
        turnstileReadyHinted = true;
        onStep?.("Turnstile OK — you can enter email and password now.");
      }

      if (jobId && consumeManualLoginContinue(jobId)) {
        if (await verifyPageLoggedIn(page, loginUrl, targetUrl)) {
          onStep?.(`Signed in — continuing at ${page.url()}`);
          return page.url();
        }
        onStep?.("Not signed in yet — finish login in Chrome, then click “Continue scan” again.");
      }

      await new Promise((resolve) => setTimeout(resolve, 2500));
    }

    throw new Error(
      "Manual sign-in timed out. Finish signing in in Chrome, then click Continue scan in AppLens.",
    );
  } finally {
    if (jobId) setScanJobAwaitingLogin(jobId, false);
  }
}

async function findSubmitButton(page, submitSelectors) {
  const direct = await queryFirstVisible(page, submitSelectors);
  if (direct) return direct;

  const handle = await page.evaluateHandle((patternSrc) => {
    const pattern = new RegExp(patternSrc, "i");
    const buttons = Array.from(
      document.querySelectorAll("button, input[type='submit'], [role='button']"),
    );
    for (const btn of buttons) {
      const text = ((btn.textContent ?? "") + " " + (btn.getAttribute("value") ?? "")).trim();
      if (!pattern.test(text)) continue;
      const rect = btn.getBoundingClientRect();
      const style = getComputedStyle(btn);
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (style.visibility === "hidden" || style.display === "none") continue;
      if (style.pointerEvents === "none") continue;
      return btn;
    }
    return null;
  }, SUBMIT_TEXT_PATTERN.source);

  const element = handle.asElement();
  if (element && (await isVisibleHandle(page, element))) {
    return { handle: element, selector: "submit-by-text" };
  }

  return null;
}

export async function performLogin(page, auth, options = {}) {
  const {
    navigateToTarget = false,
    onStep,
    liveScan = false,
    shouldCancel,
    jobId = null,
    forceAuto = false,
    skipInitialGoto = false,
    waitTurnstileBeforeFill = false,
  } = options;
  const accessGateOptions = { liveScan, onStep, shouldCancel, allowManual: liveScan && !forceAuto };
  const steps = [];
  const log = (message) => {
    steps.push(message);
    onStep?.(message);
  };

  const config = normalizeAuth(auth, auth?.targetUrl || "");
  if (!isAuthEnabled(config)) {
    throw new Error("Site authentication is not configured.");
  }

  let loginUrl;
  try {
    loginUrl = resolveAuthLoginPageUrl(config);
  } catch {
    throw new Error("Invalid login URL.");
  }

  if (!skipInitialGoto) {
    log(`Opening login page: ${loginUrl}`);

    if (config.cfClearance) {
      const applied = await applyCloudflareCookie(page, loginUrl, config.cfClearance);
      if (applied) log("Applied Cloudflare cookie from project settings.");
    }

    await page.goto(loginUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForNetworkIdle({ idleTime: 500, timeout: 8000 }).catch(() => {});
  } else if (config.cfClearance) {
    // Cookie may already be applied by authenticateForScan; ensure it is present.
    await applyCloudflareCookie(page, loginUrl, config.cfClearance).catch(() => {});
  }

  const gate = await detectAccessGate(page);
  const turnstileOnPage = await pageHasTurnstileWidget(page);
  const passwordAlreadyVisible = !!(await queryFirstVisible(page, DEFAULT_PASSWORD_SELECTORS));

  // Only force full manual when user asked, or Cloudflare interstitial has no login form.
  // Embedded Turnstile on a login form still gets auto-filled credentials when forceAuto.
  const useManualLogin =
    !forceAuto && (config.manualLogin || (!!gate.blocked && !passwordAlreadyVisible));

  if (useManualLogin) {
    if (config.manualLogin) {
      log("Manual sign-in enabled — AppLens will wait while you sign in.");
    } else if (turnstileOnPage) {
      log("Cloudflare Turnstile on login page — sign in manually in Chrome.");
    } else {
      log("Cloudflare detected — switching to manual sign-in.");
    }
    await waitForManualSession(page, {
      loginUrl,
      targetUrl: config.targetUrl,
      onStep: log,
      shouldCancel,
      jobId,
    });
  } else if (!forceAuto) {
    await waitForAccessGate(page, accessGateOptions).catch(() => {});
  } else {
    log("Auto sign-in: entering credentials...");
  }

  if (page.url() !== loginUrl) {
    log(`Redirected to: ${page.url()}`);
  }

  if (useManualLogin) {
    let finalUrl = page.url();
    if (navigateToTarget && config.targetUrl) {
      try {
        const target = new URL(config.targetUrl);
        const current = new URL(finalUrl);
        if (target.pathname !== current.pathname || target.origin !== current.origin) {
          log(`Opening target page after login: ${target.href}`);
          await page.goto(target.href, { waitUntil: "domcontentloaded", timeout: 30000 });
          await page.waitForNetworkIdle({ idleTime: 500, timeout: 8000 }).catch(() => {});
          finalUrl = page.url();
        }
      } catch {
        finalUrl = page.url();
      }
    }
    const title = await page.title().catch(() => "");
    log(`Login complete — ${title || finalUrl}`);
    return { success: true, finalUrl, title, steps };
  }

  const usernameSelectors = sanitizeSelectorList(
    config.usernameSelector,
    DEFAULT_USERNAME_SELECTORS,
  );
  const passwordSelectors = sanitizeSelectorList(
    config.passwordSelector,
    DEFAULT_PASSWORD_SELECTORS,
  );
  const submitSelectors = sanitizeSelectorList(
    config.submitSelector,
    DEFAULT_SUBMIT_SELECTORS,
  );

  if (config.usernameSelector && !isUsableCssSelector(config.usernameSelector)) {
    log(
      `Ignoring invalid username selector "${config.usernameSelector}" — use a CSS selector like input[type="email"], not the email address itself.`,
    );
  }
  if (config.passwordSelector && !isUsableCssSelector(config.passwordSelector)) {
    log(
      `Ignoring invalid password selector "${config.passwordSelector}" — use a CSS selector like input[type="password"].`,
    );
  }

  let passwordMatch = await waitForVisiblePassword(page, 3000);

  if (!passwordMatch) {
    log("Password field not on this page — searching for login screen...");
    const discoveredUrl = await discoverLoginPage(page, loginUrl, accessGateOptions);
    if (!discoveredUrl) {
      throw new Error(
        "Password field not found. AppLens checked the page, Login links, and common paths like /login. Add a Login URL or custom password selector in Project settings.",
      );
    }
    log(`Found login form at: ${discoveredUrl}`);
    passwordMatch = await queryFirstVisible(page, passwordSelectors);
  }

  if (!passwordMatch) {
    throw new Error(
      "Password field not found after navigating to the login page. Add a custom password selector in Project settings.",
    );
  }

  const role = await selectLoginRole(page, config.loginRole);
  if (role) log(`Selected account role: ${role}`);

  // Wait for Turnstile Success before typing — avoids interacting while the challenge runs.
  if (waitTurnstileBeforeFill && (await pageHasTurnstileWidget(page))) {
    await waitForTurnstileBeforeSubmit(page, {
      onStep: log,
      shouldCancel,
    });
  }

  const usernameMatch = await queryFirstVisible(page, usernameSelectors);
  if (usernameMatch) {
    log(`Entering username (${usernameMatch.selector})`);
    await fillField(page, usernameMatch.handle, config.username);
  } else {
    throw new Error(
      "Email/username field not found on the login page. Add a custom username selector in Project settings (CSS only, e.g. input[type=\"email\"]).",
    );
  }

  // Password handle can go stale after Turnstile/DOM updates — re-query.
  passwordMatch = (await queryFirstVisible(page, passwordSelectors)) ?? passwordMatch;

  log(`Entering password (${passwordMatch.selector})`);
  await fillField(page, passwordMatch.handle, config.password);

  const filled = await page.evaluate(
    (userEl, passEl, username, password) => ({
      usernameOk: !username || (userEl?.value ?? "") === username,
      passwordOk: (passEl?.value ?? "") === password,
    }),
    usernameMatch.handle,
    passwordMatch.handle,
    config.username,
    config.password,
  );

  if (!filled.passwordOk) {
    throw new Error(
      "Could not enter the password into the login form. Add a custom password selector in Project settings.",
    );
  }

  // Ensure Turnstile still Success right before submit (Sign in must be enabled).
  if (await pageHasTurnstileWidget(page)) {
    await waitForTurnstileBeforeSubmit(page, {
      onStep: log,
      shouldCancel,
    });
  }

  const submitMatch = await findSubmitButton(page, submitSelectors);
  if (submitMatch) {
    log(`Using submit control (${submitMatch.selector})`);
  }
  await submitLoginForm(page, submitMatch, passwordMatch, loginUrl, passwordSelectors, log);
  await waitForAccessGate(page, accessGateOptions);

  let finalUrl = page.url();
  if (navigateToTarget && config.targetUrl) {
    finalUrl = await navigateAfterLogin(page, config.targetUrl, loginUrl, log, accessGateOptions);
  }

  const title = await page.title().catch(() => "");
  log(`Login complete — ${title || finalUrl}`);
  return { success: true, finalUrl, title, steps };
}

export async function testSiteLogin(auth, targetUrl = "") {
  const steps = [];
  const log = (message) => steps.push(message);
  let browser;
  try {
    const session = await authenticateForScan(
      { ...auth, targetUrl: targetUrl || auth?.targetUrl || auth?.loginUrl },
      { onStep: log, liveScan: true },
    );
    browser = session.browser;
    return {
      success: true,
      finalUrl: session.finalUrl,
      title: session.title,
      mode: session.mode,
      steps,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Login test failed.",
      steps,
    };
  } finally {
    if (browser) await closeBrowserSafely(browser, { timeoutMs: 5000 }).catch(() => {});
  }
}

export async function getCookieHeader(page) {
  const cookies = await page.cookies();
  if (!cookies.length) return "";
  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}

export async function loginAndGetCookieHeader(auth) {
  const session = await openBrowserForAuth(auth, { navigateToTarget: false });
  try {
    return getCookieHeader(session.page);
  } finally {
    await closeBrowserSafely(session.browser, { timeoutMs: 5000 }).catch(() => {});
  }
}
