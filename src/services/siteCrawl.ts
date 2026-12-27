import type { ProjectScanScope, ProjectSiteAuth, LiveScanStep } from "../types";
import { apiUrl } from "./apiBase";
import { ScanCancelledError } from "./scanCancel";
import { cancelScanJobRemote, waitForScanJob } from "./liveScan";
import { authPayload } from "./siteAuth";
import { resolveTargetUrl } from "./urlUtils";
import type {
  ButtonClickResult,
  ChatbotProbeResult,
  ColorSchemeEntry,
  ConsoleLogEntry,
  UIElementInfo,
} from "../types";

export interface CrawledPageResult {
  url: string;
  title: string;
  elements: UIElementInfo[];
  colors: ColorSchemeEntry[];
  links: { url: string; text: string }[];
  html: string;
  buttonClicks?: ButtonClickResult[];
  chatbotProbe?: ChatbotProbeResult;
}

export interface SiteCrawlResult {
  scope: ProjectScanScope;
  pagesScanned: number;
  pages: CrawledPageResult[];
  consoleEntries: ConsoleLogEntry[];
  liveScan?: boolean;
  chatbotProbe?: ChatbotProbeResult | null;
  apiCalls?: import("../types").DiscoveredApiResult[];
  /** Session cookies from the crawl browser — reuse for fast link checks (no second login). */
  cookieHeader?: string;
}

interface CrawlStartResponse {
  async?: boolean;
  jobId?: string;
  liveScan?: boolean;
  error?: string;
}

async function startCrawlJob(
  url: string,
  scanScope: ProjectScanScope,
  auth: ReturnType<typeof authPayload>,
  liveScan: boolean,
  customScanUrls: string[],
  scanOnlyCustomUrls: boolean,
  signal?: AbortSignal,
): Promise<CrawlStartResponse> {
  const res = await fetch(apiUrl("/api/crawl-site"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url,
      scope: scanScope,
      auth,
      liveScan,
      customScanUrls,
      scanOnlyCustomUrls,
    }),
    signal,
  });

  const data = (await res.json().catch(() => ({}))) as CrawlStartResponse;
  if (!res.ok) {
    throw new Error(data.error || "Site crawl failed.");
  }
  return data;
}

export async function crawlSiteRemote(
  rawUrl: string,
  scanScope: ProjectScanScope,
  siteAuth?: ProjectSiteAuth | null,
  options?: {
    liveScan?: boolean;
    customScanUrls?: string[];
    scanOnlyCustomUrls?: boolean;
    signal?: AbortSignal;
    onLiveSteps?: (steps: LiveScanStep[]) => void;
    onProgress?: (message: string) => void;
    onJobStarted?: (jobId: string) => void;
    onScanJobUpdate?: (job: import("./liveScan").ScanJobSnapshot) => void;
  },
): Promise<SiteCrawlResult> {
  const url = resolveTargetUrl(rawUrl);
  if (!url) throw new Error("Invalid target URL.");

  const auth = authPayload(siteAuth ?? undefined, url);
  const liveScan = !!options?.liveScan;
  const signal = options?.signal;

  const started = await startCrawlJob(
    url,
    scanScope,
    auth,
    liveScan,
    options?.customScanUrls ?? [],
    !!options?.scanOnlyCustomUrls,
    signal,
  );

  if (!started.jobId) {
    throw new Error("Crawl job did not start.");
  }

  options?.onJobStarted?.(started.jobId);

  const job = await waitForScanJob(started.jobId, options?.onLiveSteps, {
    signal,
    onJobUpdate: options?.onScanJobUpdate,
  });
  options?.onProgress?.(`Crawled ${(job.result as SiteCrawlResult)?.pagesScanned ?? 0} page(s)`);
  return job.result as SiteCrawlResult;
}

export async function cancelActiveCrawlJob(jobId: string | null, _signal?: AbortSignal): Promise<void> {
  if (jobId) {
    await cancelScanJobRemote(jobId);
  }
}

export { ScanCancelledError };
