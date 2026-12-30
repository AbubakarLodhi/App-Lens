import type { UIElementInfo } from "../types";

function escapeCssIdent(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, "\\$1");
}

function escapeAttr(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** Build a CSS selector from real DOM attributes (no truncated or invented classes). */
export function buildElementSelector(el: Element): string {
  const tag = el.tagName.toLowerCase();

  const id = el.id?.trim();
  if (id) return `#${escapeCssIdent(id)}`;

  const testId = el.getAttribute("data-testid")?.trim();
  if (testId) return `[data-testid="${escapeAttr(testId)}"]`;

  const name = el.getAttribute("name")?.trim();
  if (name && ["input", "select", "textarea", "button"].includes(tag)) {
    return `${tag}[name="${escapeAttr(name)}"]`;
  }

  const classList = Array.from(el.classList).filter((cls) => cls && cls !== "—");
  if (classList.length > 0) {
    return `${tag}${classList.map((cls) => `.${escapeCssIdent(cls)}`).join("")}`;
  }

  if (tag === "input") {
    const type = el.getAttribute("type")?.trim();
    if (type) return `input[type="${escapeAttr(type)}"]`;
  }

  if (tag === "a") {
    const href = el.getAttribute("href")?.trim();
    if (href && href !== "#" && !href.startsWith("javascript:")) {
      return `a[href="${escapeAttr(href)}"]`;
    }
  }

  if (tag === "img") {
    const src = el.getAttribute("src")?.trim();
    if (src) {
      const fragment = src.split("/").pop()?.split("?")[0] ?? "";
      if (fragment) return `img[src*="${escapeAttr(fragment)}"]`;
    }
    const alt = el.getAttribute("alt")?.trim();
    if (alt) return `img[alt="${escapeAttr(alt)}"]`;
  }

  return tag;
}

function queryCount(doc: Document | ParentNode, selector: string): number {
  try {
    return doc.querySelectorAll(selector).length;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

/** Prefer a selector that matches exactly one element in the scanned document. */
export function buildVerifiedSelector(el: Element, doc: Document): string {
  const direct = buildElementSelector(el);
  if (queryCount(doc, direct) === 1) return direct;

  const parent = el.parentElement;
  if (parent && parent !== doc.documentElement) {
    const parentSel = buildElementSelector(parent);
    const nested = `${parentSel} > ${buildElementSelector(el)}`;
    if (queryCount(doc, nested) === 1) return nested;
  }

  if (parent) {
    const siblings = Array.from(parent.children).filter((child) => child.tagName === el.tagName);
    const index = siblings.indexOf(el) + 1;
    if (index > 0) {
      const nth = `${buildElementSelector(el)}:nth-of-type(${index})`;
      if (queryCount(doc, nth) === 1) return nth;
    }
  }

  return direct;
}

export function countSelectorMatches(selector: string, elements: UIElementInfo[]): number {
  return elements.filter((el) => el.selector === selector).length;
}

export function isUniqueAmongScanned(selector: string, elements: UIElementInfo[]): boolean {
  return countSelectorMatches(selector, elements) === 1;
}

export function elementLabel(el: UIElementInfo): string {
  if (el.text && el.text !== "—") return el.text.slice(0, 50);
  if (el.ariaLabel) return el.ariaLabel.slice(0, 50);
  if (el.id && el.id !== "—") return `#${el.id}`;
  if (el.classes && el.classes !== "—") return el.classes.slice(0, 50);
  return el.selector;
}

export function formatElementLocator(el: UIElementInfo): string {
  const lines = [`Selector: ${el.selector}`, `Tag: <${el.tag}>`];
  if (el.id && el.id !== "—") lines.push(`ID: ${el.id}`);
  if (el.classes && el.classes !== "—") lines.push(`Classes: ${el.classes}`);
  if (el.text && el.text !== "—") lines.push(`Visible text: "${el.text}"`);
  return lines.join("\n   ");
}

/** Human-readable module name from a page URL (e.g. /bug-report → Bug Report). */
export function moduleNameFromUrl(url: string): string {
  try {
    const path = new URL(url).pathname || "/";
    if (path === "/" || path === "") return "Homepage";
    const segment = path.replace(/^\//, "").split("/").filter(Boolean)[0] ?? "Page";
    return segment
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (char) => char.toUpperCase());
  } catch {
    return "Page";
  }
}

function cleanLabel(label: string): string {
  const trimmed = label.trim();
  if (!trimmed || trimmed === "—") return "control";
  return trimmed.replace(/^#/, "").slice(0, 60);
}

/** QA-style steps for manual testers — module + component, not CSS selectors. */
export function formatPlatformButtonSteps(
  moduleName: string,
  componentLabel: string,
  options?: { hidden?: boolean },
): string {
  const name = cleanLabel(componentLabel);
  const lines = [
    `1. Go to the ${moduleName} module`,
    `2. Find the "${name}" button`,
  ];
  if (options?.hidden) {
    lines.push("3. Open any menu or modal that reveals the button, if needed");
    lines.push("4. Click the button");
    lines.push("5. Verify the expected screen or action appears");
  } else {
    lines.push("3. Click the button");
    lines.push("4. Verify the expected screen or action appears");
  }
  return lines.join("\n");
}

export function formatPlatformInputSteps(
  moduleName: string,
  componentLabel: string,
  mode: "positive" | "negative",
): string {
  const name = cleanLabel(componentLabel);
  if (mode === "positive") {
    return [
      `1. Go to the ${moduleName} module`,
      `2. Find the "${name}" field`,
      `3. Enter valid test data`,
      `4. Move focus to the next field or click outside the input`,
      `5. Confirm the value is accepted with no validation error`,
    ].join("\n");
  }
  return [
    `1. Go to the ${moduleName} module`,
    `2. Find the "${name}" field`,
    `3. Leave the field empty or enter invalid data`,
    `4. Submit the form or move focus away from the field`,
    `5. Confirm a validation message is displayed`,
  ].join("\n");
}

export function formatPlatformImageSteps(moduleName: string, componentLabel: string): string {
  const name = cleanLabel(componentLabel);
  return [
    `1. Go to the ${moduleName} module`,
    `2. Find the "${name}" image`,
    `3. Confirm the image loads and displays correctly`,
    `4. Confirm no broken-image icon is shown`,
  ].join("\n");
}

export function formatPlatformLinkSteps(moduleName: string, linkLabel: string): string {
  const name = cleanLabel(linkLabel);
  return [
    `1. Go to the ${moduleName} module`,
    `2. Find the "${name}" link`,
    `3. Click the link`,
    `4. Confirm the browser navigates to the correct page or section`,
    `5. Confirm the destination loads without error`,
  ].join("\n");
}

export function formatPlatformFormSteps(
  moduleName: string,
  mode: "submit" | "validate",
): string {
  if (mode === "submit") {
    return [
      `1. Go to the ${moduleName} module`,
      `2. Open the form`,
      `3. Fill all required fields with valid data`,
      `4. Click Submit`,
      `5. Confirm the form is accepted or a success message appears`,
    ].join("\n");
  }
  return [
    `1. Go to the ${moduleName} module`,
    `2. Open the form`,
    `3. Leave required fields empty`,
    `4. Click Submit`,
    `5. Confirm validation errors appear and the form is not submitted`,
  ].join("\n");
}

export function formatPlatformChatbotSteps(moduleName: string): string {
  return [
    `1. Go to the ${moduleName} module`,
    `2. Open the chatbot widget`,
    `3. Send a test message about the website`,
    `4. Confirm the bot replies within a reasonable time`,
    `5. Confirm the reply is relevant to the site or service`,
  ].join("\n");
}

export function formatPlatformUiSteps(moduleName: string, componentLabel: string): string {
  const name = cleanLabel(componentLabel);
  return [
    `1. Go to the ${moduleName} module`,
    `2. Locate the "${name}" control`,
    `3. Review size, spacing, colors, and font`,
    `4. Confirm the control matches the design guidelines`,
  ].join("\n");
}

/** @deprecated Use formatPlatform* helpers — kept for any legacy callers. */
export function formatElementSteps(
  el: UIElementInfo,
  action: string,
  followUp: string[] = [],
): string {
  const label = elementLabel(el);
  const lines = [
    `1. Go to the page containing this control`,
    `2. Find "${cleanLabel(label)}"`,
    `3. ${action}`,
  ];
  followUp.forEach((step, index) => lines.push(`${index + 4}. ${step}`));
  return lines.join("\n");
}

/** Scroll-band height — matches automation: scan a viewport band, scroll down, repeat. */
export const VERTICAL_FLOW_BAND_PX = 720;

/** Top-to-bottom page flow: viewport band → scroll down → next band (then left-to-right within a row). */
export function sortElementsByVerticalFlow(elements: UIElementInfo[]): UIElementInfo[] {
  return [...elements].sort((a, b) => {
    const bandA = Math.floor(a.y / VERTICAL_FLOW_BAND_PX);
    const bandB = Math.floor(b.y / VERTICAL_FLOW_BAND_PX);
    if (bandA !== bandB) return bandA - bandB;
    if (Math.abs(a.y - b.y) > 16) return a.y - b.y;
    return a.x - b.x;
  });
}
