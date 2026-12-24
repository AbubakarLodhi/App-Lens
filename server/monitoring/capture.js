/**
 * Captures one page at one viewport: a full-page screenshot (height-capped),
 * console errors, failed requests and the page's links.
 */
import { preparePage } from "../puppeteerUtils.js";
import { autoScrollPage } from "../pageScroll.js";
import { attachConsoleListeners, createConsoleCollector } from "../uiCapture.js";
import { checkLinkHttp } from "../linkCheck.js";
import { VIEWPORTS } from "./store.js";

export const MAX_CAPTURE_HEIGHT = 6000;
const SETTLE_MS = 2500;
const MAX_LINKS = 40;

const FREEZE_CSS = `
  *, *::before, *::after {
    animation-play-state: paused !important;
    animation-delay: 0s !important;
    transition: none !important;
    caret-color: transparent !important;
  }
  html { scroll-behavior: auto !important; }
  video, iframe[src*="youtube"], iframe[src*="vimeo"] { visibility: hidden !important; }
`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function capturePage(browser, url, viewportName) {
  const viewport = VIEWPORTS[viewportName] ?? VIEWPORTS.desktop;
  const page = await browser.newPage();
  const { consoleEntries, push } = createConsoleCollector();
  let httpStatus = null;

  try {
    await preparePage(page);
    await page.setViewport({
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      isMobile: viewport.isMobile,
      hasTouch: viewport.isMobile,
    });
    if (viewport.userAgent) await page.setUserAgent(viewport.userAgent);
    attachConsoleListeners(page, url, push);

    let response = null;
    try {
      response = await page.goto(url, { waitUntil: "networkidle2", timeout: 30000 });
    } catch {
      response = await page.goto(url, { waitUntil: "load", timeout: 30000 }).catch(() => null);
    }
    httpStatus = response?.status() ?? null;

    await sleep(SETTLE_MS);
    await autoScrollPage(page, { maxMs: 12000 }).catch(() => {});
    await page.addStyleTag({ content: FREEZE_CSS }).catch(() => {});
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForNetworkIdle({ idleTime: 500, timeout: 5000 }).catch(() => {});
    await sleep(600);

    const { height, title, links } = await page.evaluate((maxLinks) => {
      const h = Math.max(
        document.body?.scrollHeight ?? 0,
        document.documentElement?.scrollHeight ?? 0,
        window.innerHeight,
      );
      const seen = new Set();
      const found = [];
      for (const a of document.querySelectorAll("a[href]")) {
        const href = a.href;
        if (!/^https?:/i.test(href)) continue;
        const clean = href.split("#")[0];
        if (seen.has(clean)) continue;
        seen.add(clean);
        found.push({ url: clean, text: (a.textContent || "").trim().slice(0, 80) });
        if (found.length >= maxLinks) break;
      }
      return { height: h, title: document.title, links: found };
    }, MAX_LINKS);

    const captureHeight = Math.min(height, MAX_CAPTURE_HEIGHT);
    const screenshot = await page.screenshot({
      type: "png",
      clip: { x: 0, y: 0, width: viewport.width, height: captureHeight },
      captureBeyondViewport: true,
    });

    const consoleErrors = consoleEntries
      .filter((e) => e.level === "error")
      .map((e) => e.message)
      .slice(0, 50);

    return {
      screenshot: Buffer.from(screenshot),
      width: viewport.width,
      height: captureHeight,
      truncated: height > MAX_CAPTURE_HEIGHT,
      title,
      httpStatus,
      consoleErrors,
      links,
    };
  } finally {
    await page.close().catch(() => {});
  }
}

/** HTTP-check links; returns only the broken ones. */
export async function findBrokenLinks(links) {
  const broken = [];
  const queue = [...links];
  async function worker() {
    while (queue.length) {
      const link = queue.shift();
      const res = await checkLinkHttp(link.url, { timeoutMs: 10000 }).catch(() => null);
      if (res && typeof res.status === "number" && !res.ok) {
        broken.push({ url: link.url, text: link.text, status: res.status, reason: res.reason });
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  return broken.sort((a, b) => a.url.localeCompare(b.url));
}
