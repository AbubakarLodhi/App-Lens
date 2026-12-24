/**
 * Playwright (Chromium) for monitoring, plain-English tests and journey discovery.
 * Uses an installed Chrome/Chromium, so no browser download is needed:
 *   CHROME_PATH / PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH / PUPPETEER_EXECUTABLE_PATH, or a standard install location.
 * Each page gets its own browser context, so device profiles (viewport, touch, user agent) are exact.
 */
import { existsSync } from "fs";
import { chromium } from "playwright-core";
import { VIEWPORTS } from "../monitoring/store.js";

const CHROME_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
];

export function findChrome() {
  for (const env of ["CHROME_PATH", "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH", "PUPPETEER_EXECUTABLE_PATH"]) {
    if (process.env[env] && existsSync(process.env[env])) return process.env[env];
  }
  return CHROME_PATHS.find((p) => existsSync(p)) ?? null;
}

export async function launchChromium() {
  const executablePath = findChrome();
  if (!executablePath) {
    throw new Error("Chrome or Chromium not found. Install Chrome or set CHROME_PATH.");
  }
  return chromium.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled"],
  });
}

/** A fresh page emulating one of the VIEWPORTS device profiles. */
export async function newDevicePage(browser, viewportName = "desktop") {
  const vp = VIEWPORTS[viewportName] ?? VIEWPORTS.desktop;
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: 1,
    isMobile: Boolean(vp.isMobile),
    hasTouch: Boolean(vp.isMobile),
    ...(vp.userAgent ? { userAgent: vp.userAgent } : {}),
    locale: "en-US",
    extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" },
  });
  const page = await context.newPage();
  trackNetwork(page);
  return page;
}

export async function closePage(page) {
  await page.context().close().catch(() => {});
}

/**
 * Count in-flight requests so we can wait for the network to go quiet after clicks
 * (Playwright's "networkidle" only applies to navigations).
 */
function trackNetwork(page) {
  const state = { inflight: 0, lastChange: Date.now() };
  const bump = (d) => {
    state.inflight = Math.max(0, state.inflight + d);
    state.lastChange = Date.now();
  };
  page.on("request", () => bump(1));
  page.on("requestfinished", () => bump(-1));
  page.on("requestfailed", () => bump(-1));
  page.__applensNet = state;
}

/** Resolve once no requests have been in flight for idleMs, or after timeoutMs. */
export async function waitForNetworkQuiet(page, { idleMs = 500, timeoutMs = 6000 } = {}) {
  const state = page.__applensNet;
  if (!state) return;
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (state.inflight === 0 && Date.now() - state.lastChange >= idleMs) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** Navigate and wait for the page to settle; falls back to "load" for chatty pages. */
export async function gotoSettled(page, url, timeoutMs = 30_000) {
  try {
    return await page.goto(url, { waitUntil: "networkidle", timeout: timeoutMs });
  } catch {
    return page.goto(url, { waitUntil: "load", timeout: timeoutMs });
  }
}
