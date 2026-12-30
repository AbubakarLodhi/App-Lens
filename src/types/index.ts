export type TestSuite = "smoke" | "sanity" | "regression";
export type TestType = "positive" | "negative" | "ui-ux" | "functional" | "general";
export type TestStatus = "not-run" | "pass" | "fail" | "blocked" | "skipped";
export type TestPriority = "critical" | "high" | "medium" | "low";
export type LogLevel = "error" | "warn" | "info" | "debug" | "log";
export type ScanMode = "full" | "html" | "limited";
export type ScanPhase =
  | "idle"
  | "loading"
  | "crawl"
  | "ui"
  | "links"
  | "testcases"
  | "executing"
  | "done"
  | "error";

export type SiteLoginRole = "user" | "expert" | "publisher" | "";

/** homepage = only the target URL; full-site = crawl every internal section (up to 25 pages). */
export type ProjectScanScope = "homepage" | "full-site";

export const DEFAULT_PROJECT_SCAN_SCOPE: ProjectScanScope = "homepage";
export const MAX_FULL_SITE_PAGES = 25;
export const MAX_SAME_ORIGIN_CRAWL_PAGES = 12;

export interface ProjectSiteAuth {
  enabled: boolean;
  loginUrl: string;
  username: string;
  password: string;
  /** For multi-role login pages (e.g. AiyuBot User / Expert / Publisher). */
  loginRole: SiteLoginRole;
  usernameSelector: string;
  passwordSelector: string;
  submitSelector: string;
  /** Sign in yourself in Chrome (recommended when Cloudflare blocks automation). */
  manualLogin?: boolean;
  /** cf_clearance cookie copied from your normal browser after passing Cloudflare. */
  cfClearance?: string;
}

export interface LiveScanStep {
  at: string;
  message: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  baseUrl: string;
  /** homepage = scan only the target page; full-site = explore all internal sections. */
  scanScope?: ProjectScanScope;
  /** Open visible Chrome during scan and stream steps to AppLens. */
  liveScan?: boolean;
  /** Optional pages to visit during full-site scans (one URL per entry). */
  customScanUrls?: string[];
  /** When true, only visit customScanUrls (no auto-discovery from links/buttons). */
  scanOnlyCustomUrls?: boolean;
  siteAuth?: ProjectSiteAuth;
  createdAt: string;
  updatedAt: string;
}

export const EMPTY_PROJECT_SITE_AUTH: ProjectSiteAuth = {
  enabled: false,
  loginUrl: "",
  username: "",
  password: "",
  loginRole: "user",
  usernameSelector: "",
  passwordSelector: "",
  submitSelector: "",
  manualLogin: false,
  cfClearance: "",
};

export interface TestCase {
  id: string;
  projectId: string;
  testId: string;
  suite: TestSuite;
  type: TestType;
  module: string;
  component: string;
  title: string;
  description: string;
  preconditions: string;
  steps: string;
  expectedResult: string;
  priority: TestPriority;
  status: TestStatus;
  lastRunAt: string | null;
  notes: string;
  /** Set on auto-generated cases so URL filtering survives execution notes. */
  scanUrl?: string | null;
  /** Verified CSS selector from the live DOM scan (not truncated). */
  elementSelector?: string | null;
  /** Full class attribute from the scanned element. */
  elementClasses?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ConsoleLogKind = "page" | "resource" | "script";

export interface ConsoleLogEntry {
  id: string;
  level: LogLevel;
  message: string;
  timestamp: string;
  source?: string;
  kind?: ConsoleLogKind;
}

export interface LinkCheckResult {
  url: string;
  text: string;
  status: number | "error" | "pending" | "skipped" | "unverified";
  responseTime: number | null;
  error?: string;
  reason?: string;
}

export interface UIElementInfo {
  tag: string;
  id: string;
  classes: string;
  text: string;
  /** aria-label, title or image alt: the name of an icon-only control. */
  ariaLabel?: string;
  width: number;
  height: number;
  x: number;
  y: number;
  backgroundColor: string;
  color: string;
  fontSize: string;
  fontFamily: string;
  margin: string;
  padding: string;
  borderRadius: string;
  display: string;
  selector: string;
  /** True when visible and clickable at scan time. */
  interactable?: boolean;
}

export interface ColorSchemeEntry {
  color: string;
  count: number;
  elements: string[];
}

export interface Screenshot {
  id: string;
  name: string;
  /** Small viewport thumbnail shown in the gallery */
  previewDataUrl: string;
  /** @deprecated legacy field — full image may be in IndexedDB */
  dataUrl?: string;
  url: string;
  createdAt: string;
  notes: string;
  width?: number;
  height?: number;
}

export interface VideoRecording {
  id: string;
  name: string;
  duration: number;
  createdAt: string;
  notes: string;
  mimeType: string;
}

export interface ReportTestCase {
  id: string;
  testId: string;
  suite: TestSuite;
  type: TestType;
  module: string;
  component: string;
  title: string;
  description: string;
  preconditions: string;
  steps: string;
  expectedResult: string;
  priority: TestPriority;
  status: TestStatus;
  notes: string;
}

export interface TestReport {
  id: string;
  projectId: string;
  name: string;
  suite: TestSuite | "all";
  total: number;
  passed: number;
  failed: number;
  blocked: number;
  skipped: number;
  notRun?: number;
  passRate?: number;
  scanUrl?: string;
  autoGenerated?: boolean;
  testCases?: ReportTestCase[];
  createdAt: string;
}

export interface ExecutionSummary {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  blocked: number;
  notRun: number;
  passRate: number;
  executedAt: string;
}

export interface PageStats {
  buttons: number;
  inputs: number;
  images: number;
  links: number;
  headings: number;
  forms: number;
  totalComponents: number;
}

export type ButtonClickOutcome =
  | "navigate"
  | "modal"
  | "ui-update"
  | "no-change"
  | "error"
  | "skipped";

export interface ChatbotProbeResult {
  pageUrl: string;
  detected: boolean;
  status: "pass" | "fail" | "skipped" | "not_found";
  widgetType?: string | null;
  launcherSelector?: string | null;
  testMessage: string;
  botResponse?: string | null;
  related: boolean;
  relevanceScore?: number;
  detail: string;
}

export interface ButtonClickResult {
  pageUrl: string;
  selector: string;
  label: string;
  outcome: ButtonClickOutcome;
  destinationUrl?: string | null;
  status: "pass" | "fail" | "skipped";
  detail: string;
}

export interface ScannedPage {
  url: string;
  title: string;
  stats: PageStats;
  buttonClicks?: ButtonClickResult[];
}

export interface AccessibilityIssue {
  type: string;
  element: string;
  message: string;
  href?: string;
}

export interface SeoReport {
  hasTitle: boolean;
  hasDescription: boolean;
  hasH1: boolean;
  h1Count: number;
  imageAltMissing: number;
  totalImages: number;
}

export type IssueCategory =
  | "ui-inspector"
  | "broken-links"
  | "console"
  | "accessibility"
  | "seo"
  | "forms"
  | "performance"
  | "api-tests"
  | "general";

export type IssueSeverity = "critical" | "high" | "medium" | "low";

export interface ScanIssue {
  id: string;
  category: IssueCategory;
  severity: IssueSeverity;
  tool: string;
  title: string;
  description: string;
  element?: string;
  linkHref?: string;
}

export interface IssueSummary {
  total: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
  passed: number;
}

export interface PageAnalysis {
  url: string;
  title: string;
  description: string;
  mode: ScanMode;
  scanScope?: ProjectScanScope;
  analyzedAt: string;
  elements: UIElementInfo[];
  colors: ColorSchemeEntry[];
  links: LinkCheckResult[];
  stats: PageStats;
  warnings: string[];
  pages: ScannedPage[];
  accessibility: AccessibilityIssue[];
  seo: SeoReport;
  consoleEntries: ConsoleLogEntry[];
  issues: ScanIssue[];
  issueSummary: IssueSummary;
  generatedTestCaseCount: number;
  executionSummary?: ExecutionSummary;
  /** Full-site scan — buttons pressed and where they led. */
  buttonClicks?: ButtonClickResult[];
  /** Chatbot probe — test message sent and relevance check. */
  chatbotProbe?: ChatbotProbeResult | null;
  /** APIs observed during Scan Now (XHR/fetch) with pass/fail. */
  apiTests?: DiscoveredApiResult[];
  apiTestSummary?: {
    total: number;
    passed: number;
    failed: number;
    passRate: number;
  };
}

export interface DiscoveredApiResult {
  id: string;
  name: string;
  method: string;
  url: string;
  /** What this API is typically used for */
  purpose?: string;
  passed: boolean;
  status: "pass" | "fail" | string;
  actualStatus: number | null;
  expectedStatus: number;
  /** Human-readable pass rule, e.g. "HTTP 200–399" */
  expectedRule?: string;
  responseTimeMs: number | null;
  error: string | null;
  /** Pass/fail explanation including what should pass */
  detail?: string | null;
  pageUrl?: string;
  resourceType?: string;
  contentType?: string;
  responsePreview?: string;
}

export const ISSUE_CATEGORY_LABELS: Record<IssueCategory, string> = {
  "ui-inspector": "UI Inspector",
  "broken-links": "Broken Links",
  console: "Console Logs",
  accessibility: "Accessibility",
  seo: "SEO",
  forms: "Forms",
  performance: "Performance",
  "api-tests": "API Tests",
  general: "General",
};

export interface ScanState {
  phase: ScanPhase;
  progress: number;
  message: string;
  result: PageAnalysis | null;
  error: string | null;
  liveScan?: boolean;
  liveSteps?: LiveScanStep[];
  activeJobId?: string | null;
  awaitingManualLogin?: boolean;
}

export const TEST_SUITE_LABELS: Record<TestSuite, string> = {
  smoke: "Smoke",
  sanity: "Sanity",
  regression: "Regression",
};

export const TEST_TYPE_LABELS: Record<TestType, string> = {
  positive: "Positive",
  negative: "Negative",
  "ui-ux": "UI/UX",
  functional: "Functional",
  general: "General",
};

export const TEST_STATUS_LABELS: Record<TestStatus, string> = {
  "not-run": "Not Run",
  pass: "Pass",
  fail: "Fail",
  blocked: "Blocked",
  skipped: "Skipped",
};

export const PRIORITY_LABELS: Record<TestPriority, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

/** Preserve natural execution flow — no smoke/sanity/regression grouping. */
export function sortTestCasesByFlow<T extends { createdAt?: string }>(cases: T[]): T[] {
  return [...cases].sort((a, b) => {
    if (!a.createdAt || !b.createdAt) return 0;
    return a.createdAt.localeCompare(b.createdAt);
  });
}
