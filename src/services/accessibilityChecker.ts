import type { AccessibilityIssue, SeoReport } from "../types";
import { buildVerifiedSelector } from "./elementSelector";

function elementRef(el: Element, doc: Document): string {
  return buildVerifiedSelector(el, doc);
}

export function checkAccessibility(doc: Document): AccessibilityIssue[] {
  const issues: AccessibilityIssue[] = [];

  doc.querySelectorAll("img").forEach((img) => {
    if (!img.getAttribute("alt")) {
      issues.push({
        type: "Missing Alt Text",
        element: elementRef(img, doc),
        message: `Image ${elementRef(img, doc)} is missing alt attribute`,
      });
    }
  });

  // Buttons name themselves with their value; hidden fields need no label.
  const NO_LABEL_NEEDED = new Set(["hidden", "submit", "button", "reset", "image"]);
  doc.querySelectorAll("input, select, textarea").forEach((input) => {
    const type = (input.getAttribute("type") ?? "").toLowerCase();
    if (input.tagName === "INPUT" && NO_LABEL_NEEDED.has(type)) return;
    const id = input.id;
    const hasForLabel = Boolean(id && doc.querySelector(`label[for="${CSS.escape(id)}"]`));
    // <label>Email <input></label> is a valid (implicit) label.
    const wrappingLabel = input.closest("label");
    const hasWrappingLabel = Boolean(wrappingLabel && (wrappingLabel.textContent ?? "").trim());
    const labelledBy = (input.getAttribute("aria-labelledby") ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .some((ref) => (doc.getElementById(ref)?.textContent ?? "").trim());
    const hasAria = Boolean(input.getAttribute("aria-label")?.trim()) || labelledBy;
    const hasTitle = Boolean(input.getAttribute("title")?.trim());
    if (!hasForLabel && !hasWrappingLabel && !hasAria && !hasTitle) {
      issues.push({
        type: "Missing Label",
        element: elementRef(input, doc),
        message: `Form field ${elementRef(input, doc)} has no associated label`,
      });
    }
  });

  doc.querySelectorAll("a").forEach((a) => {
    const text = (a.textContent ?? "").trim();
    const ariaLabel = a.getAttribute("aria-label")?.trim();
    if (!text && !ariaLabel) {
      const hrefRaw = a.getAttribute("href");
      const href = hrefRaw?.trim() ?? "";
      const hrefDisplay = href || "(no href)";
      const selector = elementRef(a, doc);
      const hasImage = !!a.querySelector("img, svg, picture");
      const contentHint = hasImage
        ? " — link contains only image/icon, missing alt or aria-label"
        : href === "" || href === "#"
          ? " — href is empty or placeholder (#)"
          : "";
      issues.push({
        type: "Empty Link",
        element: hrefDisplay,
        href: href || undefined,
        message: `Link "${hrefDisplay}" (${selector}) has no visible text or aria-label${contentHint}`,
      });
    }
  });

  doc.querySelectorAll("button").forEach((btn) => {
    const text = (btn.textContent ?? "").trim();
    if (!text && !btn.getAttribute("aria-label")) {
      issues.push({
        type: "Empty Button",
        element: elementRef(btn, doc),
        message: `Button ${elementRef(btn, doc)} has no accessible name`,
      });
    }
  });

  return issues;
}

export function checkSeo(doc: Document): SeoReport {
  const images = doc.querySelectorAll("img");
  const missingAlt = Array.from(images).filter((img) => !img.getAttribute("alt")).length;

  return {
    hasTitle: !!doc.title,
    hasDescription: !!doc.querySelector('meta[name="description"]'),
    hasH1: doc.querySelectorAll("h1").length > 0,
    h1Count: doc.querySelectorAll("h1").length,
    imageAltMissing: missingAlt,
    totalImages: images.length,
  };
}
