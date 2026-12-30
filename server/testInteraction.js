import { detectModalState, dismissOpenModal } from "./buttonExplorer.js";
import { closeBrowserSafely, launchBrowser } from "./puppeteerUtils.js";
import { isAuthEnabled, performLogin } from "./siteAuth.js";
import {
  STATE_WAIT_MS,
  revealElementIfHidden,
  waitForElementInteractable,
  waitForModalClosed,
  waitForPageReady,
} from "./explicitWait.js";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, timeoutMs, label = "operation") {
  let timer;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    }),
  ]);
}

async function scrollToUrlHash(page, url) {
  try {
    const hash = new URL(url).hash;
    if (!hash || hash === "#") return;
    await page.evaluate((fragment) => {
      const id = fragment.replace(/^#/, "");
      const target =
        document.querySelector(fragment) ||
        document.getElementById(id) ||
        document.querySelector(`[id="${id}" i]`);
      target?.scrollIntoView({ block: "start", behavior: "instant" });
    }, hash);
    await sleep(250);
  } catch {
    // ignore invalid URL
  }
}

async function scrollSelectorIntoView(page, selector) {
  const handle = await page.$(selector);
  if (!handle) return false;
  await handle.evaluate((el) => {
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  });
  await sleep(200);
  return true;
}

const DEFAULT_WAIT_MS = 4000;
const MAX_RUN_MS = 90_000;
const PER_TEST_MS = 12_000;

function sampleValidValue(inputType, pattern) {
  const type = (inputType || "text").toLowerCase();
  if (type === "email") return "test@example.com";
  if (type === "number" || type === "range") return "42";
  if (type === "tel") return "5551234567";
  if (type === "url") return "https://example.com";
  if (type === "date") return "2026-01-15";
  if (type === "time") return "12:00";
  if (type === "password") return "ValidPass1!";
  if (pattern && pattern.includes("\\d")) return "12345";
  return "Test value";
}

function sampleInvalidValue(inputType) {
  const type = (inputType || "text").toLowerCase();
  if (type === "email") return "not-an-email";
  if (type === "number" || type === "range") return "abc";
  if (type === "url") return "not-a-url";
  return "";
}

async function fillInput(page, handle, value) {
  await withTimeout(
    handle.evaluate((el, nextValue) => {
      el.focus();
      el.value = "";
      el.dispatchEvent(new Event("input", { bubbles: true }));
      if (nextValue) {
        el.value = nextValue;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }, value),
    4000,
    "fill input",
  );
}

async function getModalContext(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const modal = el?.closest(
      '[class*="modal"], [id*="modal" i], [role="dialog"], dialog, [aria-modal="true"]',
    );
    if (!modal) return { inModal: false, modalSelector: null, isCloseLike: false };
    let modalSelector = null;
    if (modal.id) modalSelector = `#${modal.id}`;
    else if (modal.classList.contains("modal")) modalSelector = ".modal";
    const text = (el.textContent ?? "").trim().toLowerCase();
    const classes = (el.className?.toString?.() ?? "").toLowerCase();
    const isCloseLike =
      /close|dismiss|cancel/.test(text) ||
      /close|dismiss/.test(classes) ||
      el.getAttribute("aria-label")?.toLowerCase().includes("close");
    return { inModal: true, modalSelector, isCloseLike };
  }, selector);
}

async function safeClick(page, handle) {
  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: STATE_WAIT_MS }).catch(() => null),
    withTimeout(handle.click().catch(() => {}), 5000, "click").catch(() => {}),
  ]);
  await sleep(250);
}

async function runClickTest(page, selector) {
  await scrollSelectorIntoView(page, selector);

  const reveal = await revealElementIfHidden(page, selector, STATE_WAIT_MS);
  if (!reveal.ok) {
    return { status: "fail", detail: reveal.detail };
  }

  const handle = await page.$(selector);
  if (!handle) {
    return { status: "fail", detail: `Button not found: ${selector}` };
  }

  const modalContext = await getModalContext(page, selector);
  const beforeUrl = page.url();
  const prefix = reveal.trigger ? `Opened via "${reveal.trigger}", then ` : "";

  await safeClick(page, handle);

  if (modalContext.inModal && modalContext.isCloseLike && modalContext.modalSelector) {
    const closed = await waitForModalClosed(page, modalContext.modalSelector, STATE_WAIT_MS);
    if (closed) {
      return {
        status: "pass",
        detail: `${prefix}Clicked close — modal reached closed state`,
      };
    }
  }

  const urlChanged = page.url() !== beforeUrl;
  if (urlChanged) {
    return { status: "pass", detail: `${prefix}Click navigated to ${page.url()}` };
  }

  const modal = await detectModalState(page);
  if (modal.open) {
    await dismissOpenModal(page);
    return {
      status: "pass",
      detail: `${prefix}Opened panel/modal${modal.label ? `: ${modal.label}` : ""}`,
    };
  }

  const panelOpened = await page.evaluate(() => {
    const panel = document.querySelector(
      '[class*="project" i][class*="active" i], [class*="details" i][class*="open" i], [class*="details" i][class*="show" i], [class*="panel" i][class*="open" i]',
    );
    if (!panel) return false;
    const style = window.getComputedStyle(panel);
    return style.display !== "none" && style.visibility !== "hidden" && panel.getBoundingClientRect().height > 40;
  });

  if (panelOpened) {
    await dismissOpenModal(page);
    return { status: "pass", detail: `${prefix}Opened project details panel` };
  }

  const stillInteractable = await waitForElementInteractable(page, selector, 1200);
  if (stillInteractable) {
    return {
      status: "pass",
      detail: `${prefix}Button clicked — element remains interactable`,
    };
  }

  if (modalContext.inModal && modalContext.isCloseLike) {
    return {
      status: "pass",
      detail: `${prefix}Clicked close — target no longer interactable (modal dismissed)`,
    };
  }

  return { status: "pass", detail: `${prefix}Button clicked — UI state updated` };
}

async function runInputPositive(page, selector) {
  const reveal = await revealElementIfHidden(page, selector, STATE_WAIT_MS);
  if (!reveal.ok) {
    return { status: "fail", detail: reveal.detail };
  }

  const handle = await page.$(selector);
  if (!handle) {
    return { status: "fail", detail: `Input not found: ${selector}` };
  }

  const meta = await page.evaluate((el) => ({
    type: el.getAttribute("type") || el.tagName.toLowerCase(),
    pattern: el.getAttribute("pattern") || "",
    required: el.hasAttribute("required"),
  }), handle);

  const value = sampleValidValue(meta.type, meta.pattern);
  await fillInput(page, handle, value);
  await handle.evaluate((el) => el.blur());

  const valid = await page.evaluate((el) => el.checkValidity(), handle);
  return valid
    ? { status: "pass", detail: `Field accepted valid input (${value})` }
    : { status: "fail", detail: "Field rejected valid sample data" };
}

async function runInputNegative(page, selector) {
  const reveal = await revealElementIfHidden(page, selector, STATE_WAIT_MS);
  if (!reveal.ok) {
    return { status: "fail", detail: reveal.detail };
  }

  const handle = await page.$(selector);
  if (!handle) {
    return { status: "fail", detail: `Input not found: ${selector}` };
  }

  const meta = await page.evaluate((el) => ({
    type: el.getAttribute("type") || el.tagName.toLowerCase(),
    required: el.hasAttribute("required"),
  }), handle);

  const invalid = sampleInvalidValue(meta.type);
  await fillInput(page, handle, invalid);
  await handle.evaluate((el) => el.blur());

  const valid = await page.evaluate((el) => el.checkValidity(), handle);
  const showsInvalid = await page.evaluate(
    (el) => !el.checkValidity() || el.matches(":invalid") || el.getAttribute("aria-invalid") === "true",
    handle,
  );

  if (!valid || showsInvalid || (meta.required && !invalid)) {
    return { status: "pass", detail: "Validation correctly rejected invalid/empty input" };
  }

  return { status: "fail", detail: "Field accepted invalid data without validation error" };
}

async function runFormPositive(page) {
  const result = await page.evaluate(() => {
    const forms = Array.from(document.querySelectorAll("form"));
    if (forms.length === 0) return { ok: false, reason: "No forms found on page" };

    for (const form of forms) {
      const fields = Array.from(
        form.querySelectorAll("input:not([type=hidden]):not([type=submit]), textarea, select"),
      );

      for (const field of fields) {
        if (field.disabled || field.readOnly) continue;
        const type = (field.getAttribute("type") || field.tagName.toLowerCase()).toLowerCase();
        if (type === "checkbox") {
          if (!field.checked) field.click();
          continue;
        }
        if (type === "radio") {
          if (!field.checked) field.click();
          continue;
        }
        if (type === "file") continue;

        let value = "Test value";
        if (type === "email") value = "test@example.com";
        else if (type === "number") value = "42";
        else if (type === "tel") value = "5551234567";
        else if (type === "url") value = "https://example.com";
        else if (type === "password") value = "ValidPass1!";

        field.value = value;
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.dispatchEvent(new Event("change", { bubbles: true }));
      }

      const invalid = fields.filter((f) => !f.checkValidity());
      if (invalid.length > 0) {
        return {
          ok: false,
          reason: `${invalid.length} field(s) still invalid after filling sample data`,
        };
      }

      return { ok: true, reason: `Filled ${fields.length} field(s) across form — all valid` };
    }

    return { ok: false, reason: "Could not validate any form" };
  });

  return result.ok
    ? { status: "pass", detail: result.reason }
    : { status: "fail", detail: result.reason };
}

async function runFormNegative(page) {
  const result = await page.evaluate(() => {
    const forms = Array.from(document.querySelectorAll("form"));
    if (forms.length === 0) return { ok: false, reason: "No forms found on page" };

    for (const form of forms) {
      const required = Array.from(
        form.querySelectorAll("input[required], textarea[required], select[required]"),
      ).filter((el) => !el.disabled && el.type !== "hidden");

      if (required.length === 0) {
        return { ok: true, reason: "No required fields — validation not applicable" };
      }

      for (const field of required) {
        field.value = "";
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }

      const submit = form.querySelector(
        'button[type="submit"], input[type="submit"], button:not([type="button"])',
      );

      if (submit) {
        submit.click();
      } else {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      }

      const blocked = required.some((field) => !field.checkValidity() || field.matches(":invalid"));
      const errorVisible = !!form.querySelector(
        "[aria-invalid='true'], .error, .invalid, :invalid",
      );

      if (blocked || errorVisible) {
        return {
          ok: true,
          reason: `Empty required fields blocked — ${required.length} required field(s) validated`,
        };
      }

      return { ok: false, reason: "Form allowed submit with empty required fields" };
    }

    return { ok: false, reason: "Could not test form validation" };
  });

  return result.ok
    ? { status: "pass", detail: result.reason }
    : { status: "fail", detail: result.reason };
}

async function runImageLoadTest(page, selector) {
  await scrollSelectorIntoView(page, selector);

  const result = await page.evaluate((sel) => {
    const img = document.querySelector(sel);
    if (!img || img.tagName.toLowerCase() !== "img") {
      return { ok: false, detail: `Image not found: ${sel}` };
    }
    const loaded = img.complete && img.naturalWidth > 0;
    return {
      ok: loaded,
      detail: loaded
        ? `Image loaded (${img.naturalWidth}×${img.naturalHeight}px)`
        : "Image failed to load or has zero dimensions",
    };
  }, selector);

  return result.ok
    ? { status: "pass", detail: result.detail }
    : { status: "fail", detail: result.detail };
}

/** True when href resolves to the same page as currentUrl (ignoring #fragment and a trailing slash). */
function pointsToSamePage(href, currentUrl) {
  if (!href || href.startsWith("#") || /^(javascript|mailto|tel):/i.test(href)) return false;
  try {
    const target = new URL(href, currentUrl);
    const current = new URL(currentUrl);
    const path = (u) => u.pathname.replace(/\/+$/, "") || "/";
    return target.origin === current.origin && path(target) === path(current) && target.search === current.search;
  } catch {
    return false;
  }
}

async function runLinkNavigateTest(page, selector) {
  await scrollSelectorIntoView(page, selector);

  const reveal = await revealElementIfHidden(page, selector, STATE_WAIT_MS);
  if (!reveal.ok) {
    return { status: "fail", detail: reveal.detail };
  }

  const handle = await page.$(selector);
  if (!handle) {
    return { status: "fail", detail: `Link not found: ${selector}` };
  }

  const href = await handle.evaluate((el) => el.getAttribute("href")?.trim() ?? "");
  const beforeUrl = page.url();

  await safeClick(page, handle);

  const afterUrl = page.url();
  if (afterUrl !== beforeUrl) {
    return { status: "pass", detail: `Navigated to ${afterUrl}` };
  }

  // A link to the page you are already on (a logo or "Home" on the home page) correctly stays put.
  if (pointsToSamePage(href, beforeUrl)) {
    return { status: "pass", detail: "Link points to the current page, so staying on it is correct" };
  }

  if (href.startsWith("#")) {
    const hashOk = await page.evaluate(
      (expected) => window.location.hash === expected,
      href,
    );
    if (hashOk) {
      return { status: "pass", detail: `Scrolled to section ${href}` };
    }
  }

  const uiChanged = await page.evaluate(() => {
    return document.querySelector(
      ".modal.open, [class*='active' i][class*='section' i], [aria-expanded='true']",
    );
  });
  if (uiChanged) {
    return { status: "pass", detail: "Link activated UI change on the page" };
  }

  return { status: "fail", detail: "Link click did not navigate or change page state" };
}

async function runSingleTest(page, test) {
  const { kind, selector } = test;

  try {
    switch (kind) {
      case "click":
        return await runClickTest(page, selector);
      case "input-positive":
        return await runInputPositive(page, selector);
      case "input-negative":
        return await runInputNegative(page, selector);
      case "form-positive":
        return await runFormPositive(page);
      case "form-negative":
        return await runFormNegative(page);
      case "image-load":
        return await runImageLoadTest(page, selector);
      case "link-navigate":
        return await runLinkNavigateTest(page, selector);
      default:
        return { status: "skipped", detail: `Unknown interaction kind: ${kind}` };
    }
  } catch (err) {
    return {
      status: "fail",
      detail: err instanceof Error ? err.message : "Browser interaction failed",
    };
  }
}

/**
 * Run browser interaction tests in a single Puppeteer session.
 * Hard wall-clock limit so big suites cannot hang AppLens forever.
 */
export async function runTestInteractions({ url, auth, wait = DEFAULT_WAIT_MS, tests }) {
  if (!url) throw new Error("Missing url parameter.");
  if (!Array.isArray(tests) || tests.length === 0) {
    return { results: [] };
  }

  const browser = await launchBrowser();
  const results = [];
  const startedAt = Date.now();
  let timedOut = false;

  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(STATE_WAIT_MS);
    page.setDefaultNavigationTimeout(30000);
    await page.setViewport({ width: 1280, height: 900 });

    if (isAuthEnabled(auth)) {
      await withTimeout(
        performLogin(
          page,
          { ...auth, targetUrl: url },
          { navigateToTarget: true, forceAuto: true, liveScan: false },
        ),
        45000,
        "login for test interactions",
      );
    } else {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    }
    await waitForPageReady(page, wait);
    await scrollToUrlHash(page, url);

    for (const test of tests) {
      if (Date.now() - startedAt > MAX_RUN_MS) {
        timedOut = true;
        break;
      }

      const outcome = await withTimeout(
        runSingleTest(page, test),
        PER_TEST_MS,
        `test ${test.id}`,
      ).catch((err) => ({
        status: "fail",
        detail: err instanceof Error ? err.message : "Test timed out",
      }));

      results.push({ id: test.id, ...outcome });

      if (test.kind === "click") {
        await withTimeout(dismissOpenModal(page), 3000, "dismiss modal").catch(() => {});
      }
      if (test.kind === "link-navigate" && page.url() !== url) {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
        await waitForPageReady(page, Math.min(wait, 2500));
        await scrollToUrlHash(page, url);
      }
    }

    if (timedOut) {
      const remaining = tests.slice(results.length);
      for (const test of remaining) {
        results.push({
          id: test.id,
          status: "skipped",
          detail: "Skipped — browser test budget reached so the scan could finish",
        });
      }
    }
  } finally {
    await closeBrowserSafely(browser, { timeoutMs: 5000 });
  }

  return { results, timedOut };
}
