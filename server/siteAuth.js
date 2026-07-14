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
  return !!(
    auth?.enabled &&
    auth?.username &&
    auth?.password &&
    (auth?.loginUrl || auth?.targetUrl)
  );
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

async function queryFirstVisible(page, selectors) {
  for (const selector of selectors) {
    const handles = await page.$$(selector);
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

async function navigateAfterLogin(page, targetUrl, loginUrl, onStep) {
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
    throw new Error(
      "Login failed — the site still shows the login form. Double-check email, password, and account type (User/Expert/Publisher) in Project settings.",
    );
  }

  return true;
}

async function submitLoginForm(page, submitMatch, passwordMatch, loginUrl, passwordSelectors, onStep) {
  const loginResponsePromise = page
    .waitForResponse(isAuthLoginResponse, { timeout: 15000 })
    .catch(() => null);

  const navigationPromise = page
    .waitForNavigation({ waitUntil: "domcontentloaded", timeout: 15000 })
    .catch(() => null);

  onStep?.("Submitting login form...");
  if (submitMatch) {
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

async function discoverLoginPage(page, startUrl) {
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
      const found = await waitForVisiblePassword(page, 5000);
      if (found) return candidate;
    } catch {
      // try next candidate
    }
  }

  return null;
}

async function findSubmitButton(page, submitSelectors) {
  const direct = await queryFirstVisible(page, submitSelectors);
  if (direct) return direct;

  const handle = await page.evaluateHandle(() => {
    const buttons = Array.from(
      document.querySelectorAll("button, input[type='submit'], [role='button']"),
    );
    for (const btn of buttons) {
      const text = ((btn.textContent ?? "") + " " + (btn.getAttribute("value") ?? "")).trim();
      if (!SUBMIT_TEXT_PATTERN.test(text)) continue;
      const rect = btn.getBoundingClientRect();
      const style = getComputedStyle(btn);
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (style.visibility === "hidden" || style.display === "none") continue;
      if (style.pointerEvents === "none") continue;
      return btn;
    }
    return null;
  });

  const element = handle.asElement();
  if (element && (await isVisibleHandle(page, element))) {
    return { handle: element, selector: "submit-by-text" };
  }

  return null;
}

export async function performLogin(page, auth, options = {}) {
  const { navigateToTarget = false, onStep } = options;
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
    loginUrl = new URL(config.loginUrl).href;
  } catch {
    throw new Error("Invalid login URL.");
  }

  await page.setViewport({ width: 1280, height: 900 });
  log(`Opening login page: ${loginUrl}`);
  await page.goto(loginUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForNetworkIdle({ idleTime: 500, timeout: 8000 }).catch(() => {});
  if (page.url() !== loginUrl) {
    log(`Redirected to: ${page.url()}`);
  }

  const usernameSelectors = config.usernameSelector
    ? [config.usernameSelector]
    : DEFAULT_USERNAME_SELECTORS;
  const passwordSelectors = config.passwordSelector
    ? [config.passwordSelector]
    : DEFAULT_PASSWORD_SELECTORS;
  const submitSelectors = config.submitSelector
    ? [config.submitSelector]
    : DEFAULT_SUBMIT_SELECTORS;

  let passwordMatch = await waitForVisiblePassword(page, 3000);

  if (!passwordMatch) {
    log("Password field not on this page — searching for login screen...");
    const discoveredUrl = await discoverLoginPage(page, loginUrl);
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

  const usernameMatch = await queryFirstVisible(page, usernameSelectors);
  if (usernameMatch) {
    log(`Entering username (${usernameMatch.selector})`);
    await fillField(page, usernameMatch.handle, config.username);
  } else if (!config.usernameSelector) {
    throw new Error(
      "Email/username field not found on the login page. Add a custom username selector in Project settings.",
    );
  }

  log(`Entering password (${passwordMatch.selector})`);
  await fillField(page, passwordMatch.handle, config.password);

  const filled = await page.evaluate(
    (userSel, passSel, username, password) => {
      const userEl = userSel ? document.querySelector(userSel) : null;
      const passEl = passSel ? document.querySelector(passSel) : null;
      return {
        usernameOk: !username || (userEl?.value ?? "") === username,
        passwordOk: (passEl?.value ?? "") === password,
      };
    },
    usernameMatch?.selector ?? config.usernameSelector,
    passwordMatch.selector,
    config.username,
    config.password,
  );

  if (!filled.passwordOk) {
    throw new Error(
      "Could not enter the password into the login form. Add a custom password selector in Project settings.",
    );
  }

  const submitMatch = await findSubmitButton(page, submitSelectors);
  if (submitMatch) {
    log(`Using submit control (${submitMatch.selector})`);
  }
  await submitLoginForm(page, submitMatch, passwordMatch, loginUrl, passwordSelectors, log);

  let finalUrl = page.url();
  if (navigateToTarget && config.targetUrl) {
    finalUrl = await navigateAfterLogin(page, config.targetUrl, loginUrl, log);
  }

  const title = await page.title().catch(() => "");
  log(`Login complete — ${title || finalUrl}`);
  return { success: true, finalUrl, title, steps };
}

export async function testSiteLogin(auth, targetUrl = "") {
  const { launchBrowser } = await import("./puppeteerUtils.js");
  const browser = await launchBrowser();
  const steps = [];
  const log = (message) => steps.push(message);
  try {
    const page = await browser.newPage();
    const result = await performLogin(
      page,
      { ...auth, targetUrl: targetUrl || auth?.targetUrl || auth?.loginUrl },
      {
        navigateToTarget: true,
        onStep: log,
      },
    );
    return { ...result, steps };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Login test failed.",
      steps,
    };
  } finally {
    await browser.close();
  }
}

export async function getCookieHeader(page) {
  const cookies = await page.cookies();
  if (!cookies.length) return "";
  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}

export async function loginAndGetCookieHeader(auth) {
  const { launchBrowser } = await import("./puppeteerUtils.js");
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await performLogin(page, auth, { navigateToTarget: false });
    return getCookieHeader(page);
  } finally {
    await browser.close();
  }
}
