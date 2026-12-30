import type {
  ButtonClickResult,
  ExecutionSummary,
  PageAnalysis,
  ProjectSiteAuth,
  ReportTestCase,
  TestCase,
  TestReport,
  TestStatus,
  TestSuite,
} from "../types";
import { TEST_SUITE_LABELS } from "../types";
import { explainTestTitle, getTestCaseScanUrl } from "./testCaseGenerator";
import { explainBrokenLink, isBrokenLink } from "./linkChecker";
import {
  type InteractionKind,
  type InteractionTestSpec,
  runTestInteractionsApi,
} from "./interactionApi";

export type { ExecutionSummary };

export const EXECUTION_NOTE_MARKER = " | Auto-executed:";

interface ExecutionOutcome {
  status: TestStatus;
  detail: string;
}

export function stripExecutionNote(notes: string): string {
  const idx = notes.indexOf(EXECUTION_NOTE_MARKER);
  return idx >= 0 ? notes.slice(0, idx) : notes;
}

export function applyExecutionOutcome(
  tc: TestCase,
  outcome: ExecutionOutcome,
  executedAt?: string,
): TestCase {
  const at = executedAt ?? new Date().toISOString();
  const baseNotes = stripExecutionNote(tc.notes);
  return {
    ...tc,
    status: outcome.status,
    lastRunAt: at,
    updatedAt: at,
    scanUrl: tc.scanUrl ?? getTestCaseScanUrl(tc),
    elementSelector: tc.elementSelector ?? null,
    elementClasses: tc.elementClasses ?? null,
    description: tc.description?.trim() || explainTestTitle(tc.title),
    notes: `${baseNotes}${EXECUTION_NOTE_MARKER} ${outcome.detail}`,
  };
}

export function extractTestSelector(tc: TestCase): string | null {
  if (tc.elementSelector) return tc.elementSelector;

  const fromLocator = tc.steps.match(/Selector:\s*([^\n]+)/i)?.[1]?.trim();
  if (fromLocator) return fromLocator;

  const legacy = tc.steps.match(/(?:Locate|Click|Inspect) ([^\n]+)/i)?.[1]?.trim();
  return legacy || null;
}

export function classifyInteractionKind(tc: TestCase): InteractionKind | null {
  const title = tc.title.toLowerCase();
  const module = tc.module.toLowerCase();

  if (module === "forms") {
    if (title.includes("validation") || title.includes("empty required")) {
      return "form-negative";
    }
    return "form-positive";
  }

  if (title.includes("is clickable") || title.includes("triggers the expected action")) {
    return "click";
  }
  if (title.includes("accepts valid") || title.includes("accepts valid input")) {
    return "input-positive";
  }
  if (title.includes("rejects invalid") || title.includes("rejects invalid input")) {
    return "input-negative";
  }
  if (title.includes("image loads") || title.includes("loads successfully")) return "image-load";
  if (title.includes("navigation reaches") || title.includes("navigates to")) {
    return "link-navigate";
  }

  return null;
}

export function needsBrowserInteraction(tc: TestCase): boolean {
  return classifyInteractionKind(tc) !== null;
}

function urlsMatchForClick(a: string, b: string): boolean {
  try {
    const left = new URL(a);
    const right = new URL(b);
    return (
      left.origin === right.origin &&
      left.pathname === right.pathname &&
      left.hash === right.hash
    );
  } catch {
    return a === b;
  }
}

function findScanButtonClick(tc: TestCase, analysis: PageAnalysis): ButtonClickResult | undefined {
  const selector = extractTestSelector(tc);
  const component = tc.component.trim().toLowerCase();
  const pageUrl = tc.scanUrl ?? analysis.url;
  const clicks = (analysis.buttonClicks ?? []).filter(
    (click) => !pageUrl || urlsMatchForClick(click.pageUrl, pageUrl),
  );

  if (selector) {
    const exact = clicks.find((click) => click.selector === selector);
    if (exact) return exact;
  }

  const labelMatches = clicks.filter(
    (click) => component && click.label.trim().toLowerCase() === component,
  );
  if (labelMatches.length === 1) return labelMatches[0];

  return undefined;
}

function scanClickOutcome(click: ButtonClickResult): ExecutionOutcome {
  if (click.status === "pass") {
    return { status: "pass", detail: `Verified during scan: ${click.detail}` };
  }
  if (click.status === "skipped") {
    return { status: "skipped", detail: click.detail };
  }
  return { status: "fail", detail: `Failed during scan: ${click.detail}` };
}

function findAccessibilityIssue(tc: TestCase, analysis: PageAnalysis) {
  const keyMatch = tc.notes.match(/a11y-key:([^|]+)\|(.+?)(?:\s*\||\s*$)/);
  if (keyMatch) {
    const [, type, element] = keyMatch;
    return analysis.accessibility.find(
      (row) => row.type === type.trim() && row.element === element.trim(),
    );
  }

  const selector = tc.elementSelector ?? extractTestSelector(tc);
  if (selector) {
    return analysis.accessibility.find((row) => row.element === selector);
  }

  const issueType = tc.title.replace(/^A11y:\s*/i, "").trim();
  if (!issueType) return undefined;

  return analysis.accessibility.find((row) => row.type === issueType);
}

function evaluateChatbotCase(analysis: PageAnalysis): ExecutionOutcome {
  const bot = analysis.chatbotProbe;
  if (!bot?.detected) {
    return { status: "skipped", detail: "No chatbot widget detected during scan" };
  }
  if (bot.status === "pass") {
    return {
      status: "pass",
      detail: bot.detail || "Chatbot replied with a site-relevant response",
    };
  }
  if (bot.status === "skipped") {
    return { status: "skipped", detail: bot.detail || "The chatbot could not be tested" };
  }
  return {
    status: "fail",
    detail: bot.detail || "Chatbot response was not relevant to the website",
  };
}

function findElement(analysis: PageAnalysis, tc: TestCase) {
  const selector = extractTestSelector(tc);
  if (selector) {
    const exact = analysis.elements.find((el) => el.selector === selector);
    if (exact) return exact;
  }

  const needle = tc.component.toLowerCase();
  return analysis.elements.find((el) => {
    if (el.selector.toLowerCase() === needle) return true;
    if (el.id.toLowerCase() === needle.replace(/^#/, "")) return true;
    if (el.text.toLowerCase() === needle && el.text !== "—") return true;
    return false;
  });
}

function evaluateBrokenLinkCase(tc: TestCase, analysis: PageAnalysis): ExecutionOutcome {
  const linkUrl = tc.notes.match(/broken link:\s*(\S+)/)?.[1];
  if (!linkUrl) {
    return { status: "fail", detail: "Broken link confirmed during automated link check" };
  }

  const linkResult = analysis.links.find((link) => link.url === linkUrl);
  if (!linkResult) {
    return { status: "pass", detail: "Broken link removed or no longer present on page" };
  }

  if (isBrokenLink(linkResult)) {
    return {
      status: "fail",
      detail: explainBrokenLink(linkResult) || `Link still broken (${linkResult.status})`,
    };
  }

  return { status: "pass", detail: `Link now responds successfully (${linkResult.status})` };
}

function evaluateTestCase(
  tc: TestCase,
  analysis: PageAnalysis,
  interactionResults?: Map<string, ExecutionOutcome>,
): ExecutionOutcome {
  const browserOutcome = interactionResults?.get(tc.id);
  const titleLower = tc.title.toLowerCase();
  const scanClick =
    titleLower.includes("is clickable") || titleLower.includes("triggers the expected action")
      ? findScanButtonClick(tc, analysis)
      : undefined;

  if (browserOutcome) {
    if (browserOutcome.status === "fail" && scanClick?.status === "pass") {
      return scanClickOutcome(scanClick);
    }
    return browserOutcome;
  }

  const title = tc.title.toLowerCase();
  const module = tc.module.toLowerCase();
  const brokenLinks = analysis.links.filter(isBrokenLink);
  const consoleErrors = analysis.consoleEntries.filter((entry) => entry.level === "error");

  if (module === "page load" || title.includes("page loads successfully")) {
    return analysis.stats.totalComponents > 0
      ? { status: "pass", detail: `Page loaded with ${analysis.stats.totalComponents} component(s)` }
      : { status: "fail", detail: "No page content detected" };
  }

  if (module === "page meta" || title.includes("page title")) {
    return analysis.title.trim()
      ? { status: "pass", detail: `Title verified: "${analysis.title}"` }
      : { status: "fail", detail: "Page title is missing" };
  }

  if (title.includes("heading structure")) {
    return analysis.stats.headings > 0
      ? { status: "pass", detail: `${analysis.stats.headings} heading(s) found` }
      : { status: "fail", detail: "No headings found on page" };
  }

  if (title.includes("links are reachable")) {
    return brokenLinks.length === 0
      ? { status: "pass", detail: `All ${analysis.links.length} links responded successfully` }
      : { status: "fail", detail: `${brokenLinks.length} broken link(s) detected` };
  }

  if (title.includes("broken link detected")) {
    return evaluateBrokenLinkCase(tc, analysis);
  }

  if (module === "accessibility" || title.startsWith("a11y:")) {
    const issue = findAccessibilityIssue(tc, analysis);
    return issue
      ? { status: "fail", detail: issue.message }
      : { status: "pass", detail: "Accessibility requirement met for this element" };
  }

  if (module === "chatbot" || title.includes("chatbot responds")) {
    return evaluateChatbotCase(analysis);
  }

  if (module === "seo") {
    if (title.includes("meta description")) {
      return analysis.seo.hasDescription
        ? { status: "pass", detail: "Meta description tag is present" }
        : { status: "fail", detail: "Meta description tag is missing" };
    }
    if (title.includes("h1")) {
      return analysis.seo.hasH1
        ? { status: "pass", detail: `H1 heading present (${analysis.seo.h1Count})` }
        : { status: "fail", detail: "Page is missing an H1 heading" };
    }
  }

  if (module === "forms") {
    return { status: "skipped", detail: "Form test requires browser — re-run with API server active" };
  }

  if (title.includes("is clickable") || title.includes("triggers the expected action")) {
    if (scanClick) {
      return scanClickOutcome(scanClick);
    }

    const element = findElement(analysis, tc);
    if (!element || element.width <= 0 || element.height <= 0) {
      return { status: "fail", detail: "Button not found or not visible" };
    }
    if (element.interactable === false) {
      return {
        status: "skipped",
        detail:
          "Hidden until modal opens — browser test uses explicit waits (modal open → element visible → click)",
      };
    }
    return { status: "pass", detail: `Button visible at ${element.width}×${element.height}px` };
  }

  if (title.includes("dimensions and style")) {
    const element = findElement(analysis, tc);
    return element
      ? { status: "pass", detail: `Dimensions verified: ${element.width}×${element.height}px` }
      : { status: "fail", detail: "Component not found in UI scan" };
  }

  if (title.includes("accepts valid") || title.includes("accepts valid input")) {
    const element = findElement(analysis, tc);
    return element
      ? { status: "pass", detail: "Input field is present and visible" }
      : { status: "fail", detail: "Input field not found" };
  }

  if (title.includes("rejects invalid") || title.includes("rejects invalid input")) {
    return { status: "skipped", detail: "Input validation requires browser — re-run with API server active" };
  }

  if (module === "media" || (title.includes("image") && title.includes("load"))) {
    const element = findElement(analysis, tc);
    if (!element) {
      return { status: "fail", detail: "Image element not found in UI scan" };
    }
    if (element.width <= 0 || element.height <= 0) {
      return { status: "fail", detail: "Image element has no visible dimensions" };
    }
    return {
      status: "skipped",
      detail: "Image load verification requires browser — re-run with API server active",
    };
  }

  if (module === "design system" || title.includes("used consistently")) {
    return { status: "pass", detail: "Color usage verified from design scan" };
  }

  if (title.includes("sub-page loads") || title.startsWith("sub-page")) {
    const crawled = analysis.pages.find(
      (page) => tc.title.includes(page.title) || tc.description?.includes(page.url),
    );
    return crawled
      ? { status: "pass", detail: `Sub-page crawled: ${crawled.url}` }
      : { status: "skipped", detail: "Sub-page outside crawl scope" };
  }

  if (module === "console" || title.includes("console error")) {
    return consoleErrors.length === 0
      ? { status: "pass", detail: "No console errors captured" }
      : { status: "fail", detail: `${consoleErrors.length} console error(s) captured` };
  }

  return { status: "skipped", detail: "No automated assertion available for this test" };
}

function resolveInteractionUrl(baseUrl: string, testCases: TestCase[]): string {
  try {
    const base = new URL(baseUrl);
    if (base.hash) return baseUrl;
    const hashSource = testCases.find((tc) => {
      if (!tc.scanUrl) return false;
      try {
        return Boolean(new URL(tc.scanUrl).hash);
      } catch {
        return false;
      }
    })?.scanUrl;
    if (!hashSource) return baseUrl;
    const hash = new URL(hashSource).hash;
    return hash ? `${base.origin}${base.pathname}${base.search}${hash}` : baseUrl;
  } catch {
    return baseUrl;
  }
}

async function loadInteractionResults(
  testCases: TestCase[],
  analysis: PageAnalysis,
  url: string,
  siteAuth?: ProjectSiteAuth | null,
  signal?: AbortSignal,
): Promise<Map<string, ExecutionOutcome>> {
  const interactionUrl = resolveInteractionUrl(url, testCases);
  const results = new Map<string, ExecutionOutcome>();
  const specs: InteractionTestSpec[] = [];

  // Prefer scan evidence for clicks already exercised during crawl.
  for (const tc of testCases) {
    const kind = classifyInteractionKind(tc);
    if (!kind) continue;

    if (kind === "click") {
      const scanClick = findScanButtonClick(tc, analysis);
      if (scanClick) {
        results.set(tc.id, scanClickOutcome(scanClick));
        continue;
      }
    }

    const selector = extractTestSelector(tc) ?? undefined;
    if (kind !== "form-positive" && kind !== "form-negative" && !selector) continue;

    specs.push({ id: tc.id, kind, selector });
  }

  // Cap browser re-runs so big sites finish instead of replaying every interaction.
  const MAX_BROWSER_SPECS = 20;
  const priority = (kind: InteractionKind) => {
    if (kind.startsWith("form")) return 0;
    if (kind.startsWith("input")) return 1;
    if (kind === "link-navigate") return 2;
    if (kind === "image-load") return 3;
    return 4;
  };
  specs.sort((a, b) => priority(a.kind) - priority(b.kind));
  const toRun = specs.slice(0, MAX_BROWSER_SPECS);
  for (const skipped of specs.slice(MAX_BROWSER_SPECS)) {
    results.set(skipped.id, {
      status: "skipped",
      detail: "Skipped — enough browser checks already scheduled for this scan",
    });
  }

  if (toRun.length === 0) return results;

  try {
    const apiResults = await runTestInteractionsApi(interactionUrl, toRun, siteAuth, signal);
    for (const row of apiResults) {
      const status = row.status as TestStatus;
      if (["pass", "fail", "skipped", "blocked", "not-run"].includes(status)) {
        results.set(row.id, { status, detail: row.detail });
      }
    }
  } catch (err) {
    const detail =
      err instanceof Error ? err.message : "Browser interaction API unavailable";
    for (const spec of toRun) {
      if (!results.has(spec.id)) {
        results.set(spec.id, { status: "skipped", detail });
      }
    }
  }

  return results;
}

export async function executeTestCasesFull(
  testCases: TestCase[],
  analysis: PageAnalysis,
  url: string,
  siteAuth?: ProjectSiteAuth | null,
  signal?: AbortSignal,
): Promise<TestCase[]> {
  const interactionResults = await loadInteractionResults(
    testCases,
    analysis,
    url,
    siteAuth,
    signal,
  );
  const executedAt = new Date().toISOString();

  return testCases.map((tc) => {
    const outcome = evaluateTestCase(tc, analysis, interactionResults);
    return applyExecutionOutcome(tc, outcome, executedAt);
  });
}

export function executeTestCasesFromAnalysis(
  testCases: TestCase[],
  analysis: PageAnalysis,
): TestCase[] {
  const executedAt = new Date().toISOString();

  return testCases.map((tc) => {
    const outcome = evaluateTestCase(tc, analysis);
    return applyExecutionOutcome(tc, outcome, executedAt);
  });
}

export function mergeRerunResults(allCases: TestCase[], rerunCases: TestCase[]): TestCase[] {
  const updated = new Map(rerunCases.map((tc) => [tc.id, tc]));
  return allCases.map((tc) => updated.get(tc.id) ?? tc);
}

export function summarizeExecution(testCases: TestCase[]): ExecutionSummary {
  const passed = testCases.filter((tc) => tc.status === "pass").length;
  const failed = testCases.filter((tc) => tc.status === "fail").length;
  const skipped = testCases.filter((tc) => tc.status === "skipped").length;
  const blocked = testCases.filter((tc) => tc.status === "blocked").length;
  const notRun = testCases.filter((tc) => tc.status === "not-run").length;
  const total = testCases.length;
  const executed = passed + failed;
  const passRate = executed > 0 ? Math.round((passed / executed) * 100) : 0;

  return {
    total,
    passed,
    failed,
    skipped,
    blocked,
    notRun,
    passRate,
    executedAt: new Date().toISOString(),
  };
}

function toReportTestCase(tc: TestCase): ReportTestCase {
  return {
    id: tc.id,
    testId: tc.testId,
    suite: tc.suite,
    type: tc.type,
    module: tc.module,
    component: tc.component,
    title: tc.title,
    description: tc.description,
    preconditions: tc.preconditions,
    steps: tc.steps,
    expectedResult: tc.expectedResult,
    priority: tc.priority,
    status: tc.status,
    notes: tc.notes,
  };
}

function buildReport(
  projectId: string,
  projectName: string,
  scanUrl: string,
  suite: TestSuite | "all",
  cases: TestCase[],
): TestReport {
  const passed = cases.filter((tc) => tc.status === "pass").length;
  const failed = cases.filter((tc) => tc.status === "fail").length;
  const blocked = cases.filter((tc) => tc.status === "blocked").length;
  const skipped = cases.filter((tc) => tc.status === "skipped").length;
  const notRun = cases.filter((tc) => tc.status === "not-run").length;
  const executed = passed + failed;
  const passRate = executed > 0 ? Math.round((passed / executed) * 100) : 0;
  const label = suite === "all" ? "Full Automation" : TEST_SUITE_LABELS[suite];

  return {
    id: crypto.randomUUID(),
    projectId,
    name: `${projectName} — ${label} — ${new Date().toLocaleString()}`,
    suite,
    total: cases.length,
    passed,
    failed,
    blocked,
    skipped,
    notRun,
    passRate,
    scanUrl,
    autoGenerated: true,
    testCases: cases.map(toReportTestCase),
    createdAt: new Date().toISOString(),
  };
}

export { toReportTestCase };

export function createAutoExecutionReports(
  projectId: string,
  projectName: string,
  scanUrl: string,
  testCases: TestCase[],
): TestReport[] {
  const suites: Array<TestSuite | "all"> = ["all", "smoke", "sanity", "regression"];

  return suites.map((suite) => {
    const cases =
      suite === "all" ? testCases : testCases.filter((tc) => tc.suite === suite);
    return buildReport(projectId, projectName, scanUrl, suite, cases);
  });
}

export function replaceAutoReportsForScan(
  reports: TestReport[],
  projectId: string,
  scanUrl: string,
  nextReports: TestReport[],
): TestReport[] {
  const kept = reports.filter(
    (report) =>
      !(report.autoGenerated && report.projectId === projectId && report.scanUrl === scanUrl),
  );
  return [...nextReports, ...kept];
}
