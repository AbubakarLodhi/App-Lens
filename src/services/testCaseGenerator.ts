import type { LinkCheckResult, PageAnalysis, TestCase, UIElementInfo } from "../types";
import {
  elementLabel,
  formatPlatformButtonSteps,
  formatPlatformChatbotSteps,
  formatPlatformFormSteps,
  formatPlatformImageSteps,
  formatPlatformLinkSteps,
  formatPlatformInputSteps,
  formatPlatformUiSteps,
  isUniqueAmongScanned,
  moduleNameFromUrl,
  sortElementsByVerticalFlow,
} from "./elementSelector";
import { isBrokenLink } from "./linkChecker";
import { rgbToHex } from "./uiInspector";

type TestCaseDraft = Omit<TestCase, "id" | "createdAt" | "updatedAt">;

let caseCounter = 0;

/** Turn a test title into a plain-language description of what it verifies. */
export function explainTestTitle(title: string): string {
  const t = title.trim().replace(/\s+/g, " ");

  const verifyAction = t.match(/^Verify "(.+)" triggers the expected action$/i);
  if (verifyAction) {
    return `Ensures the "${verifyAction[1]}" button performs the correct action when clicked.`;
  }

  const verifyNav = t.match(/^Verify "(.+)" navigation reaches destination$/i);
  if (verifyNav) {
    return `Ensures the "${verifyNav[1]}" link navigates to the correct page or section.`;
  }

  const verifyInputValid = t.match(/^Verify "(.+)" accepts valid input$/i);
  if (verifyInputValid) {
    return `Ensures the "${verifyInputValid[1]}" field accepts valid user input without errors.`;
  }

  const verifyInputInvalid = t.match(/^Verify "(.+)" rejects invalid input$/i);
  if (verifyInputInvalid) {
    return `Ensures the "${verifyInputInvalid[1]}" field rejects invalid data and shows validation feedback.`;
  }

  const verifyImage = t.match(/^Verify "(.+)" image loads successfully$/i);
  if (verifyImage) {
    return `Ensures the "${verifyImage[1]}" image renders completely without a broken-image icon.`;
  }

  const buttonStyle = t.match(/^Button "(.+)" dimensions and style$/i);
  if (buttonStyle) {
    return `Ensures the "${buttonStyle[1]}" button is visible with the expected size, colors, and styling.`;
  }

  const subPage = t.match(/^Sub-page loads:\s*(.+)$/i);
  if (subPage) {
    return `Ensures the "${subPage[1]}" sub-page loads successfully and displays its main content.`;
  }

  if (/^Page loads successfully/i.test(t)) {
    return "Ensures the scanned page opens successfully, renders content, and does not crash.";
  }

  if (/^Page title is present and meaningful/i.test(t)) {
    return "Ensures the page has a non-empty, meaningful title shown in the browser tab.";
  }

  if (/^No console errors on page load/i.test(t)) {
    return "Ensures the page loads without JavaScript errors in the browser console.";
  }

  if (/^Page has heading structure/i.test(t)) {
    return "Ensures the page includes visible headings that organize and structure the content.";
  }

  if (/^All \d+ links are reachable/i.test(t)) {
    return "Ensures every link on the page responds successfully without broken or unreachable URLs.";
  }

  if (/^Broken link detected:/i.test(t)) {
    return "Confirms the identified link fails to load correctly and should be fixed before release.";
  }

  if (/^Chatbot responds with a relevant answer/i.test(t)) {
    return "Ensures the chatbot widget opens and returns a response related to the website content.";
  }

  if (/^Form submission with valid data/i.test(t)) {
    return "Ensures the form submits successfully when all required fields contain valid data.";
  }

  if (/^Form validation blocks empty required fields/i.test(t)) {
    return "Ensures empty required fields are blocked from submission and validation messages appear.";
  }

  if (/^A11y:/i.test(t)) {
    const issue = t.replace(/^A11y:\s*/i, "");
    return `Ensures the page resolves the accessibility issue: ${issue}.`;
  }

  if (/^Color .+ on scanned elements/i.test(t)) {
    return "Ensures UI elements using this color match the design system and brand guidelines.";
  }

  if (/^Meta description tag is missing/i.test(t)) {
    return "Ensures the page includes a meta description tag for SEO and search result previews.";
  }

  if (/^Page is missing H1 heading/i.test(t)) {
    return "Ensures the page includes an H1 heading for accessibility and SEO structure.";
  }

  if (/^Verify /i.test(t)) {
    const rest = t.replace(/^Verify /i, "").replace(/\.$/, "");
    return `Ensures ${rest.charAt(0).toLowerCase()}${rest.slice(1)}.`;
  }

  const lower = t.charAt(0).toLowerCase() + t.slice(1).replace(/\.$/, "");
  if (/^(user|invalid|nav |export |form )/i.test(t)) {
    return `Ensures ${lower}.`;
  }

  return `This test validates that ${lower}.`;
}

function nextId(prefix: string): string {
  caseCounter += 1;
  return `${prefix}-${String(caseCounter).padStart(3, "0")}`;
}

function makeCase(
  projectId: string,
  scanUrl: string,
  draft: Omit<TestCaseDraft, "projectId" | "notes" | "lastRunAt" | "status" | "description"> & {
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
    description: explainTestTitle(draft.title),
  };
}

function pageModule(url: string): string {
  return moduleNameFromUrl(url);
}

function realClasses(el: UIElementInfo): string | null {
  if (!el.classes || el.classes === "—") return null;
  return el.classes;
}

function elementsWithColor(analysis: PageAnalysis, color: string): UIElementInfo[] {
  const target = rgbToHex(color);
  return analysis.elements.filter((el) => {
    const bg = rgbToHex(el.backgroundColor);
    const fg = rgbToHex(el.color);
    return bg === target || fg === target;
  });
}

function isNavAnchor(el: UIElementInfo): boolean {
  return (
    el.tag === "a" &&
    !!el.text &&
    el.text !== "—" &&
    el.interactable !== false &&
    el.text.trim().length > 1
  );
}

function isButtonElement(el: UIElementInfo): boolean {
  return el.tag === "button" || el.display === "button";
}

function isInputElement(el: UIElementInfo): boolean {
  return ["input", "select", "textarea"].includes(el.tag);
}

function isImageElement(el: UIElementInfo): boolean {
  return el.tag === "img";
}

function findBrokenLinkForElement(
  el: UIElementInfo,
  brokenLinks: LinkCheckResult[],
): LinkCheckResult | undefined {
  if (el.tag !== "a") return undefined;
  const text = (el.text || "").trim().toLowerCase();
  return brokenLinks.find((link) => {
    const linkText = (link.text || "").trim().toLowerCase();
    return Boolean(text && linkText && text === linkText);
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
  const linkNavLimit = fullSite ? 12 : 6;
  const allElements = analysis.elements;
  const mainModule = pageModule(scanUrl);
  const brokenLinks = analysis.links.filter(isBrokenLink);
  const flowElements = sortElementsByVerticalFlow(allElements);
  const processedSelectors = new Set<string>();
  const handledBrokenLinks = new Set<string>();
  let buttonCount = 0;
  let inputCount = 0;
  let imageCount = 0;
  let linkNavCount = 0;
  let formsAdded = false;

  // ── Top of page (first viewport band — before scrolling) ──
  cases.push(
    makeCase(projectId, scanUrl, {
      testId: nextId("SM"),
      suite: "smoke",
      type: "positive",
      module: "Page Load",
      component: "Document",
      title: `Page loads successfully — ${analysis.title}`,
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
      preconditions: "Page loaded",
      steps: `1. Go to the ${pageModule(scanUrl)} module\n2. Check the browser tab title\n3. Confirm the page title matches the application`,
      expectedResult: `Title should be "${analysis.title}"`,
      priority: "high",
    }),
    makeCase(projectId, scanUrl, {
      testId: nextId("SM"),
      suite: "smoke",
      type: "functional",
      module: "Console",
      component: "JavaScript Errors",
      title: "No console errors on page load",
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
        preconditions: "Page loaded",
        steps: `1. Go to the ${pageModule(scanUrl)} module\n2. Review the page headings\n3. Confirm headings are visible and readable`,
        expectedResult: "At least one heading is visible and readable",
        priority: "medium",
      }),
    );
  }

  if (!analysis.seo.hasDescription) {
    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("RG"),
        suite: "regression",
        type: "general",
        module: "SEO",
        component: "Meta Description",
        title: "Meta description tag is missing",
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
        preconditions: "Page loaded",
        steps: `1. Go to the ${pageModule(scanUrl)} module\n2. Review the main page heading\n3. Confirm exactly one H1 heading is present`,
        expectedResult: "Exactly one h1 heading should be present",
        priority: "medium",
        notes: `Auto-generated from scan: ${scanUrl} — no h1 found`,
      }),
    );
  }

  cases.push(
    makeCase(projectId, scanUrl, {
      testId: nextId("SN"),
      suite: "sanity",
      type: "functional",
      module: "Navigation",
      component: "All Links",
      title: `All ${analysis.links.length} links are reachable`,
      preconditions: "Page loaded",
      steps: `1. Go to the ${pageModule(scanUrl)} module\n2. Review all navigation links on the page\n3. Confirm each link opens without error`,
      expectedResult: "All links return 2xx/3xx status",
      priority: "high",
    }),
  );

  // ── Vertical flow: top band → scroll down → next band (by Y position) ──
  for (const el of flowElements) {
    if (!el.selector || processedSelectors.has(el.selector)) continue;
    if (!isUniqueAmongScanned(el.selector, allElements)) continue;

    const broken = findBrokenLinkForElement(el, brokenLinks);
    if (broken && !handledBrokenLinks.has(broken.url)) {
      handledBrokenLinks.add(broken.url);
      cases.push(
        makeCase(projectId, scanUrl, {
          testId: nextId("SN"),
          suite: "sanity",
          type: "negative",
          module: "Navigation",
          component: (broken.text || "Link").slice(0, 40),
          title: `Broken link detected: ${(broken.text || "Link").slice(0, 50)}`,
          preconditions: "Page loaded",
          steps: `1. Go to the ${pageModule(scanUrl)} module\n2. Click the "${broken.text || "link"}" link\n3. Verify the destination page loads correctly`,
          expectedResult: "Link should return 200 OK",
          priority: "high",
          elementSelector: el.selector,
          elementClasses: realClasses(el),
          notes: `Auto-generated from scan: ${scanUrl} — broken link: ${broken.url}`,
        }),
      );
    } else if (isNavAnchor(el) && linkNavCount < linkNavLimit && !broken) {
      const label = elementLabel(el);
      linkNavCount += 1;
      cases.push(
        makeCase(projectId, scanUrl, {
          testId: nextId("SN"),
          suite: "sanity",
          type: "functional",
          module: mainModule,
          component: label.slice(0, 40),
          title: `Verify "${label}" navigation reaches destination`,
          preconditions: `User is on the ${mainModule} module`,
          steps: formatPlatformLinkSteps(mainModule, label),
          expectedResult: "Clicking the link navigates to the correct page or section",
          priority: "medium",
          elementSelector: el.selector,
          elementClasses: realClasses(el),
        }),
      );
    }

    if (!formsAdded && isInputElement(el) && analysis.stats.forms > 0) {
      formsAdded = true;
      const formModule = pageModule(scanUrl);
      cases.push(
        makeCase(projectId, scanUrl, {
          testId: nextId("SN"),
          suite: "sanity",
          type: "functional",
          module: "Forms",
          component: "Form Submit",
          title: `Form submission with valid data (${analysis.stats.forms} form(s))`,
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
          preconditions: `User is on the ${formModule} module`,
          steps: formatPlatformFormSteps(formModule, "validate"),
          expectedResult: "Validation errors displayed, form not submitted",
          priority: "high",
        }),
      );
    }

    if (isButtonElement(el) && buttonCount < buttonLimit) {
      const label = elementLabel(el);
      const classes = realClasses(el);
      const scanResult = analysis.buttonClicks?.find((c) => c.selector === el.selector);
      const expectedAction = scanResult
        ? scanResult.outcome === "navigate"
          ? `navigates to ${scanResult.destinationUrl ?? "a new page"}`
          : scanResult.outcome === "modal"
            ? "opens a modal or detail panel"
            : "updates the UI as expected"
        : "the expected screen or action appears";

      buttonCount += 1;
      cases.push(
        makeCase(projectId, scanUrl, {
          testId: nextId("RG"),
          suite: "regression",
          type: "functional",
          module: mainModule,
          component: label.slice(0, 40),
          title: `Verify "${label}" triggers the expected action`,
          preconditions: `User is on the ${mainModule} module`,
          steps: formatPlatformButtonSteps(mainModule, label, {
            hidden: el.interactable === false,
          }),
          expectedResult: `Button click results in ${expectedAction}`,
          priority: "medium",
          elementSelector: el.selector,
          elementClasses: classes,
        }),
        makeCase(projectId, scanUrl, {
          testId: nextId("RG"),
          suite: "regression",
          type: "ui-ux",
          module: mainModule,
          component: label.slice(0, 40),
          title: `Button "${label}" dimensions and style`,
          preconditions: `User is on the ${mainModule} module`,
          steps: formatPlatformUiSteps(mainModule, label),
          expectedResult: `Control is visible with correct size (${el.width}×${el.height}px) and styling`,
          priority: "low",
          elementSelector: el.selector,
          elementClasses: classes,
        }),
      );
    }

    if (isInputElement(el) && inputCount < inputLimit) {
      const label = elementLabel(el);
      const classes = realClasses(el);
      inputCount += 1;
      cases.push(
        makeCase(projectId, scanUrl, {
          testId: nextId("RG"),
          suite: "regression",
          type: "functional",
          module: mainModule,
          component: label.slice(0, 40),
          title: `Verify "${label}" accepts valid input`,
          preconditions: `User is on the ${mainModule} module`,
          steps: formatPlatformInputSteps(mainModule, label, "positive"),
          expectedResult: "Field accepts input without error",
          priority: "medium",
          elementSelector: el.selector,
          elementClasses: classes,
        }),
        makeCase(projectId, scanUrl, {
          testId: nextId("RG"),
          suite: "regression",
          type: "functional",
          module: mainModule,
          component: label.slice(0, 40),
          title: `Verify "${label}" rejects invalid input`,
          preconditions: `User is on the ${mainModule} module`,
          steps: formatPlatformInputSteps(mainModule, label, "negative"),
          expectedResult: "Validation error shown for invalid input",
          priority: "medium",
          elementSelector: el.selector,
          elementClasses: classes,
        }),
      );
    }

    if (isImageElement(el) && imageCount < imageLimit) {
      const label = elementLabel(el);
      const classes = realClasses(el);
      imageCount += 1;
      cases.push(
        makeCase(projectId, scanUrl, {
          testId: nextId("RG"),
          suite: "regression",
          type: "functional",
          module: mainModule,
          component: label.slice(0, 40),
          title: `Verify "${label}" image loads successfully`,
          preconditions: `User is on the ${mainModule} module`,
          steps: formatPlatformImageSteps(mainModule, label),
          expectedResult: "Image loads completely with no broken-image icon",
          priority: "low",
          elementSelector: el.selector,
          elementClasses: classes,
        }),
      );
    }

    processedSelectors.add(el.selector);
  }

  // Remaining broken links not tied to a scanned anchor (still top-to-bottom link order)
  for (const link of brokenLinks.slice(0, 5)) {
    if (handledBrokenLinks.has(link.url)) continue;
    handledBrokenLinks.add(link.url);
    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("SN"),
        suite: "sanity",
        type: "negative",
        module: "Navigation",
        component: (link.text || "Link").slice(0, 40),
        title: `Broken link detected: ${(link.text || "Link").slice(0, 50)}`,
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
        preconditions: `User is on the ${mainModule} module`,
        steps: formatPlatformChatbotSteps(mainModule),
        expectedResult: "Chatbot replies within 15 seconds with a response related to the website",
        priority: "high",
      }),
    );
  }

  const colorsInFlow = analysis.colors
    .slice(0, 5)
    .map((color) => ({
      color,
      topY: sortElementsByVerticalFlow(elementsWithColor(analysis, color.color))[0]?.y ?? Infinity,
    }))
    .filter((entry) => entry.topY !== Infinity)
    .sort((a, b) => a.topY - b.topY);

  for (const { color } of colorsInFlow) {
    const hex = rgbToHex(color.color);
    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("RG"),
        suite: "regression",
        type: "ui-ux",
        module: "Design System",
        component: hex,
        title: `Color ${hex} on scanned elements`,
        preconditions: "Page loaded",
        steps: `1. Go to the Design System module\n2. Review UI elements using color ${hex}\n3. Compare the color with brand and design guidelines`,
        expectedResult: `Color ${hex} matches brand guidelines on listed elements`,
        priority: "low",
      }),
    );
  }

  for (const page of analysis.pages.filter((p) => p.url !== scanUrl).slice(0, 8)) {
    cases.push(
      makeCase(projectId, scanUrl, {
        testId: nextId("RG"),
        suite: "regression",
        type: "functional",
        module: pageModule(page.url),
        component: "Page",
        title: `Sub-page loads: ${page.title}`,
        preconditions: "Site accessible",
        steps: `1. From the main navigation, open the ${pageModule(page.url)} module\n2. Confirm the page title is "${page.title}"\n3. Confirm main content is visible`,
        expectedResult: `Page "${page.title}" loads with ${page.stats.totalComponents} components`,
        priority: "medium",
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
