import type {
  ButtonClickResult,
  ChatbotProbeResult,
  ConsoleLogEntry,
  LiveScanStep,
  PageAnalysis,
  PageStats,
  ProjectScanScope,
  ProjectSiteAuth,
  ScanPhase,
} from "../types";
import { MAX_SAME_ORIGIN_CRAWL_PAGES } from "../types";
import { checkAccessibility, checkSeo } from "./accessibilityChecker";
import { detectIssues, summarizeIssues } from "./issueDetector";
import { checkAllLinks, checkAllLinksAuthenticated, extractLinksFromDocument } from "./linkChecker";
import { loadPagesForScan } from "./pageLoader";
import { throwIfCancelled } from "./scanCancel";
import { isSiteAuthEnabled } from "./siteAuth";
import { extractPageMeta, extractStats } from "./pageParser";
import { isSameOrigin, resolveTargetUrl } from "./urlUtils";

export type ScanProgressCallback = (phase: ScanPhase, progress: number, message: string) => void;

function buildScanWarnings(mode: PageAnalysis["mode"], stats: PageStats): string[] {
  const warnings: string[] = [];

  const looksEmpty =
    stats.totalComponents === 0 ||
    (stats.totalComponents <= 2 && stats.links <= 1 && stats.headings === 0);

  if (looksEmpty) {
    warnings.push(
      "Very little content was found. This site may load content with JavaScript — try npm run start for a deeper scan.",
    );
  } else if (mode === "html" && stats.totalComponents <= 5) {
    warnings.push(
      "Some interactive content may not be visible in this scan. Live dimensions and console logs require JavaScript rendering.",
    );
  }

  return warnings;
}

export async function runAutoAnalysis(
  rawUrl: string,
  onProgress?: ScanProgressCallback,
  siteAuth?: ProjectSiteAuth | null,
  scanScope: ProjectScanScope = "homepage",
  options?: {
    liveScan?: boolean;
    customScanUrls?: string[];
    scanOnlyCustomUrls?: boolean;
    signal?: AbortSignal;
    onLiveSteps?: (steps: LiveScanStep[]) => void;
    onJobStarted?: (jobId: string) => void;
    onScanJobUpdate?: (job: import("./liveScan").ScanJobSnapshot) => void;
  },
): Promise<PageAnalysis> {
  const url = resolveTargetUrl(rawUrl);
  if (!url) throw new Error("Invalid URL — try https://example.com or /demo");

  const authEnabled = isSiteAuthEnabled(siteAuth, url);
  const fullSite = scanScope === "full-site";
  const isExternal = !isSameOrigin(url);

  onProgress?.(
    "loading",
    5,
    authEnabled
      ? `Signing in at ${siteAuth!.loginUrl?.trim() || url}, then opening ${url}...`
      : fullSite
        ? `Exploring all sections from ${url}...`
        : "Loading website...",
  );

  onProgress?.(
    "crawl",
    10,
    fullSite
      ? `Full-site scan — crawling up to ${isExternal ? 25 : MAX_SAME_ORIGIN_CRAWL_PAGES} pages...`
      : authEnabled
        ? `Logging in and capturing ${url}...`
        : `Capturing ${url}...`,
  );

  const loaded = await loadPagesForScan(url, scanScope, siteAuth, {
    liveScan: options?.liveScan,
    customScanUrls: options?.customScanUrls,
    scanOnlyCustomUrls: options?.scanOnlyCustomUrls,
    signal: options?.signal,
    onLiveSteps: options?.onLiveSteps,
    onJobStarted: options?.onJobStarted,
    onScanJobUpdate: options?.onScanJobUpdate,
    onProgress: (message) => onProgress?.("crawl", 15, message),
  });
  const loadedPages = loaded.pages;
  let apiTests = loaded.apiCalls ?? [];
  const cookieHeader = loaded.cookieHeader || "";

  throwIfCancelled(options?.signal);

  if (loadedPages.length === 0) {
    throw new Error(
      `Could not load "${url}". Paste a full URL like https://example.com, use /demo for local testing, or run npm run start for the Electron app.`,
    );
  }

  if (apiTests.length === 0) {
    onProgress?.("crawl", 35, "No APIs seen yet — probing the page for API calls...");
  } else {
    const failedApis = apiTests.filter((a) => !a.passed).length;
    onProgress?.(
      "crawl",
      35,
      `API check — ${apiTests.length} request(s) observed (${apiTests.length - failedApis} passed, ${failedApis} failed)...`,
    );
  }

  const hasFullScan = loadedPages.some((p) => p?.isFull);
  const mode: PageAnalysis["mode"] = hasFullScan ? "full" : "html";

  onProgress?.("ui", 40, `Analyzing ${loadedPages.length} page(s)...`);

  const main = loadedPages[0]!;
  const { title, description } = extractPageMeta(main.doc);

  let allElements = [...main.elements];
  let allColors = [...main.colors];
  let allAccessibility = checkAccessibility(main.doc);
  const seo = checkSeo(main.doc);

  const allButtonClicks: ButtonClickResult[] = loadedPages.flatMap((p) => p?.buttonClicks ?? []);
  const chatbotProbe: ChatbotProbeResult | null =
    loadedPages.find((p) => p?.chatbotProbe?.detected)?.chatbotProbe ??
    loadedPages.find((p) => p?.chatbotProbe)?.chatbotProbe ??
    null;

  const scannedPages = loadedPages
    .map((page) => {
      if (!page) return null;
      const meta = extractPageMeta(page.doc);
      return {
        url: page.url,
        title: meta.title,
        stats: extractStats(page.doc),
        buttonClicks: page.buttonClicks,
      };
    })
    .filter(Boolean) as PageAnalysis["pages"];

  for (const page of loadedPages.slice(1)) {
    if (!page) continue;
    allElements = [...allElements, ...page.elements];
    allColors = [...allColors, ...page.colors];
    allAccessibility = [...allAccessibility, ...checkAccessibility(page.doc)];
  }

  const stats = { ...scannedPages[0].stats };
  for (const p of scannedPages.slice(1)) {
    stats.buttons += p.stats.buttons;
    stats.inputs += p.stats.inputs;
    stats.images += p.stats.images;
    stats.links += p.stats.links;
    stats.headings += p.stats.headings;
    stats.forms += p.stats.forms;
    stats.totalComponents += p.stats.totalComponents;
  }

  throwIfCancelled(options?.signal);

  const seenLinks = new Set<string>();
  const linkList: { url: string; text: string }[] = [];
  for (const page of loadedPages) {
    if (!page) continue;
    const pageLinks = page.linkList ?? extractLinksFromDocument(page.doc, page.url);
    for (const link of pageLinks) {
      if (!seenLinks.has(link.url)) {
        seenLinks.add(link.url);
        linkList.push(link);
      }
    }
  }

  const linksToCheck = Math.min(60, linkList.length);
  onProgress?.(
    "links",
    65,
    `Checking ${linksToCheck} link(s) — Chrome is closed; running fast HTTP checks...`,
  );

  const links = isSiteAuthEnabled(siteAuth, url)
    ? await checkAllLinksAuthenticated(
        linkList,
        siteAuth!,
        (done, total) => {
          const pct = 65 + Math.round((done / Math.max(total, 1)) * 25);
          onProgress?.("links", pct, `Checking links ${done}/${total}...`);
        },
        url,
        cookieHeader,
      )
    : await checkAllLinks(linkList, (done, total) => {
        const pct = 65 + Math.round((done / Math.max(total, 1)) * 25);
        onProgress?.("links", pct, `Checking links ${done}/${total}...`);
      });

  throwIfCancelled(options?.signal);

  onProgress?.("testcases", 90, "Detecting issues...");

  const consoleEntries: ConsoleLogEntry[] = loadedPages.flatMap((p) => p?.consoleEntries ?? []);
  const warnings = buildScanWarnings(mode, stats);
  if (isSiteAuthEnabled(siteAuth, url)) {
    warnings.unshift("Authenticated scan — results reflect the logged-in session.");
  }
  const customUrlCount = options?.customScanUrls?.length ?? 0;
  if (chatbotProbe?.detected) {
    if (chatbotProbe.status === "pass") {
      warnings.unshift(
        `Chatbot detected — test message answered with a site-related response (${chatbotProbe.relevanceScore ?? 0}% relevance).`,
      );
    } else if (chatbotProbe.status === "skipped") {
      warnings.unshift(`Chatbot not tested — ${chatbotProbe.detail}`);
    } else {
      warnings.unshift(`Chatbot issue — ${chatbotProbe.detail}`);
    }
  }

  if (fullSite) {
    const navigated = allButtonClicks.filter((c) => c.outcome === "navigate").length;
    const customNote =
      customUrlCount > 0
        ? options?.scanOnlyCustomUrls
          ? ` ${customUrlCount} custom URL(s) only.`
          : ` ${customUrlCount} custom URL(s) plus auto-discovery.`
        : "";
    warnings.unshift(
      `Full-site scan — visited ${loadedPages.length} page(s), clicked ${allButtonClicks.length} button(s) (${navigated} navigations).${customNote} Flow: open page → click all buttons → next page.`,
    );
  } else {
    const buttonNote =
      allButtonClicks.length > 0
        ? ` Clicked ${allButtonClicks.length} button(s) on the page.`
        : "";
    warnings.unshift(
      `Homepage-only scan — analyzed the Target URL.${buttonNote} Enable Full-site or add custom URLs in Project settings to scan more pages.`,
    );
  }

  if (apiTests.length > 0) {
    const failed = apiTests.filter((a) => !a.passed).length;
    warnings.unshift(
      `API testing — ${apiTests.length} API request(s) checked during automation (${apiTests.length - failed} passed, ${failed} failed).`,
    );
  } else {
    warnings.unshift(
      "API testing — no XHR/fetch API calls were observed on this site during the scan.",
    );
  }

  const apiTestSummary = {
    total: apiTests.length,
    passed: apiTests.filter((a) => a.passed).length,
    failed: apiTests.filter((a) => !a.passed).length,
    passRate: apiTests.length
      ? Math.round((apiTests.filter((a) => a.passed).length / apiTests.length) * 100)
      : 0,
  };

  const baseAnalysis: PageAnalysis = {
    url,
    title,
    description,
    mode,
    analyzedAt: new Date().toISOString(),
    elements: allElements,
    colors: allColors,
    links,
    stats,
    warnings,
    pages: scannedPages,
    accessibility: allAccessibility,
    seo,
    consoleEntries,
    issues: [],
    issueSummary: { total: 0, critical: 0, high: 0, medium: 0, low: 0, passed: 0 },
    generatedTestCaseCount: 0,
    scanScope,
    buttonClicks: allButtonClicks.length > 0 ? allButtonClicks : undefined,
    chatbotProbe: chatbotProbe?.detected ? chatbotProbe : undefined,
    apiTests: apiTests.length > 0 ? apiTests : undefined,
    apiTestSummary: apiTests.length > 0 ? apiTestSummary : undefined,
  };

  const issues = detectIssues(baseAnalysis);
  const issueSummary = summarizeIssues(issues);

  onProgress?.("testcases", 95, "Generating test cases...");

  return {
    ...baseAnalysis,
    issues,
    issueSummary,
  };
}
