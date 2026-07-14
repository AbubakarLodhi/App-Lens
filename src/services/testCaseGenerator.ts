import type { PageAnalysis, TestCase, UIElementInfo } from "../types";
import {
  elementLabel,
  formatElementLocator,
  formatPlatformButtonSteps,
  formatPlatformChatbotSteps,
  formatPlatformFormSteps,
  formatPlatformImageSteps,
  formatPlatformLinkSteps,
  formatPlatformInputSteps,
  formatPlatformUiSteps,
  isUniqueAmongScanned,
  moduleNameFromUrl,
} from "./elementSelector";
import { explainBrokenLink, isBrokenLink } from "./linkChecker";
import { rgbToHex } from "./uiInspector";

type TestCaseDraft = Omit<TestCase, "id" | "createdAt" | "updatedAt">;

let caseCounter = 0;

function nextId(prefix: string): string {
  caseCounter += 1;
  return `${prefix}-${String(caseCounter).padStart(3, "0")}`;
}

function makeCase(
  projectId: string,
  scanUrl: string,
  draft: Omit<TestCaseDraft, "projectId" | "notes" | "lastRunAt" | "status"> & {
    status?: TestCase["status"];
    notes?: string;
  },
): TestCase {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    projectId,
    status: draft.status ?? "not-run",
    lastRunAt: null,
    scanUrl,
    notes: draft.notes ?? `Auto-generated from scan: ${scanUrl}`,
    createdAt: now,
    updatedAt: now,
    ...draft,
  };
}

function pageModule(url: string): string {
  return moduleNameFromUrl(url);
}

function realClasses(el: UIElementInfo): string | null {
  if (!el.classes || el.classes === "—") return null;
  return el.classes;
}

function findScannedElement(analysis: PageAnalysis, ref: string): UIElementInfo | undefined {
  return analysis.elements.find(
    (el) => el.selector === ref || el.id === ref || el.id === ref.replace(/^#/, ""),
  );
}

function elementsWithColor(analysis: PageAnalysis, color: string): UIElementInfo[] {
  const target = rgbToHex(color);
  return analysis.elements.filter((el) => {
    const bg = rgbToHex(el.backgroundColor);
    const fg = rgbToHex(el.color);
    return bg === target || fg === target;
  });
}

/** Only elements with a unique, verified selector on the scanned page. */
function uniqueScannedElements(
  elements: UIElementInfo[],
  allElements: UIElementInfo[],
): UIElementInfo[] {
  const seen = new Set<string>();
  return elements.filter((el) => {
    if (!el.selector || !isUniqueAmongScanned(el.selector, allElements)) return false;
    if (seen.has(el.selector)) return false;
    seen.add(el.selector);
    return true;
  });
}

export function generateTestCasesFromAnalysis(
  analysis: PageAnalysis,
  projectId: string,
): TestCase[] {
  caseCounter = 0;
  const cases: TestCase[] = [];
  const scanUrl = analysis.url;
  const fullSite = analysis.scanScope === "full-site";
  const buttonLimit = fullSite ? 30 : 10;
  const inputLimit = fullSite ? 20 : 8;
  const imageLimit = fullSite ? 12 : 5;
  const allElements = analysis.elements;
  const mainModule = pageModule(scanUrl);

  // ── SMOKE ──────────────────────────────────────────────
  cases.push(
    makeCase(projectId, scanUrl, {
      testId: nextId("SM"),
      suite: "smoke",
      type: "positive",
      module: "Page Load",
      component: "Document",
      title: `Page loads successfully — ${analysis.title}`,
      description: "Verify the target page loads without errors",
      preconditions: "Browser open, network available",
      steps: `1. Open the application\n2. Go to the ${pageModule(scanUrl)} module\n3. Wait for the page to finish loading`,
      expectedResult: "Page loads with HTTP 200, title displayed, no crash",
      priority: "critical",
    }),
    makeCase(projectId, scanUrl, {
      testId: nextId("SM"),
      suite: "smoke",
      type: "functional",
      module: "Page Meta",
      component: "Title Tag",
      title: "Page title is present and meaningful",
      description: `Expected title: "${analysis.title}"`,
      preconditions: "Page loaded",
      steps: `1. Go to the ${pageModule(scanUrl)} module\n2. Check the browser tab title\n3. Confirm the page title matches the application`,
      expectedResult: `Title should be "${analysis.title}"`,
      priority: "high",
    }),
  );


  cases.push(
    makeCase(projectId, scanUrl, {
      testId: nextId("SM"),
      suite: "smoke",
      type: "functional",
      module: "Console",
      component: "JavaScript Errors",
      title: "No console errors on page load",
      description: "Verify the page does not emit JavaScript errors during load",
      preconditions: "Page loaded",
      steps: `1. Go to the ${pageModule(scanUrl)} module\n2. Open browser developer tools\n3. Monitor the console while the page loads`,
      expectedResult: "No error-level console messages",
      priority: "high",
    }),
  );

  if (analysis.stats.headings > 0) {
    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("SM"),
        suite: "smoke",
        type: "ui-ux",
        module: "Content",
        component: "Headings",
        title: "Page has heading structure",
        description: `${analysis.stats.headings} heading(s) found on page`,
        preconditions: "Page loaded",
        steps: `1. Go to the ${pageModule(scanUrl)} module\n2. Review the page headings\n3. Confirm headings are visible and readable`,
        expectedResult: "At least one heading is visible and readable",
        priority: "medium",
      }),
    );
  }

  // ── SANITY ─────────────────────────────────────────────
  const brokenLinks = analysis.links.filter(isBrokenLink);

  cases.push(
    makeCase(projectId, scanUrl, {
      testId: nextId("SN"),
      suite: "sanity",
      type: "functional",
      module: "Navigation",
      component: "All Links",
      title: `All ${analysis.links.length} links are reachable`,
      description: "Verify every link on the page responds without HTTP errors",
      preconditions: "Page loaded",
      steps: `1. Go to the ${pageModule(scanUrl)} module\n2. Review all navigation links on the page\n3. Confirm each link opens without error`,
      expectedResult: "All links return 2xx/3xx status",
      priority: "high",
    }),
  );

  for (const link of brokenLinks.slice(0, 5)) {
    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("SN"),
        suite: "sanity",
        type: "negative",
        module: "Navigation",
        component: link.text.slice(0, 40) || "Link",
        title: `Broken link detected: ${link.text.slice(0, 50)}`,
        description: explainBrokenLink(link) || `Link ${link.url} returned status ${link.status}`,
        preconditions: "Page loaded",
        steps: `1. Go to the ${pageModule(scanUrl)} module\n2. Click the "${link.text || "link"}" link\n3. Verify the destination page loads correctly`,
        expectedResult: "Link should return 200 OK",
        priority: "high",
        notes: `Auto-generated from scan: ${scanUrl} — broken link: ${link.url}`,
      }),
    );
  }

  if (analysis.chatbotProbe?.detected) {
    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("SN"),
        suite: "sanity",
        type: "functional",
        module: "Chatbot",
        component: "Support Widget",
        title: "Chatbot responds with a relevant answer",
        description: analysis.chatbotProbe.detail,
        preconditions: `User is on the ${mainModule} module`,
        steps: formatPlatformChatbotSteps(mainModule),
        expectedResult: "Chatbot replies within 15 seconds with a response related to the website",
        priority: "high",
      }),
    );
  }

  const navAnchors = uniqueScannedElements(
    allElements.filter(
      (e) =>
        e.tag === "a" &&
        e.text &&
        e.text !== "—" &&
        e.interactable !== false &&
        e.text.trim().length > 1,
    ),
    allElements,
  );
  for (const anchor of navAnchors.slice(0, fullSite ? 12 : 6)) {
    const label = elementLabel(anchor);
    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("SN"),
        suite: "sanity",
        type: "functional",
        module: mainModule,
        component: label.slice(0, 40),
        title: `Verify "${label}" navigation reaches destination`,
        description: `Navigation link on page.\n   ${formatElementLocator(anchor)}`,
        preconditions: `User is on the ${mainModule} module`,
        steps: formatPlatformLinkSteps(mainModule, label),
        expectedResult: "Clicking the link navigates to the correct page or section",
        priority: "medium",
        elementSelector: anchor.selector,
        elementClasses: realClasses(anchor),
      }),
    );
  }

  if (analysis.stats.forms > 0) {
    const formModule = pageModule(scanUrl);
    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("SN"),
        suite: "sanity",
        type: "functional",
        module: "Forms",
        component: "Form Submit",
        title: `Form submission with valid data (${analysis.stats.forms} form(s))`,
        description: "End-to-end form submission with valid input",
        preconditions: `User is on the ${formModule} module`,
        steps: formatPlatformFormSteps(formModule, "submit"),
        expectedResult: "Form submits successfully with valid data",
        priority: "critical",
      }),
      makeCase(projectId, scanUrl, {
        testId: nextId("SN"),
        suite: "sanity",
        type: "functional",
        module: "Forms",
        component: "Form Validation",
        title: "Form validation blocks empty required fields",
        description: "Negative test — required fields must not submit empty",
        preconditions: `User is on the ${formModule} module`,
        steps: formatPlatformFormSteps(formModule, "validate"),
        expectedResult: "Validation errors displayed, form not submitted",
        priority: "high",
      }),
    );
  }

  if (analysis.accessibility.length > 0) {
    for (const issue of analysis.accessibility.slice(0, 8)) {
      const scanned = findScannedElement(analysis, issue.element);
      const locator = scanned
        ? formatElementLocator(scanned)
        : issue.type === "Empty Link"
          ? `href: ${issue.element}`
          : `Selector: ${issue.element}`;

      cases.push(
        makeCase(projectId, scanUrl, {
          testId: nextId("SN"),
          suite: "sanity",
          type: "ui-ux",
          module: "Accessibility",
          component: scanned ? elementLabel(scanned) : issue.element,
          title:
            issue.type === "Empty Link"
              ? `A11y: Empty link — ${issue.element}`
              : `A11y: ${issue.type}`,
          description: scanned
            ? `${issue.message}\nScanned element:\n   ${locator}`
            : issue.message,
          preconditions: "Page loaded",
          steps:
            issue.type === "Empty Link"
              ? `1. Go to the ${pageModule(scanUrl)} module\n2. Find the link "${issue.element ?? "without label"}"\n3. Verify it has visible text or an accessible name`
              : `1. Go to the ${pageModule(scanUrl)} module\n2. Find the "${issue.element ?? "element"}" control\n3. Verify it meets the accessibility requirement`,
          expectedResult: issue.message.replace("Missing", "Has").replace("without", "with"),
          priority: "medium",
          elementSelector: scanned?.selector ?? (issue.type === "Empty Link" ? null : issue.element),
          elementClasses: scanned ? realClasses(scanned) : null,
          notes: `${AUTO_SCAN_PREFIX}${scanUrl} | a11y-key:${issue.type}|${issue.element}`,
        }),
      );
    }
  }

  // ── REGRESSION — per component (verified selectors only) ─
  const buttons = uniqueScannedElements(
    allElements.filter((e) => e.tag === "button" || e.display === "button"),
    allElements,
  );
  for (const btn of buttons.slice(0, buttonLimit)) {
    const label = elementLabel(btn);
    const classes = realClasses(btn);
    const scanResult = analysis.buttonClicks?.find((c) => c.selector === btn.selector);
    const expectedAction = scanResult
      ? scanResult.outcome === "navigate"
        ? `navigates to ${scanResult.destinationUrl ?? "a new page"}`
        : scanResult.outcome === "modal"
          ? "opens a modal or detail panel"
          : "updates the UI as expected"
      : "the expected screen or action appears";

    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("RG"),
        suite: "regression",
        type: "functional",
        module: mainModule,
        component: label.slice(0, 40),
        title: `Verify "${label}" triggers the expected action`,
        description: `Functional button test.\n   ${formatElementLocator(btn)}\n   Expected: ${expectedAction}`,
        preconditions: `User is on the ${mainModule} module`,
        steps: formatPlatformButtonSteps(mainModule, label, {
          hidden: btn.interactable === false,
        }),
        expectedResult: `Button click results in ${expectedAction}`,
        priority: "medium",
        elementSelector: btn.selector,
        elementClasses: classes,
      }),
      makeCase(projectId, scanUrl, {
        testId: nextId("RG"),
        suite: "regression",
        type: "ui-ux",
        module: mainModule,
        component: label.slice(0, 40),
        title: `Button "${label}" dimensions and style`,
        description: `Scanned styles — size: ${btn.width}×${btn.height}px, bg: ${btn.backgroundColor}\n   ${formatElementLocator(btn)}`,
        preconditions: `User is on the ${mainModule} module`,
        steps: formatPlatformUiSteps(mainModule, label),
        expectedResult: `Control is visible with correct size (${btn.width}×${btn.height}px) and styling`,
        priority: "low",
        elementSelector: btn.selector,
        elementClasses: classes,
      }),
    );
  }

  const inputs = uniqueScannedElements(
    allElements.filter((e) => ["input", "select", "textarea"].includes(e.tag)),
    allElements,
  );
  for (const input of inputs.slice(0, inputLimit)) {
    const label = elementLabel(input);
    const classes = realClasses(input);
    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("RG"),
        suite: "regression",
        type: "functional",
        module: mainModule,
        component: label.slice(0, 40),
        title: `Verify "${label}" accepts valid input`,
        description: `Scanned ${input.tag} field.\n   ${formatElementLocator(input)}`,
        preconditions: `User is on the ${mainModule} module`,
        steps: formatPlatformInputSteps(mainModule, label, "positive"),
        expectedResult: "Field accepts input without error",
        priority: "medium",
        elementSelector: input.selector,
        elementClasses: classes,
      }),
      makeCase(projectId, scanUrl, {
        testId: nextId("RG"),
        suite: "regression",
        type: "functional",
        module: mainModule,
        component: label.slice(0, 40),
        title: `Verify "${label}" rejects invalid input`,
        description: `Negative boundary test for scanned field.\n   ${formatElementLocator(input)}`,
        preconditions: `User is on the ${mainModule} module`,
        steps: formatPlatformInputSteps(mainModule, label, "negative"),
        expectedResult: "Validation error shown for invalid input",
        priority: "medium",
        elementSelector: input.selector,
        elementClasses: classes,
      }),
    );
  }

  const images = uniqueScannedElements(
    allElements.filter((e) => e.tag === "img"),
    allElements,
  );
  for (const img of images.slice(0, imageLimit)) {
    const classes = realClasses(img);
    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("RG"),
        suite: "regression",
        type: "functional",
        module: mainModule,
        component: elementLabel(img).slice(0, 40),
        title: `Verify "${elementLabel(img)}" image loads successfully`,
        description: `Functional image load test.\n   ${formatElementLocator(img)}`,
        preconditions: `User is on the ${mainModule} module`,
        steps: formatPlatformImageSteps(mainModule, elementLabel(img)),
        expectedResult: "Image loads completely with no broken-image icon",
        priority: "low",
        elementSelector: img.selector,
        elementClasses: classes,
      }),
    );
  }

  for (const color of analysis.colors.slice(0, 5)) {
    const matched = elementsWithColor(analysis, color.color).slice(0, 3);
    if (matched.length === 0) continue;

    const refs = matched
      .map((el) => `${el.tag} | classes: "${realClasses(el) ?? "none"}" | ${el.selector}`)
      .join("\n   ");

    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("RG"),
        suite: "regression",
        type: "ui-ux",
        module: "Design System",
        component: rgbToHex(color.color),
        title: `Color ${rgbToHex(color.color)} on scanned elements`,
        description: `Color appears ${color.count} time(s) on page. Verified on:\n   ${refs}`,
        preconditions: "Page loaded",
        steps: `1. Go to the Design System module\n2. Review UI elements using color ${rgbToHex(color.color)}\n3. Compare the color with brand and design guidelines`,
        expectedResult: `Color ${rgbToHex(color.color)} matches brand guidelines on listed elements`,
        priority: "low",
      }),
    );
  }

  // ── Per crawled page ───────────────────────────────────
  for (const page of analysis.pages.filter((p) => p.url !== scanUrl).slice(0, 8)) {
    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("RG"),
        suite: "regression",
        type: "functional",
        module: pageModule(page.url),
        component: "Page",
        title: `Sub-page loads: ${page.title}`,
        description: `Crawled page at ${page.url}`,
        preconditions: "Site accessible",
        steps: `1. From the main navigation, open the ${pageModule(page.url)} module\n2. Confirm the page title is "${page.title}"\n3. Confirm main content is visible`,
        expectedResult: `Page "${page.title}" loads with ${page.stats.totalComponents} components`,
        priority: "medium",
      }),
    );
  }

  // ── SEO checks ─────────────────────────────────────────
  if (!analysis.seo.hasDescription) {
    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("RG"),
        suite: "regression",
        type: "general",
        module: "SEO",
        component: "Meta Description",
        title: "Meta description tag is missing",
        description: "SEO regression — no meta description found",
        preconditions: "Page loaded",
        steps: `1. Go to the ${pageModule(scanUrl)} module\n2. View page metadata or source\n3. Confirm a meta description is present`,
        expectedResult: "Meta description tag should be present",
        priority: "low",
        notes: `Auto-generated from scan: ${scanUrl} — missing meta description`,
      }),
    );
  }

  if (!analysis.seo.hasH1) {
    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("RG"),
        suite: "regression",
        type: "ui-ux",
        module: "SEO",
        component: "H1 Heading",
        title: "Page is missing H1 heading",
        description: "SEO/accessibility — no h1 found",
        preconditions: "Page loaded",
        steps: `1. Go to the ${pageModule(scanUrl)} module\n2. Review the main page heading\n3. Confirm exactly one H1 heading is present`,
        expectedResult: "Exactly one h1 heading should be present",
        priority: "medium",
        notes: `Auto-generated from scan: ${scanUrl} — no h1 found`,
      }),
    );
  }

  return cases;
}

export const AUTO_SCAN_PREFIX = "Auto-generated from scan: ";

export function isAutoGeneratedTestCase(tc: TestCase): boolean {
  return tc.notes.startsWith(AUTO_SCAN_PREFIX);
}

export function getTestCaseScanUrl(tc: TestCase): string | null {
  if (tc.scanUrl) return tc.scanUrl;
  if (!isAutoGeneratedTestCase(tc)) return null;

  const rest = tc.notes.slice(AUTO_SCAN_PREFIX.length).trim();
  const cutAt = [
    rest.indexOf(" | Auto-executed:"),
    rest.indexOf(" — "),
  ]
    .filter((index) => index >= 0)
    .sort((a, b) => a - b)[0];

  const raw = cutAt === undefined ? rest : rest.slice(0, cutAt).trim();
  if (!raw) return null;

  try {
    return new URL(raw).href;
  } catch {
    return raw;
  }
}

/** Remove every auto-generated case in a project (before replacing with a new scan). */
export function removeAllAutoGeneratedCases(testCases: TestCase[], projectId: string): TestCase[] {
  return testCases.filter(
    (tc) => tc.projectId !== projectId || !isAutoGeneratedTestCase(tc),
  );
}

function normalizeCompareUrl(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url.trim();
  }
}

/** Auto-generated cases for the current target URL, plus any manual cases in the project. */
export function filterTestCasesForTargetUrl(
  testCases: TestCase[],
  projectId: string,
  targetUrl: string,
  options?: { autoOnly?: boolean },
): TestCase[] {
  if (!projectId) return [];

  const normalizedTarget = targetUrl ? normalizeCompareUrl(targetUrl) : "";

  return testCases.filter((tc) => {
    if (tc.projectId !== projectId) return false;
    if (!isAutoGeneratedTestCase(tc)) return !options?.autoOnly;
    if (!normalizedTarget) return false;

    const caseUrl = getTestCaseScanUrl(tc);
    return caseUrl ? normalizeCompareUrl(caseUrl) === normalizedTarget : false;
  });
}
