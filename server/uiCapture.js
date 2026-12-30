import { randomUUID } from "crypto";
import { launchBrowser, newPreparedPage } from "./puppeteerUtils.js";
import { autoScrollPage } from "./pageScroll.js";
import { waitForAccessGate } from "./accessGate.js";
import { isAuthEnabled, authenticateForScan } from "./siteAuth.js";

export const SCAN_RENDER_WAIT_MS = 5000;

const LEVEL_MAP = {
  log: "log",
  debug: "debug",
  info: "info",
  warning: "warn",
  warn: "warn",
  error: "error",
};

const BENIGN_RESOURCE_PATTERNS = [
  /favicon\.ico/i,
  /apple-touch-icon/i,
  /manifest\.json/i,
  /site\.webmanifest/i,
  /browserconfig\.xml/i,
  /robots\.txt/i,
];

function isBenignResource(url) {
  return BENIGN_RESOURCE_PATTERNS.some((pattern) => pattern.test(url));
}

export function toConsoleEntry(url, level, message, kind) {
  return {
    id: randomUUID(),
    level: LEVEL_MAP[level] ?? "log",
    message,
    timestamp: new Date().toISOString(),
    source: url,
    kind,
  };
}

function classifyHttpFailure(pageUrl, requestUrl, status, isNavigation) {
  if (isNavigation) {
    return toConsoleEntry(
      pageUrl,
      status >= 500 ? "error" : "error",
      `Page request returned HTTP ${status}: ${requestUrl}`,
      "page",
    );
  }

  if (isBenignResource(requestUrl)) {
    return toConsoleEntry(
      pageUrl,
      "warn",
      `Minor sub-resource missing (HTTP ${status}): ${requestUrl} — page itself loaded fine`,
      "resource",
    );
  }

  return toConsoleEntry(
    pageUrl,
    status >= 500 ? "error" : "warn",
    `Sub-resource HTTP ${status}: ${requestUrl}`,
    "resource",
  );
}

const SELECTOR_HELPERS = `
  function esc(v) { return v.replace(/\\\\/g, "\\\\\\\\").replace(/"/g, '\\\\"'); }
  function escId(v) {
    if (typeof CSS !== "undefined" && CSS.escape) return CSS.escape(v);
    return v.replace(/([!"#$%&'()*+,./:;<=>?@[\\\\\\]^\\\`{|}~])/g, "\\\\$1");
  }
  // Classes that change with state or are utility values (hover:, lg:, bg-[#000], border-white/25)
  // break selectors when the page re-renders, so only a few plain, stable classes are used.
  function stableClasses(el) {
    return Array.from(el.classList)
      .filter((c) => c && /^[a-zA-Z_][\\w-]*$/.test(c) && c.length <= 40)
      .filter((c) => !/^(active|open|opened|show|shown|hidden|visible|selected|current|focus|hover|disabled|expanded|collapsed|is-.+|has-.+)$/i.test(c))
      .slice(0, 3);
  }
  function buildSel(el) {
    const tag = el.tagName.toLowerCase();
    const id = (el.id || "").trim();
    // Framework-generated ids (React useId ":r1:", Radix, Headless UI) change between renders.
    if (id && !/^:|radix-|headlessui-|^[0-9a-f-]{16,}$/i.test(id)) return "#" + escId(id);
    const testId = (el.getAttribute("data-testid") || "").trim();
    if (testId) return '[data-testid="' + esc(testId) + '"]';
    const name = (el.getAttribute("name") || "").trim();
    if (name && ["input", "select", "textarea", "button"].indexOf(tag) >= 0) {
      return tag + '[name="' + esc(name) + '"]';
    }
    const aria = (el.getAttribute("aria-label") || "").trim();
    if (aria) return tag + '[aria-label="' + esc(aria) + '"]';
    if (tag === "a") {
      const href = (el.getAttribute("href") || "").trim();
      if (href && href !== "#" && href.indexOf("javascript:") !== 0) {
        return 'a[href="' + esc(href) + '"]';
      }
    }
    const classes = stableClasses(el);
    if (classes.length > 0) return tag + classes.map((c) => "." + escId(c)).join("");
    if (tag === "input") {
      const type = (el.getAttribute("type") || "").trim();
      if (type) return 'input[type="' + esc(type) + '"]';
    }
    if (tag === "img") {
      const src = (el.getAttribute("src") || "").trim();
      if (src) {
        const fragment = src.split("/").pop().split("?")[0];
        if (fragment) return 'img[src*="' + esc(fragment) + '"]';
      }
      const alt = (el.getAttribute("alt") || "").trim();
      if (alt) return 'img[alt="' + esc(alt) + '"]';
    }
    return tag;
  }
  function countSel(selector) {
    try { return document.querySelectorAll(selector).length; } catch (e) { return 99999; }
  }
  function verifiedSel(el) {
    const direct = buildSel(el);
    if (countSel(direct) === 1) return direct;
    const parent = el.parentElement;
    if (parent) {
      const nested = buildSel(parent) + " > " + buildSel(el);
      if (countSel(nested) === 1) return nested;
      const siblings = Array.from(parent.children).filter((c) => c.tagName === el.tagName);
      const index = siblings.indexOf(el) + 1;
      if (index > 0) {
        const nth = buildSel(el) + ":nth-of-type(" + index + ")";
        if (countSel(nth) === 1) return nth;
      }
    }
    // Same control repeated (desktop and mobile headers): prefix the nearest distinguishing
    // ancestors until the selector matches exactly this element.
    let sel = direct;
    let node = el;
    for (let depth = 0; depth < 6 && node.parentElement && node.parentElement !== document.body; depth++) {
      const up = node.parentElement;
      const peers = Array.from(up.parentElement ? up.parentElement.children : []).filter((c) => c.tagName === up.tagName);
      const part = buildSel(up) + (peers.length > 1 ? ":nth-of-type(" + (peers.indexOf(up) + 1) + ")" : "");
      sel = part + " " + sel;
      const matches = (() => { try { return document.querySelectorAll(sel); } catch (e) { return []; } })();
      if (matches.length === 1 && matches[0] === el) return sel;
      node = up;
    }
    return direct;
  }
`;

const INSPECT_ELEMENTS_SCRIPT = `(() => {
  ${SELECTOR_HELPERS}
  const selector =
    "button, a, input, select, textarea, img, h1, h2, h3, h4, h5, h6, nav, header, footer, section, [data-testid], [role]";

  const results = [];
  document.querySelectorAll(selector).forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const styles = getComputedStyle(el);
    const text = (el.textContent ?? "").trim().slice(0, 80);
    results.push({
      tag: el.tagName.toLowerCase(),
      id: el.id || "—",
      classes: el.className?.toString?.() || "—",
      text: text || "—",
      // Name for icon-only controls, which have no text.
      ariaLabel: (el.getAttribute("aria-label") || el.getAttribute("title") || (el.tagName === "IMG" ? el.getAttribute("alt") : el.querySelector("img[alt]")?.getAttribute("alt")) || "").trim().slice(0, 80),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      backgroundColor: styles.backgroundColor,
      color: styles.color,
      fontSize: styles.fontSize,
      fontFamily: (styles.fontFamily.split(",")[0] || "").trim(),
      margin: styles.margin,
      padding: styles.padding,
      borderRadius: styles.borderRadius,
      display: styles.display,
      selector: verifiedSel(el),
      interactable:
        styles.visibility !== "hidden" &&
        styles.display !== "none" &&
        styles.pointerEvents !== "none" &&
        !el.disabled,
    });
  });
  return results;
})()`;

const EXTRACT_COLORS_SCRIPT = `(() => {
  ${SELECTOR_HELPERS}
  const colorMap = new Map();

  document.querySelectorAll("*").forEach((el) => {
    const styles = getComputedStyle(el);
    [styles.color, styles.backgroundColor, styles.borderColor].forEach((color) => {
      if (!color || color === "rgba(0, 0, 0, 0)" || color === "transparent") return;
      const existing = colorMap.get(color) ?? { count: 0, elements: new Set() };
      existing.count += 1;
      existing.elements.add(verifiedSel(el));
      colorMap.set(color, existing);
    });
  });

  return Array.from(colorMap.entries())
    .map(([color, data]) => ({
      color,
      count: data.count,
      elements: Array.from(data.elements).slice(0, 5),
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 30);
})()`;

const EXTRACT_LINKS_SCRIPT = `(() => {
  const seen = new Set();
  const navLinks = [];
  const otherLinks = [];

  function pushLink(a, bucket) {
    const href = a.getAttribute("href");
    if (!href || href.startsWith("#") || href.startsWith("javascript:")) return;
    try {
      const url = new URL(href, location.href).href;
      if (seen.has(url)) return;
      seen.add(url);
      bucket.push({ url, text: (a.textContent ?? "").trim() || url });
    } catch {
      // skip invalid URLs
    }
  }

  document
    .querySelectorAll('nav a[href], header a[href], aside a[href], [role="navigation"] a[href]')
    .forEach((a) => pushLink(a, navLinks));

  document.querySelectorAll("a[href]").forEach((a) => {
    const inNav = a.closest('nav, header, aside, [role="navigation"]');
    if (inNav) return;
    pushLink(a, otherLinks);
  });

  return [...navLinks, ...otherLinks];
})()`;

async function evaluateWithRetry(page, script) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await page.evaluate(script);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
  return null;
}

export function sortConsoleEntries(entries) {
  const kindOrder = { page: 0, script: 1, resource: 2 };
  return [...entries].sort((a, b) => {
    const kindDiff = (kindOrder[a.kind] ?? 9) - (kindOrder[b.kind] ?? 9);
    if (kindDiff !== 0) return kindDiff;
    const levelDiff = (a.level === "error" ? 0 : a.level === "warn" ? 1 : 2) -
      (b.level === "error" ? 0 : b.level === "warn" ? 1 : 2);
    if (levelDiff !== 0) return levelDiff;
    return a.message.localeCompare(b.message);
  });
}

export function attachConsoleListeners(page, url, push) {
  page.on("console", (msg) => {
    const text = msg.text();
    if (text.includes("Failed to load resource")) return;
    push(toConsoleEntry(url, msg.type(), text, "script"));
  });

  page.on("pageerror", (err) => {
    push(toConsoleEntry(url, "error", err.message, "script"));
  });

  page.on("response", (response) => {
    const status = response.status();
    if (status < 400) return;
    const requestUrl = response.url();
    const isNavigation = response.request().isNavigationRequest();
    push(classifyHttpFailure(url, requestUrl, status, isNavigation));
  });
}

export function createConsoleCollector() {
  const consoleEntries = [];
  const seen = new Set();
  const push = (entry) => {
    const key = `${entry.kind}|${entry.level}|${entry.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    consoleEntries.push(entry);
  };
  return { consoleEntries, push };
}

export async function gotoPage(page, url, push, options = {}) {
  const { liveScan = false, onStep, shouldCancel } = options;
  let response = null;
  try {
    response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  } catch {
    try {
      response = await page.goto(url, { waitUntil: "load", timeout: 30000 });
    } catch (err) {
      push(toConsoleEntry(url, "error", `Navigation error: ${err.message}`, "page"));
      return null;
    }
  }

  try {
    await waitForAccessGate(page, { liveScan, onStep, shouldCancel, allowManual: liveScan });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Human verification required.";
    push(toConsoleEntry(url, "warn", message, "page"));
    throw err;
  }

  return response;
}

export async function snapshotOpenPage(page, url, waitMs, push, response = null, options = {}) {
  await page
    .waitForFunction(() => document.body?.innerText?.trim().length > 20, { timeout: 15000 })
    .catch(() => {});

  await new Promise((resolve) => setTimeout(resolve, waitMs));
  await page.waitForNetworkIdle({ idleTime: 500, timeout: 3000 }).catch(() => {});

  try {
    await autoScrollPage(page, {
      liveScan: !!options.liveScan,
      onStep: options.onScrollStep,
      shouldCancel: options.shouldCancel,
    });
  } catch (err) {
    if (options.shouldCancel?.()) throw err;
    push(
      toConsoleEntry(
        url,
        "warn",
        `Page scroll skipped: ${err instanceof Error ? err.message : "scroll failed"}`,
        "page",
      ),
    );
  }

  const hasContent = await page
    .evaluate(() => (document.body?.innerText?.trim().length ?? 0) > 20)
    .catch(() => false);

  // 304 Not Modified is a successful load from the browser cache, not an error.
  const loadedOk = Boolean(response && (response.ok() || response.status() === 304));

  if (hasContent && loadedOk) {
    const title = await page.title().catch(() => "");
    push(
      toConsoleEntry(
        url,
        "info",
        `Page loaded successfully (HTTP ${response.status()})${title ? ` — ${title}` : ""}`,
        "page",
      ),
    );
  } else if (response && !loadedOk) {
    push(
      toConsoleEntry(
        url,
        "error",
        `Page returned HTTP ${response.status()}: ${response.url()}`,
        "page",
      ),
    );
  } else if (!hasContent) {
    push(
      toConsoleEntry(
        url,
        "error",
        "Page loaded but no visible content was detected after rendering",
        "page",
      ),
    );
  }

  const [elements, colors, links, html] = await Promise.all([
    evaluateWithRetry(page, INSPECT_ELEMENTS_SCRIPT),
    evaluateWithRetry(page, EXTRACT_COLORS_SCRIPT),
    evaluateWithRetry(page, EXTRACT_LINKS_SCRIPT),
    page.content().catch(() => ""),
  ]);

  const sortedElements = Array.isArray(elements)
    ? [...elements].sort((a, b) => {
        const BAND = 720;
        const ay = a.y ?? 0;
        const by = b.y ?? 0;
        const bandA = Math.floor(ay / BAND);
        const bandB = Math.floor(by / BAND);
        if (bandA !== bandB) return bandA - bandB;
        if (Math.abs(ay - by) > 16) return ay - by;
        return (a.x ?? 0) - (b.x ?? 0);
      })
    : [];

  return {
    elements: sortedElements,
    colors: Array.isArray(colors) ? colors : [],
    links: Array.isArray(links) ? links : [],
    html: typeof html === "string" ? html : "",
  };
}

export async function capturePageFromUrl(url, waitMs = SCAN_RENDER_WAIT_MS, auth = null) {
  const useVisibleBrowser = isAuthEnabled(auth);
  let browser;
  let page;

  if (isAuthEnabled(auth)) {
    const session = await authenticateForScan(
      { ...auth, targetUrl: url },
      {
        liveScan: useVisibleBrowser,
        onStep: () => {},
      },
    );
    browser = session.browser;
    page = session.page;
  } else {
    browser = await launchBrowser({
      headless: !useVisibleBrowser,
      slowMo: 0,
    });
    page = await newPreparedPage(browser);
  }

  try {
    const { consoleEntries, push } = createConsoleCollector();

    attachConsoleListeners(page, url, push);

    await page.setViewport({ width: 1280, height: 900 });

    let response = null;
    let skipGoto = !isAuthEnabled(auth);

    if (isAuthEnabled(auth)) {
      push(
        toConsoleEntry(
          url,
          "info",
          `Authenticated — landed on ${page.url()}`,
          "auth",
        ),
      );
      response = { ok: () => true, status: () => 200, url: () => page.url() };
    }

    if (!skipGoto) {
      response = await gotoPage(page, url, push, { liveScan: useVisibleBrowser });
    }

    const snapshot = await snapshotOpenPage(page, url, waitMs, push, response);

    return {
      ...snapshot,
      consoleEntries: sortConsoleEntries(consoleEntries),
    };
  } finally {
    await browser.close();
  }
}

export async function captureUiFromUrl(url, waitMs = SCAN_RENDER_WAIT_MS, auth = null) {
  const { elements, colors } = await capturePageFromUrl(url, waitMs, auth);
  return { elements, colors };
}

export async function captureColorsFromUrl(url, waitMs = SCAN_RENDER_WAIT_MS, auth = null) {
  const { colors } = await capturePageFromUrl(url, waitMs, auth);
  return colors;
}
