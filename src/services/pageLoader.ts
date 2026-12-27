import type {
  ButtonClickResult,
  ChatbotProbeResult,
  ColorSchemeEntry,
  ConsoleLogEntry,
  DiscoveredApiResult,
  ProjectSiteAuth,
  ProjectScanScope,
  UIElementInfo,
} from "../types";
import type { CrawledPageResult } from "./siteCrawl";
import { fetchPageHtml } from "./fetchPage";
import { capturePageRemote } from "./pageCapture";
import { crawlSiteRemote } from "./siteCrawl";
import {
  extractElementsFromHtml,
  extractPageMeta,
  parseHtmlDocument,
} from "./pageParser";
import { extractColorScheme, extractColorSchemeFromHtml, inspectDocument } from "./uiInspector";
import { throwIfCancelled } from "./scanCancel";
import { authPayload, isSiteAuthEnabled } from "./siteAuth";
import { isSameOrigin } from "./urlUtils";
import { apiUrl } from "./apiBase";

const SPA_RENDER_WAIT_MS = 5000;
const REMOTE_CAPTURE_WAIT_MS = 5000;

export interface LoadedPage {
  url: string;
  doc: Document;
  elements: UIElementInfo[];
  colors: ColorSchemeEntry[];
  isFull: boolean;
  consoleEntries: ConsoleLogEntry[];
  linkList?: { url: string; text: string }[];
  buttonClicks?: ButtonClickResult[];
  chatbotProbe?: ChatbotProbeResult;
}

export interface ScanLoadResult {
  pages: LoadedPage[];
  apiCalls: DiscoveredApiResult[];
  /** Cookies from the crawl session for fast post-scan link checks. */
  cookieHeader?: string;
}

async function discoverApisRemote(
  url: string,
  siteAuth?: ProjectSiteAuth | null,
  signal?: AbortSignal,
): Promise<DiscoveredApiResult[]> {
  try {
    const res = await fetch(apiUrl("/api/api-tests/discover"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url,
        auth: authPayload(siteAuth),
      }),
      signal,
    });
    const data = (await res.json().catch(() => ({}))) as {
      apiCalls?: DiscoveredApiResult[];
      error?: string;
    };
    if (!res.ok) return [];
    return Array.isArray(data.apiCalls) ? data.apiCalls : [];
  } catch {
    return [];
  }
}

function captureConsole(
  win: Window & { console: Console },
  source: string,
  entries: ConsoleLogEntry[],
): void {
  const wrap = (level: ConsoleLogEntry["level"]) => {
    const original = win.console[level].bind(win.console);
    win.console[level] = (...args: unknown[]) => {
      entries.push({
        id: crypto.randomUUID(),
        level,
        message: args.map((a) => (typeof a === "object" ? JSON.stringify(a) : String(a))).join(" "),
        timestamp: new Date().toISOString(),
        source,
      });
      original(...args);
    };
  };

  (["error", "warn", "info", "log"] as const).forEach(wrap);

  win.addEventListener("error", (e: ErrorEvent) => {
    entries.push({
      id: crypto.randomUUID(),
      level: "error",
      message: `${e.message} at ${e.filename}:${e.lineno}`,
      timestamp: new Date().toISOString(),
      source,
    });
  });
}

async function scrollWindowContent(win: Window): Promise<void> {
  await new Promise<void>((resolve) => {
    const step = 350;
    const intervalMs = 150;
    const maxMs = 15000;
    const start = Date.now();
    let lastHeight = 0;
    let stableAtBottom = 0;

    const timer = window.setInterval(() => {
      if (Date.now() - start >= maxMs) {
        window.clearInterval(timer);
        win.scrollTo(0, 0);
        window.setTimeout(() => resolve(), 400);
        return;
      }

      const scrollHeight = Math.max(
        win.document.body?.scrollHeight ?? 0,
        win.document.documentElement?.scrollHeight ?? 0,
      );
      const viewportHeight = win.innerHeight;

      if (scrollHeight <= viewportHeight + 4) {
        window.clearInterval(timer);
        win.scrollTo(0, 0);
        window.setTimeout(() => resolve(), 400);
        return;
      }

      win.scrollBy(0, step);
      const atBottom = win.scrollY + viewportHeight >= scrollHeight - 4;

      if (scrollHeight === lastHeight && atBottom) {
        stableAtBottom += 1;
        if (stableAtBottom >= 2) {
          window.clearInterval(timer);
          win.scrollTo(0, 0);
          window.setTimeout(() => resolve(), 400);
        }
      } else {
        stableAtBottom = 0;
        lastHeight = scrollHeight;
      }
    }, intervalMs);
  });
}

async function loadViaIframe(url: string): Promise<LoadedPage | null> {
  return new Promise((resolve) => {
    const iframe = document.createElement("iframe");
    iframe.style.cssText =
      "position:fixed;left:-9999px;top:0;width:1280px;height:900px;visibility:hidden;pointer-events:none;";
    iframe.setAttribute("aria-hidden", "true");
    iframe.setAttribute("title", "AppLens Scanner");

    const consoleEntries: ConsoleLogEntry[] = [];

    const timeout = window.setTimeout(() => {
      iframe.remove();
      resolve(null);
    }, 20000);

    const finish = (result: LoadedPage | null) => {
      window.clearTimeout(timeout);
      iframe.remove();
      resolve(result);
    };

    iframe.onload = () => {
      try {
        const win = iframe.contentWindow as (Window & { console: Console }) | null;
        if (win) captureConsole(win, url, consoleEntries);
      } catch {
        // cross-origin
      }

      window.setTimeout(async () => {
        try {
          const liveDoc = iframe.contentDocument;
          const win = iframe.contentWindow;
          if (!liveDoc?.body) {
            finish(null);
            return;
          }

          if (win) {
            await scrollWindowContent(win);
          }

          const elements = inspectDocument(liveDoc);
          const colors = extractColorScheme(liveDoc);
          const html = liveDoc.documentElement.outerHTML;
          const doc = parseHtmlDocument(html, url);

          finish({
            url,
            doc,
            elements,
            colors,
            isFull: true,
            consoleEntries,
          });
        } catch {
          finish(null);
        }
      }, SPA_RENDER_WAIT_MS);
    };

    iframe.onerror = () => finish(null);

    document.body.appendChild(iframe);
    iframe.src = url;
  });
}

function buildLoadedFromHtml(url: string, html: string, isFull: boolean): LoadedPage {
  const doc = parseHtmlDocument(html, url);
  return {
    url,
    doc,
    elements: extractElementsFromHtml(doc),
    colors: extractColorSchemeFromHtml(doc),
    isFull,
    consoleEntries: [],
  };
}

export async function loadPage(
  url: string,
  siteAuth?: ProjectSiteAuth | null,
): Promise<LoadedPage | null> {
  const sameOrigin = isSameOrigin(url);

  // Same-origin SPAs (e.g. /demo) — iframe first so React content + live styles load
  if (sameOrigin) {
    const iframeResult = await loadViaIframe(url);
    if (iframeResult) return iframeResult;
  }

  // External sites & fallback — fetch HTML via proxy / Electron / same-origin
  const fetched = await fetchPageHtml(url);
  if (fetched?.html) {
    const result = buildLoadedFromHtml(url, fetched.html, false);
    try {
      const captured = await capturePageRemote(url, REMOTE_CAPTURE_WAIT_MS, siteAuth);
      result.consoleEntries = captured.consoleEntries;
      if (captured.elements.length > 0) result.elements = captured.elements;
      if (captured.colors.length > 0) result.colors = captured.colors;
      if (captured.links.length > 0) result.linkList = captured.links;
      if (captured.html) {
        result.doc = parseHtmlDocument(captured.html, url);
      }
    } catch (err) {
      if (isSiteAuthEnabled(siteAuth, url)) {
        throw err instanceof Error ? err : new Error("Authenticated page capture failed.");
      }
      // remote capture optional when auth is not required
    }
    return result;
  }

  return null;
}

export function getPageTitle(doc: Document): string {
  return extractPageMeta(doc).title;
}

export function loadedPageFromCrawl(
  page: CrawledPageResult,
  consoleEntries: ConsoleLogEntry[] = [],
): LoadedPage {
  const html = page.html?.trim() || "<html><body></body></html>";
  return {
    url: page.url,
    doc: parseHtmlDocument(html, page.url),
    elements: page.elements ?? [],
    colors: page.colors ?? [],
    isFull: true,
    consoleEntries,
    linkList: page.links ?? [],
    buttonClicks: page.buttonClicks ?? [],
    chatbotProbe: page.chatbotProbe,
  };
}

/** Load one or many pages — uses headless crawl for external / authenticated targets. */
export async function loadPagesForScan(
  startUrl: string,
  scanScope: ProjectScanScope,
  siteAuth?: ProjectSiteAuth | null,
  options?: {
    liveScan?: boolean;
    customScanUrls?: string[];
    scanOnlyCustomUrls?: boolean;
    signal?: AbortSignal;
    onProgress?: (message: string) => void;
    onLiveSteps?: (steps: import("../types").LiveScanStep[]) => void;
    onJobStarted?: (jobId: string) => void;
    onScanJobUpdate?: (job: import("./liveScan").ScanJobSnapshot) => void;
  },
): Promise<ScanLoadResult> {
  const sameOrigin = isSameOrigin(startUrl);
  const liveScan = !!options?.liveScan;
  const authEnabled = isSiteAuthEnabled(siteAuth, startUrl);
  const onProgress = options?.onProgress;

  if (!sameOrigin || liveScan || authEnabled) {
    const crawled = await crawlSiteRemote(startUrl, scanScope, siteAuth, {
      liveScan,
      customScanUrls: options?.customScanUrls,
      scanOnlyCustomUrls: options?.scanOnlyCustomUrls,
      signal: options?.signal,
      onLiveSteps: options?.onLiveSteps,
      onProgress,
      onJobStarted: options?.onJobStarted,
      onScanJobUpdate: options?.onScanJobUpdate,
    });
    const loadedPages = crawled.pages.map((page, index) =>
      loadedPageFromCrawl(page, index === 0 ? crawled.consoleEntries : []),
    );
    const probe = crawled.chatbotProbe ?? loadedPages.find((p) => p.chatbotProbe)?.chatbotProbe;
    if (probe && loadedPages[0]) {
      loadedPages[0].chatbotProbe = probe;
    }
    return {
      pages: loadedPages,
      apiCalls: Array.isArray(crawled.apiCalls) ? crawled.apiCalls : [],
      cookieHeader: crawled.cookieHeader || "",
    };
  }

  const fullSite = scanScope === "full-site";
  const maxPages = fullSite ? 12 : 1;
  const origin = new URL(startUrl).origin;
  const visited = new Set<string>();
  const queue = [startUrl];
  const loadedPages: LoadedPage[] = [];

  while (queue.length > 0 && loadedPages.length < maxPages) {
    throwIfCancelled(options?.signal);

    const pageUrl = queue.shift()!;
    if (visited.has(pageUrl)) continue;
    visited.add(pageUrl);

    onProgress?.(`Loading page ${loadedPages.length + 1}: ${pageUrl}`);
    const loaded = await loadPage(pageUrl, siteAuth);
    if (!loaded) continue;

    loadedPages.push(loaded);

    if (!fullSite) continue;

    const links = loaded.linkList ?? [];
    for (const link of links) {
      try {
        const u = new URL(link.url);
        if (u.origin === origin && !link.url.includes("#") && !visited.has(link.url)) {
          queue.push(link.url);
        }
      } catch {
        // skip
      }
    }
  }

  onProgress?.("Discovering APIs from the target page...");
  const apiCalls = await discoverApisRemote(startUrl, siteAuth, options?.signal);
  return { pages: loadedPages, apiCalls };
}
