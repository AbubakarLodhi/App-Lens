import type { ExecutionSummary, PageAnalysis, ProjectSiteAuth, TestCase } from "../types";
import { checkAccessibility, checkSeo } from "./accessibilityChecker";
import { detectIssues, summarizeIssues } from "./issueDetector";
import { checkAllLinks, checkAllLinksAuthenticated } from "./linkChecker";
import { capturePageRemote } from "./pageCapture";
import { extractPageMeta, extractStats, parseHtmlDocument } from "./pageParser";
import { isSiteAuthEnabled } from "./siteAuth";
import {
  createAutoExecutionReports,
  executeTestCasesFull,
  mergeRerunResults,
  replaceAutoReportsForScan,
  summarizeExecution,
} from "./testCaseExecutor";
import { getTestCaseScanUrl } from "./testCaseGenerator";
import { resolveTargetUrl } from "./urlUtils";
import type { TestReport } from "../types";

function normalizeUrl(url: string): string {
  return resolveTargetUrl(url) || url.trim();
}

export type RerunFilter = "failed" | "skipped" | "selected" | "all";

export function filterCasesForRerun(
  cases: TestCase[],
  filter: RerunFilter,
  selectedIds?: string[],
): TestCase[] {
  switch (filter) {
    case "failed":
      return cases.filter((tc) => tc.status === "fail");
    case "skipped":
      return cases.filter((tc) => tc.status === "skipped" || tc.status === "not-run");
    case "selected":
      if (!selectedIds?.length) return [];
      return cases.filter((tc) => selectedIds.includes(tc.id));
    case "all":
      return cases;
    default:
      return cases;
  }
}

export async function refreshAnalysisForRerun(
  url: string,
  previous: PageAnalysis | null,
  siteAuth?: ProjectSiteAuth | null,
): Promise<PageAnalysis> {
  const capture = await capturePageRemote(url, 5000, siteAuth);
  const doc = parseHtmlDocument(capture.html, url);
  const { title, description } = extractPageMeta(doc);
  const stats = extractStats(doc);
  const accessibility = checkAccessibility(doc);
  const seo = checkSeo(doc);

  const linkList =
    capture.links.length > 0
      ? capture.links
      : (previous?.links.map((link) => ({ url: link.url, text: link.text })) ?? []);

  const links = isSiteAuthEnabled(siteAuth, url)
    ? await checkAllLinksAuthenticated(linkList, siteAuth!, undefined, url)
    : await checkAllLinks(linkList);

  const base: PageAnalysis = {
    url,
    title,
    description,
    mode: "full",
    analyzedAt: new Date().toISOString(),
    elements: capture.elements,
    colors: capture.colors,
    links,
    stats,
    warnings: previous?.warnings ?? [],
    pages: previous?.pages ?? [{ url, title, stats }],
    accessibility,
    seo,
    consoleEntries: capture.consoleEntries,
    issues: [],
    issueSummary: { total: 0, critical: 0, high: 0, medium: 0, low: 0, passed: 0 },
    generatedTestCaseCount: previous?.generatedTestCaseCount ?? 0,
    executionSummary: previous?.executionSummary,
    scanScope: previous?.scanScope,
    buttonClicks: previous?.buttonClicks,
    chatbotProbe: previous?.chatbotProbe ?? null,
  };

  const issues = detectIssues(base);
  return {
    ...base,
    issues,
    issueSummary: summarizeIssues(issues),
  };
}

export interface RerunResult {
  mergedCases: TestCase[];
  analysis: PageAnalysis;
  runSummary: ExecutionSummary;
  reports: TestReport[];
}

export async function rerunTestCases(options: {
  allProjectCases: TestCase[];
  casesToRun: TestCase[];
  url: string;
  previousAnalysis: PageAnalysis | null;
  projectId: string;
  projectName: string;
  siteAuth?: ProjectSiteAuth | null;
}): Promise<RerunResult> {
  const { allProjectCases, casesToRun, url, previousAnalysis, projectId, projectName, siteAuth } =
    options;

  if (casesToRun.length === 0) {
    throw new Error("No test cases selected to re-run.");
  }

  const analysis = await refreshAnalysisForRerun(url, previousAnalysis, siteAuth);
  const executed = await executeTestCasesFull(casesToRun, analysis, url, siteAuth);
  const mergedCases = mergeRerunResults(allProjectCases, executed);

  const normalizedUrl = normalizeUrl(url);
  const urlCases = mergedCases.filter((tc) => {
    if (tc.projectId !== projectId) return false;
    const caseUrl = getTestCaseScanUrl(tc);
    return caseUrl ? normalizeUrl(caseUrl) === normalizedUrl : false;
  });

  const runSummary = summarizeExecution(executed);
  const reports = createAutoExecutionReports(projectId, projectName, url, urlCases);

  const analysisWithExecution = {
    ...analysis,
    executionSummary: summarizeExecution(urlCases),
    generatedTestCaseCount: urlCases.length,
  };

  return {
    mergedCases,
    analysis: analysisWithExecution,
    runSummary,
    reports,
  };
}

export function applyRerunToStore(
  reports: TestReport[],
  projectId: string,
  scanUrl: string,
  nextReports: TestReport[],
): TestReport[] {
  return replaceAutoReportsForScan(reports, projectId, scanUrl, nextReports);
}
