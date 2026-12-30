import { appendScanJobStep, isScanJobCancelled, registerScanJobBrowser } from "./scanJobs.js";
import { closeBrowserSafely, launchBrowser, newPreparedPage } from "./puppeteerUtils.js";
import {
  authenticateForScan,
  isAuthEnabled,
  isLoginPath,
  resolvePostLoginTargetUrl,
} from "./siteAuth.js";
import { probeChatbot } from "./chatbotProbe.js";
import { explorePageButtons, isButtonLikeElement } from "./buttonExplorer.js";
import {
  SCAN_RENDER_WAIT_MS,
  attachConsoleListeners,
  createConsoleCollector,
  gotoPage,
  snapshotOpenPage,
  sortConsoleEntries,
  toConsoleEntry,
} from "./uiCapture.js";
import { apiCallsFromStore, attachApiNetworkCapture } from "./networkCapture.js";

export const MAX_FULL_SITE_PAGES = 25;
export const MAX_SAME_ORIGIN_CRAWL_PAGES = 12;

const SKIP_PATH_PATTERN =
  /\/logout|\/signout|sign-out|\/register|\/signup|sign-up|\/forgot|\/reset-password/i;
const SKIP_EXTENSION_PATTERN = /\.(pdf|zip|png|jpe?g|gif|svg|webp|ico|css|js|json|xml|woff2?|ttf|mp4|mp3)(\?|$)/i;

function normalizeCrawlUrl(rawUrl, origin) {
  try {
    const url = new URL(rawUrl, origin);
    if (url.origin !== origin) return null;
    url.hash = "";
    const path = url.pathname.replace(/\/+$/, "") || "/";
    return `${url.origin}${path}${url.search}`;
  } catch {
    return null;
  }
}

function shouldFollowLink(href, origin, skipLoginPaths) {
  const normalized = normalizeCrawlUrl(href, origin);
  if (!normalized) return null;

  let pathname = "/";
  try {
    pathname = new URL(normalized).pathname;
  } catch {
    return null;
  }

  if (SKIP_PATH_PATTERN.test(pathname)) return null;
  if (SKIP_EXTENSION_PATTERN.test(pathname)) return null;
  if (skipLoginPaths && isLoginPath(pathname)) return null;

  return normalized;
}

function normalizeCustomUrls(rawUrls, origin, skipLoginPaths) {
  const result = [];
  for (const raw of rawUrls || []) {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed) continue;
    const normalized =
      shouldFollowLink(trimmed, origin, skipLoginPaths) || normalizeCrawlUrl(trimmed, origin);
    if (normalized && !result.includes(normalized)) {
      result.push(normalized);
    }
  }
  return result;
}

function buildInitialQueue(firstUrl, customUrls, origin, skipLoginPaths, scanOnlyCustomUrls) {
  const start = normalizeCrawlUrl(firstUrl, origin) || firstUrl;
  const custom = normalizeCustomUrls(customUrls, origin, skipLoginPaths);

  if (scanOnlyCustomUrls && custom.length > 0) {
    return custom;
  }

  if (custom.length === 0) {
    return [start];
  }

  const queue = [start];
  for (const url of custom) {
    if (!queue.includes(url)) queue.push(url);
  }
  return queue;
}

function collectButtonCandidates(elements) {
  return (elements ?? []).filter((el) => isButtonLikeElement(el) && el.interactable !== false);
}

/** Append URLs in order — first discovered = first visited (FIFO). */
function enqueueInOrder(queue, visited, urls) {
  for (const url of urls) {
    if (url && !visited.has(url) && !queue.includes(url)) {
      queue.push(url);
    }
  }
}

/**
 * Crawl a site in one browser session (login once, then visit each section).
 * @param {string} startUrl
 * @param {{ auth?: object, scope?: 'homepage'|'full-site', maxPages?: number, waitMs?: number, onProgress?: (msg: string) => void, customScanUrls?: string[], scanOnlyCustomUrls?: boolean }} options
 */
export async function crawlSiteFromUrl(startUrl, options = {}) {
  const {
    auth = null,
    scope = "full-site",
    maxPages = scope === "homepage" ? 1 : MAX_FULL_SITE_PAGES,
    waitMs = SCAN_RENDER_WAIT_MS,
    onProgress,
    liveScan = false,
    jobId = null,
    customScanUrls = [],
    scanOnlyCustomUrls = false,
  } = options;

  const log = (message) => {
    onProgress?.(message);
    if (jobId) appendScanJobStep(jobId, message);
  };

  if (liveScan) {
    log("Opening Chrome — watch the browser window for live automation.");
  } else if (isAuthEnabled(auth)) {
    log("Opening Chrome for login — complete Cloudflare/human verification if shown.");
  }

  const useVisibleBrowser = liveScan || isAuthEnabled(auth);

  const ensureNotCancelled = () => {
    if (jobId && isScanJobCancelled(jobId)) {
      throw new Error("Scan cancelled by user.");
    }
  };

  let browser;
  let page;
  let authSession = null;

  if (isAuthEnabled(auth)) {
    log("Signing in — auto when no Cloudflare, manual only if Cloudflare is shown...");
    authSession = await authenticateForScan(
      { ...auth, targetUrl: resolvePostLoginTargetUrl(startUrl, auth?.loginUrl || startUrl) },
      {
        jobId,
        liveScan,
        shouldCancel: ensureNotCancelled,
        onStep: (message) => {
          log(`[Login] ${message}`);
        },
      },
    );
    browser = authSession.browser;
    page = authSession.page;
    if (jobId) registerScanJobBrowser(jobId, browser);
    if (authSession.mode === "auto") {
      log("Auto sign-in complete.");
    }
  } else {
    browser = await launchBrowser({
      headless: !useVisibleBrowser,
      slowMo: liveScan ? 35 : 0,
    });
    if (jobId) registerScanJobBrowser(jobId, browser);
    page = await newPreparedPage(browser);
  }

  const { consoleEntries, push } = createConsoleCollector();
  const apiCallStore = new Map();
  const pages = [];
  /** @type {(() => void) | null} */
  let detachApiCapture = null;

  const attachPageListeners = (targetUrl) => {
    attachConsoleListeners(page, targetUrl, push);
    if (detachApiCapture) detachApiCapture();
    detachApiCapture = attachApiNetworkCapture(page, targetUrl, apiCallStore);
  };

  try {
    const origin = new URL(startUrl).origin;
    const entryUrl = resolvePostLoginTargetUrl(startUrl, auth?.loginUrl || startUrl);
    const skipLoginPaths = isAuthEnabled(auth);

    attachPageListeners(entryUrl);

    let firstUrl = entryUrl;
    if (isAuthEnabled(auth)) {
      firstUrl = page.url() || entryUrl;
      push(
        toConsoleEntry(
          entryUrl,
          "info",
          `Authenticated — landed on ${firstUrl}${authSession?.title ? ` (${authSession.title})` : ""}`,
          "auth",
        ),
      );
      await page.setViewport({ width: 1280, height: 900 }).catch(() => {});
    } else {
      await page.setViewport({ width: 1280, height: 900 }).catch(() => {});
      await gotoPage(page, entryUrl, push, {
        liveScan: useVisibleBrowser,
        shouldCancel: ensureNotCancelled,
        onStep: log,
      });
    }

    const customUrls = normalizeCustomUrls(customScanUrls, origin, skipLoginPaths);
    const scanOnlyCustom = scanOnlyCustomUrls && customUrls.length > 0;
    const visited = new Set();
    const queue = buildInitialQueue(firstUrl, customScanUrls, origin, skipLoginPaths, scanOnlyCustom);

    let pageLimit = 1;
    if (scanOnlyCustom) {
      pageLimit = Math.min(customUrls.length, MAX_FULL_SITE_PAGES);
      log(`Custom URL list — scanning ${pageLimit} page(s) only.`);
    } else if (scope === "full-site") {
      pageLimit = Math.max(1, Math.min(maxPages, MAX_FULL_SITE_PAGES));
      if (customUrls.length > 0) {
        log(`Full-site scan — ${customUrls.length} custom URL(s) queued first, then auto-discovery.`);
      }
    }

    log("Flow: open page → scroll & capture → click all buttons → next page (nav order). Chatbot runs once on the first page only.");

    let chatbotProbeResult = null;
    let chatbotAttempted = false;

    while (queue.length > 0 && pages.length < pageLimit) {
      ensureNotCancelled();

      const targetUrl = queue.shift();
      if (!targetUrl || visited.has(targetUrl)) continue;
      visited.add(targetUrl);

      log(`Capturing page ${pages.length + 1}/${pageLimit}: ${targetUrl}`);

      page.removeAllListeners("console");
      page.removeAllListeners("pageerror");
      page.removeAllListeners("response");
      attachPageListeners(targetUrl);

      let response = null;
      if (pages.length > 0 || !isAuthEnabled(auth)) {
        response = await gotoPage(page, targetUrl, push, {
          liveScan: useVisibleBrowser,
          shouldCancel: ensureNotCancelled,
          onStep: log,
        });
      } else {
        response = { ok: () => true, status: () => 200, url: () => page.url() };
      }

      const snapshot = await snapshotOpenPage(page, targetUrl, waitMs, push, response, {
        liveScan,
        onScrollStep: (message) => log(message),
        shouldCancel: () => !!(jobId && isScanJobCancelled(jobId)),
      });
      const title = await page.title().catch(() => "");

      ensureNotCancelled();
      const buttonClicks = await explorePageButtons(page, targetUrl, collectButtonCandidates(snapshot.elements), {
        log,
        liveScan,
        shouldCancel: () => !!(jobId && isScanJobCancelled(jobId)),
        onConsole: (url, level, message) => push(toConsoleEntry(url, level, message, "script")),
        consolePush: push,
      });

      if (page.url() !== targetUrl) {
        await gotoPage(page, targetUrl, push, {
          liveScan: useVisibleBrowser,
          shouldCancel: ensureNotCancelled,
          onStep: log,
        });
      }

      let chatbotProbe = null;
      if (!chatbotAttempted) {
        chatbotAttempted = true;
        ensureNotCancelled();
        log("Running chatbot check once on the first page...");
        chatbotProbe = await probeChatbot(page, targetUrl, {
          log,
          liveScan,
          shouldCancel: () => !!(jobId && isScanJobCancelled(jobId)),
        });
        if (chatbotProbe.detected) {
          chatbotProbeResult = chatbotProbe;
        }
        const level =
          chatbotProbe.detected && chatbotProbe.status === "pass"
            ? "info"
            : chatbotProbe.detected
              ? "warn"
              : "info";
        push(
          toConsoleEntry(
            targetUrl,
            level,
            chatbotProbe.detected
              ? `[Chatbot] ${chatbotProbe.detail}${chatbotProbe.botResponse ? ` — "${chatbotProbe.botResponse.slice(0, 120)}"` : ""}`
              : "[Chatbot] No chatbot on first page — skipped for remaining pages.",
            "script",
          ),
        );
        if (chatbotProbe.detected) {
          log(
            chatbotProbe.status === "pass"
              ? "Chatbot OK — response appears related to the site."
              : chatbotProbe.status === "skipped"
                ? `Chatbot not tested — ${chatbotProbe.detail}`
                : `Chatbot issue — ${chatbotProbe.detail}`,
          );
        } else {
          log("No chatbot found on first page — will not check again on other pages.");
        }
      }

      log(`Finished page ${pages.length + 1}/${pageLimit} — moving to next page.`);

      pages.push({
        url: targetUrl,
        title,
        ...snapshot,
        buttonClicks,
        chatbotProbe: chatbotProbe?.detected ? chatbotProbe : undefined,
      });

      if (scope !== "full-site" || scanOnlyCustom) continue;

      const nextFromLinks = [];
      for (const link of snapshot.links ?? []) {
        const next = shouldFollowLink(link.url, origin, skipLoginPaths);
        if (next) nextFromLinks.push(next);
      }
      enqueueInOrder(queue, visited, nextFromLinks);

      const nextFromButtons = [];
      for (const click of buttonClicks) {
        if (click.outcome === "navigate" && click.destinationUrl) {
          const next = shouldFollowLink(click.destinationUrl, origin, skipLoginPaths);
          if (next) nextFromButtons.push(next);
        }
      }
      enqueueInOrder(queue, visited, nextFromButtons);
    }

    const apiCalls = apiCallsFromStore(apiCallStore);
    if (apiCalls.length > 0) {
      const failed = apiCalls.filter((a) => !a.passed).length;
      log(
        `API check — observed ${apiCalls.length} API request(s) during scan (${apiCalls.length - failed} passed, ${failed} failed).`,
      );
    } else {
      log("API check — no XHR/fetch API requests observed during this scan.");
    }

    let cookieHeader = "";
    try {
      const { getCookieHeader } = await import("./siteAuth.js");
      cookieHeader = await Promise.race([
        getCookieHeader(page),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("cookie read timeout")), 4000),
        ),
      ]);
    } catch {
      cookieHeader = "";
    }

    if (liveScan) {
      log(`Finished capturing ${pages.length} page(s). Closing Chrome...`);
    }

    return {
      scope,
      pagesScanned: pages.length,
      pages,
      consoleEntries: sortConsoleEntries(consoleEntries),
      liveScan,
      chatbotProbe: chatbotProbeResult,
      apiCalls,
      cookieHeader,
    };
  } finally {
    if (detachApiCapture) {
      try {
        detachApiCapture();
      } catch {
        // ignore
      }
    }
    await closeBrowserSafely(browser, {
      timeoutMs: 8000,
      log: liveScan ? log : undefined,
    });
    if (liveScan) {
      log("Chrome closed — returning to AppLens.");
    }
  }
}
