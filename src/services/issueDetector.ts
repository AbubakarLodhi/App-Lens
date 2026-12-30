import type { IssueSummary, PageAnalysis, ScanIssue } from "../types";
import { explainBrokenLink, isBrokenLink } from "./linkChecker";
import { resolveHref } from "./urlUtils";

/**
 * WCAG 2.2 AA "Target Size (Minimum)": 24×24 CSS px, on every screen size. Scans capture the
 * desktop layout, so the 44×44 touch guideline (WCAG AAA / phone apps) would flag most desktop navs.
 */
const MIN_TAP_SIZE = 24;
const SLOW_LINK_MS = 3000;

const SEVERITY_ORDER: Record<ScanIssue["severity"], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const CATEGORY_ORDER: ScanIssue["category"][] = [
  "general",
  "broken-links",
  "console",
  "accessibility",
  "seo",
  "forms",
  "ui-inspector",
  "performance",
];

export function detectIssues(analysis: PageAnalysis): ScanIssue[] {
  const issues: ScanIssue[] = [];
  let id = 0;
  const add = (
    category: ScanIssue["category"],
    severity: ScanIssue["severity"],
    tool: string,
    title: string,
    description: string,
    element?: string,
    linkHref?: string,
  ) => {
    issues.push({
      id: `issue-${++id}`,
      category,
      severity,
      tool,
      title,
      description,
      element,
      linkHref,
    });
  };

  // ── General / page health ──────────────────────────────
  if (analysis.stats.totalComponents === 0) {
    add(
      "general",
      "critical",
      "/",
      "No UI components detected",
      "The page appears empty or content did not render. SPA pages may need same-origin scanning via /demo.",
    );
  }

  if (!analysis.title || analysis.title === "Untitled") {
    add("seo", "high", "/inspector", "Missing or empty page title", "The <title> tag is empty or missing.");
  }

  // ── Broken Links ───────────────────────────────────────
  const brokenLinks = analysis.links.filter(isBrokenLink);
  for (const link of brokenLinks) {
    const reason = explainBrokenLink(link) || link.error || `HTTP ${link.status}`;
    add(
      "broken-links",
      "high",
      "/links",
      `Broken link: ${link.text.slice(0, 50) || link.url}`,
      reason,
      link.url,
    );
  }

  const slowLinks = analysis.links.filter(
    (l) => l.responseTime != null && l.responseTime > SLOW_LINK_MS,
  );
  for (const link of slowLinks.slice(0, 5)) {
    add(
      "performance",
      "medium",
      "/links",
      `Slow link (${link.responseTime}ms): ${link.text.slice(0, 40)}`,
      `Link "${link.url}" took ${link.responseTime}ms to respond (threshold: ${SLOW_LINK_MS}ms).`,
      link.url,
    );
  }

  // ── SEO ────────────────────────────────────────────────
  if (!analysis.seo.hasDescription) {
    add(
      "seo",
      "medium",
      "/inspector",
      "Missing meta description",
      "No <meta name='description'> tag found. This hurts SEO and social sharing previews.",
    );
  }

  if (!analysis.seo.hasH1) {
    add(
      "seo",
      "high",
      "/inspector",
      "Missing H1 heading",
      "Page has no <h1> element. Every page should have exactly one H1 for SEO and accessibility.",
    );
  } else if (analysis.seo.h1Count > 1) {
    add(
      "seo",
      "medium",
      "/inspector",
      `Multiple H1 headings (${analysis.seo.h1Count})`,
      "Page has more than one H1. Use a single H1 per page for best SEO practice.",
    );
  }

  if (analysis.seo.imageAltMissing > 0) {
    add(
      "seo",
      "medium",
      "/inspector",
      `${analysis.seo.imageAltMissing} image(s) missing alt text`,
      `${analysis.seo.imageAltMissing} of ${analysis.seo.totalImages} images lack alt attributes.`,
    );
  }

  // ── Accessibility ──────────────────────────────────────
  for (const a11y of analysis.accessibility) {
    const title =
      a11y.type === "Empty Link"
        ? `Empty link: ${a11y.element}`
        : a11y.type;
    const rawHref =
      a11y.type === "Empty Link" ? a11y.href ?? a11y.element : undefined;
    const linkHref =
      rawHref && rawHref !== "(no href)" ? resolveHref(rawHref, analysis.url) ?? undefined : undefined;
    add(
      "accessibility",
      a11y.type.includes("Missing") ? "high" : "medium",
      "/inspector",
      title,
      a11y.message,
      a11y.element,
      linkHref,
    );
  }

  // ── UI Inspector — dimensions & components ─────────────
  // Links inside a line of text are exempt from the WCAG target-size rule.
  const seenTargets = new Set<string>();
  const smallTargets = analysis.elements.filter((el) => {
    if (!(el.tag === "button" || el.tag === "a") || el.width <= 0 || el.height <= 0) return false;
    if (el.width >= MIN_TAP_SIZE && el.height >= MIN_TAP_SIZE) return false;
    if (el.tag === "a" && el.display === "inline") return false;
    const name = (el.text && el.text !== "—" ? el.text : el.ariaLabel || el.selector).slice(0, 60);
    if (seenTargets.has(name)) return false;
    seenTargets.add(name);
    return true;
  });
  for (const el of smallTargets.slice(0, 8)) {
    const name = (el.text && el.text !== "—" ? el.text : el.ariaLabel || el.selector).slice(0, 60);
    add(
      "ui-inspector",
      "medium",
      "/inspector",
      `Small click target: "${name}"`,
      `This ${el.tag === "a" ? "link" : "button"} is ${el.width}×${el.height}px. WCAG 2.2 asks for at least ${MIN_TAP_SIZE}×${MIN_TAP_SIZE}px so it is easy to hit.`,
      el.selector,
    );
  }

  const zeroSize = analysis.elements.filter(
    (el) =>
      ["button", "a", "input", "img"].includes(el.tag) &&
      el.width === 0 &&
      el.height === 0 &&
      analysis.mode === "full",
  );
  for (const el of zeroSize.slice(0, 5)) {
    add(
      "ui-inspector",
      "high",
      "/inspector",
      `Hidden or zero-size element: ${el.selector}`,
      `<${el.tag}> "${el.text}" has 0×0 dimensions — may be invisible to users.`,
      el.selector,
    );
  }

  if (analysis.mode === "full" && analysis.colors.length > 15) {
    add(
      "ui-inspector",
      "low",
      "/inspector",
      `Large color palette (${analysis.colors.length} colors)`,
      "Page uses many distinct colors. Consider consolidating for design consistency.",
    );
  }

  // ── Forms ──────────────────────────────────────────────
  if (analysis.stats.forms > 0 && analysis.stats.inputs === 0) {
    add(
      "forms",
      "medium",
      "/inspector",
      "Form without input fields",
      `${analysis.stats.forms} form(s) found but no input fields detected.`,
    );
  }

  const unlabeledInputs = analysis.accessibility.filter((a) => a.type === "Missing Label");
  if (unlabeledInputs.length > 0) {
    add(
      "forms",
      "high",
      "/inspector",
      `${unlabeledInputs.length} form field(s) without labels`,
      "Form inputs must have associated <label> or aria-label for accessibility.",
    );
  }

  // ── Console ────────────────────────────────────────────
  const consoleErrors = analysis.consoleEntries.filter(
    (e) => e.level === "error" && e.kind !== "resource",
  );
  const consoleWarns = analysis.consoleEntries.filter(
    (e) => e.level === "warn" || (e.level === "error" && e.kind === "resource"),
  );

  for (const entry of consoleErrors.slice(0, 10)) {
    add(
      "console",
      "critical",
      "/console",
      `Console error: ${entry.message.slice(0, 60)}`,
      entry.message,
    );
  }

  // ── API tests (from Scan Now network capture) ──────────
  const failedApis = (analysis.apiTests ?? []).filter((a) => !a.passed);
  if (failedApis.length > 0) {
    add(
      "api-tests",
      "high",
      "/api-tests",
      `${failedApis.length} API request(s) failed during scan`,
      failedApis
        .slice(0, 5)
        .map((a) => `${a.method} ${a.url} → ${a.actualStatus ?? "error"}`)
        .join("; "),
    );
  }

  for (const entry of consoleWarns.slice(0, 5)) {
    add(
      "console",
      entry.kind === "resource" ? "low" : "medium",
      "/console",
      entry.kind === "resource"
        ? `Minor resource issue: ${entry.message.slice(0, 50)}`
        : `Console warning: ${entry.message.slice(0, 60)}`,
      entry.message,
    );
  }

  const chatbot = analysis.chatbotProbe;
  if (chatbot?.detected && chatbot.status === "fail") {
    // Name the actual failure: no reply and a typing problem are not "unrelated answers".
    const detail = chatbot.detail ?? "";
    const title = /did not respond/i.test(detail)
      ? "Chatbot did not reply"
      : /could not type/i.test(detail)
        ? "Could not type into the chatbot"
        : "Chatbot response not related to website";
    add(
      "general",
      "high",
      "/chatbot",
      title,
      `${chatbot.detail}${chatbot.botResponse ? ` Bot said: "${chatbot.botResponse.slice(0, 160)}"` : ""}`,
      chatbot.launcherSelector ?? undefined,
    );
  }

  for (const click of analysis.buttonClicks ?? []) {
    if (click.status === "fail") {
      add(
        "general",
        "medium",
        "/buttons",
        `Button "${click.label}" failed on ${click.pageUrl}`,
        click.detail,
        click.selector,
      );
    }
  }

  if (consoleErrors.length > 10) {
    add(
      "console",
      "critical",
      "/console",
      `${consoleErrors.length} total console errors`,
      "Multiple JavaScript errors detected during page load. Open Console Logs for details.",
    );
  }

  return issues.sort((a, b) => {
    const catDiff =
      CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category);
    if (catDiff !== 0) return catDiff;
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    const titleDiff = a.title.localeCompare(b.title);
    if (titleDiff !== 0) return titleDiff;
    return (a.element ?? "").localeCompare(b.element ?? "");
  });
}

export function summarizeIssues(issues: ScanIssue[]): IssueSummary {
  return {
    total: issues.length,
    critical: issues.filter((i) => i.severity === "critical").length,
    high: issues.filter((i) => i.severity === "high").length,
    medium: issues.filter((i) => i.severity === "medium").length,
    low: issues.filter((i) => i.severity === "low").length,
    passed: 0,
  };
}

export function countIssuesByCategory(
  issues: ScanIssue[],
): Record<ScanIssue["category"], number> {
  const counts = {
    "ui-inspector": 0,
    "broken-links": 0,
    console: 0,
    accessibility: 0,
    seo: 0,
    forms: 0,
    performance: 0,
    "api-tests": 0,
    general: 0,
  };
  for (const issue of issues) {
    counts[issue.category] += 1;
  }
  return counts;
}
