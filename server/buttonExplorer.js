import { STATE_WAIT_MS, revealElementIfHidden, waitForPageReady } from "./explicitWait.js";
import { gotoPage } from "./uiCapture.js";

export const MAX_BUTTONS_PER_PAGE = 40;

const DANGEROUS_LABEL =
  /\b(log\s*out|sign\s*out|delete|remove|destroy|pay\b|purchase|checkout|confirm|unsubscribe|cancel\s+subscription|submit|save\s+changes|update\s+profile)\b/i;

/**
 * @param {import('../src/types').UIElementInfo | { selector: string, text?: string, tag?: string }} el
 */
export function isButtonLikeElement(el) {
  const tag = (el.tag || "").toLowerCase();
  const selector = el.selector || "";
  return (
    tag === "button" ||
    tag === "input" ||
    el.display === "button" ||
    selector.includes('[role="button"]')
  );
}

export function isSafeScanButton(el) {
  const text = (el.text || "").trim();
  if (!el.selector || el.selector === "—") return false;
  if (!isButtonLikeElement(el)) return false;
  if (text.length > 100) return false;
  if (DANGEROUS_LABEL.test(text)) return false;
  return true;
}

async function isSubmitLikeButton(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return true;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (type === "submit" || type === "reset" || type === "file") return true;
    if (tag === "button" && el.closest("form") && type !== "button") return true;
    return false;
  }, selector);
}

export async function dismissOpenModal(page) {
  await page.keyboard.press("Escape").catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 350));

  const closed = await page.evaluate(() => {
    const modal = document.querySelector(
      '[role="dialog"][aria-hidden="false"], .modal.open, .modal.show, [aria-modal="true"]',
    );
    if (!modal) return true;
    const style = window.getComputedStyle(modal);
    return style.display === "none" || style.visibility === "hidden";
  });

  if (closed) return;

  await page
    .evaluate(() => {
      const close = document.querySelector(
        '[aria-label*="close" i], button.close, .btn-close, .modal-close, [class*="close" i][class*="modal" i], [data-dismiss="modal"]',
      );
      close?.click();
    })
    .catch(() => {});

  await new Promise((resolve) => setTimeout(resolve, 400));
}

export async function detectModalState(page) {
  return page.evaluate(() => {
    const modal = document.querySelector(
      '[role="dialog"], [aria-modal="true"], .modal, dialog, [class*="modal" i], [class*="overlay" i][class*="active" i], [class*="popup" i][class*="open" i], [class*="lightbox" i]',
    );
    if (!modal) return { open: false, label: null };
    const style = window.getComputedStyle(modal);
    const className = modal.className?.toString?.() ?? "";
    const explicitlyOpen =
      /\b(open|show|active|visible|is-open)\b/i.test(className) ||
      modal.getAttribute("aria-hidden") === "false" ||
      modal.hasAttribute("open");
    const visible =
      explicitlyOpen ||
      (style.visibility === "visible" &&
        style.display !== "none" &&
        modal.getBoundingClientRect().width > 0);
    const label =
      modal.getAttribute("aria-label") ||
      modal.querySelector("h1,h2,h3,.modal-title")?.textContent?.trim()?.slice(0, 80) ||
      null;
    return { open: visible, label };
  });
}

/**
 * Click one button and record where it leads.
 * @returns {Promise<{ outcome: string, destinationUrl: string|null, status: string, detail: string }>}
 */
async function clickButtonAndTrack(page, selector, label, pageUrl) {
  const reveal = await revealElementIfHidden(page, selector, STATE_WAIT_MS);
  if (!reveal.ok) {
    return {
      outcome: "error",
      destinationUrl: null,
      status: "fail",
      detail: reveal.detail,
    };
  }

  const submitLike = await isSubmitLikeButton(page, selector);
  if (submitLike) {
    return {
      outcome: "skipped",
      destinationUrl: null,
      status: "skipped",
      detail: "Skipped — button may submit a form",
    };
  }

  const handle = await page.$(selector);
  if (!handle) {
    return {
      outcome: "error",
      destinationUrl: null,
      status: "fail",
      detail: `Button not found: ${selector}`,
    };
  }

  const beforeUrl = page.url();
  const prefix = reveal.trigger ? `Opened via "${reveal.trigger}", then ` : "";

  await Promise.all([
    page
      .waitForNavigation({ waitUntil: "domcontentloaded", timeout: STATE_WAIT_MS })
      .catch(() => null),
    handle.click().catch(() => {}),
  ]);

  await page.waitForNetworkIdle({ idleTime: 350, timeout: 2500 }).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 300));

  const afterUrl = page.url();
  const modal = await detectModalState(page);

  if (afterUrl !== beforeUrl) {
    return {
      outcome: "navigate",
      destinationUrl: afterUrl,
      status: "pass",
      detail: `${prefix}Navigated to ${afterUrl}`,
    };
  }

  if (modal.open) {
    await dismissOpenModal(page);
    return {
      outcome: "modal",
      destinationUrl: null,
      status: "pass",
      detail: `${prefix}Opened modal${modal.label ? `: ${modal.label}` : ""}`,
    };
  }

  const uiChanged = await page
    .evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return true;
      const ariaExpanded = el.getAttribute("aria-expanded");
      return ariaExpanded === "true" || ariaExpanded === "false";
    }, selector)
    .catch(() => false);

  if (uiChanged) {
    return {
      outcome: "ui-update",
      destinationUrl: null,
      status: "pass",
      detail: `${prefix}Button toggled UI state`,
    };
  }

  return {
    outcome: "no-change",
    destinationUrl: null,
    status: "pass",
    detail: `${prefix}Button clicked — no navigation detected`,
  };
}

async function restorePage(page, pageUrl, consolePush) {
  const restored = await page
    .goBack({ waitUntil: "domcontentloaded", timeout: 15000 })
    .then(() => true)
    .catch(() => false);

  if (!restored) {
    await gotoPage(page, pageUrl, consolePush ?? (() => {}));
  }

  await waitForPageReady(page, 3000);
}

/**
 * Press each safe button on the page and record destinations.
 * Buttons are explored top-to-bottom (vertical scroll flow).
 * @param {import('puppeteer').Page} page
 * @param {string} pageUrl
 * @param {Array<{ selector: string, text?: string, tag?: string, x?: number, y?: number }>} candidates
 * @param {{ log?: (msg: string) => void, shouldCancel?: () => boolean, onConsole?: (url: string, level: string, message: string) => void, consolePush?: Function, liveScan?: boolean }} options
 */
function sortByVerticalFlow(elements) {
  const BAND = 720;
  return [...elements].sort((a, b) => {
    const ay = a.y ?? 0;
    const by = b.y ?? 0;
    const bandA = Math.floor(ay / BAND);
    const bandB = Math.floor(by / BAND);
    if (bandA !== bandB) return bandA - bandB;
    if (Math.abs(ay - by) > 16) return ay - by;
    return (a.x ?? 0) - (b.x ?? 0);
  });
}

export async function explorePageButtons(page, pageUrl, candidates, options = {}) {
  const { log, shouldCancel, onConsole, consolePush, liveScan = false } = options;
  const results = [];
  const seenSelectors = new Set();

  const buttons = sortByVerticalFlow(candidates.filter(isSafeScanButton)).slice(0, MAX_BUTTONS_PER_PAGE);

  if (buttons.length === 0) {
    log?.(`No safe buttons to explore on ${pageUrl}`);
    return results;
  }

  log?.(`Clicking all ${buttons.length} button(s) on ${pageUrl}...`);

  for (const btn of buttons) {
    if (shouldCancel?.()) break;
    if (seenSelectors.has(btn.selector)) continue;
    seenSelectors.add(btn.selector);

    const label = (btn.text && btn.text !== "—" ? btn.text : btn.ariaLabel || btn.selector).slice(0, 80);
    log?.(`Clicking button: "${label}"`);

    const clickResult = await clickButtonAndTrack(page, btn.selector, label, pageUrl);

    const entry = {
      pageUrl,
      selector: btn.selector,
      label,
      outcome: clickResult.outcome,
      destinationUrl: clickResult.destinationUrl,
      status: clickResult.status,
      detail: clickResult.detail,
    };
    results.push(entry);

    onConsole?.(
      pageUrl,
      clickResult.status === "fail" ? "warn" : "info",
      `[Button] "${label}" → ${clickResult.detail}`,
    );

    if (clickResult.outcome === "navigate" && clickResult.destinationUrl) {
      log?.(`Button "${label}" navigated to ${clickResult.destinationUrl} — returning to page`);
      await restorePage(page, pageUrl, consolePush);
    } else if (clickResult.outcome === "modal") {
      log?.(`Button "${label}" opened a modal — dismissed to continue`);
    }

    if (liveScan) {
      await new Promise((resolve) => setTimeout(resolve, 280));
    }
  }

  return results;
}
