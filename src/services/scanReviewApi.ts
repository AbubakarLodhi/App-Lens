import { apiUrl } from "./apiBase";
import type { PageAnalysis } from "../types";

export interface ScanReviewFix {
  title: string;
  severity: "critical" | "high" | "medium" | "low";
  area: string;
  why: string;
  how: string;
}

export interface ScanReview {
  verdict: "good" | "needs-work" | "critical";
  headline: string;
  summary: string;
  topFixes: ScanReviewFix[];
  suggestedTests: { name: string; instructions: string }[];
  url: string;
  provider: "cli" | "api";
  model: string;
  durationMs: number;
  createdAt: string;
}

/** Only what Claude needs, so the request stays small. */
export function scanPayload(a: PageAnalysis) {
  const isBroken = (s: unknown) => s === "error" || (typeof s === "number" && s >= 400);
  return {
    url: a.url,
    title: a.title,
    mode: a.mode,
    scanScope: a.scanScope,
    stats: a.stats,
    pages: a.pages?.map((p) => ({ url: p.url, title: p.title })),
    issueSummary: a.issueSummary,
    issues: a.issues,
    brokenLinks: a.links.filter((l) => isBroken(l.status)),
    consoleErrors: a.consoleEntries.filter((c) => c.level === "error" || c.level === "warn"),
    seo: a.seo,
    accessibility: a.accessibility,
    failedButtons: a.buttonClicks?.filter((b) => b.status === "fail"),
    failedApis: a.apiTests?.filter((t) => !t.passed),
    apiTestSummary: a.apiTestSummary,
    executionSummary: a.executionSummary,
    chatbot: a.chatbotProbe,
    warnings: a.warnings,
  };
}

export async function requestScanReview(a: PageAnalysis): Promise<ScanReview> {
  const token = localStorage.getItem("applens-auth-token");
  let res: Response;
  try {
    res = await fetch(apiUrl("/api/scan-review"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(scanPayload(a)),
    });
  } catch {
    throw new Error("Cannot reach the AppLens API. Run `npm run dev` (API on port 3001).");
  }
  const data = (await res.json().catch(() => ({}))) as { review?: ScanReview; error?: string };
  if (!res.ok || !data.review) throw new Error(data.error || `Claude review failed (${res.status})`);
  return data.review;
}

export async function fetchScanReviewMeta(): Promise<{ aiProvider: "cli" | "api" | "off"; model: string | null }> {
  const res = await fetch(apiUrl("/api/scan-review/meta"));
  if (!res.ok) throw new Error("meta");
  return res.json();
}
