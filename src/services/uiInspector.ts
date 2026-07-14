import type { ColorSchemeEntry, UIElementInfo } from "../types";
import { buildVerifiedSelector } from "./elementSelector";

export function elementsHaveDimensions(elements: UIElementInfo[]): boolean {
  return elements.some((el) => el.width > 0 || el.height > 0);
}

export function inspectDocument(doc: Document): UIElementInfo[] {
  const elements = doc.querySelectorAll(
    "button, a, input, select, textarea, img, h1, h2, h3, h4, h5, h6, nav, header, footer, section, [data-testid], [role]",
  );

  const results: UIElementInfo[] = [];

  elements.forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;

    const styles = doc.defaultView?.getComputedStyle(el);
    if (!styles) return;

    const text = (el.textContent ?? "").trim().slice(0, 80);

    results.push({
      tag: el.tagName.toLowerCase(),
      id: el.id || "—",
      classes: el.className?.toString?.() || "—",
      text: text || "—",
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      backgroundColor: styles.backgroundColor,
      color: styles.color,
      fontSize: styles.fontSize,
      fontFamily: styles.fontFamily.split(",")[0]?.trim() ?? "",
      margin: styles.margin,
      padding: styles.padding,
      borderRadius: styles.borderRadius,
      display: styles.display,
      selector: buildVerifiedSelector(el, doc),
      interactable:
        styles.visibility !== "hidden" &&
        styles.display !== "none" &&
        styles.pointerEvents !== "none" &&
        !(el as HTMLButtonElement).disabled,
    });
  });

  return results;
}

function normalizeCssColor(value: string): string | null {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed === "transparent" || trimmed === "inherit" || trimmed === "initial") {
    return null;
  }
  return value.trim();
}

function extractColorsFromCssText(css: string): string[] {
  const found: string[] = [];
  const patterns = [
    /#[0-9a-fA-F]{3,8}\b/g,
    /\brgba?\([^)]+\)/gi,
    /\bhsla?\([^)]+\)/gi,
  ];
  for (const pattern of patterns) {
    const matches = css.match(pattern) ?? [];
    found.push(...matches);
  }
  return found;
}

/** Fallback when computed styles are unavailable (static HTML fetch). */
export function extractColorSchemeFromHtml(doc: Document): ColorSchemeEntry[] {
  const colorMap = new Map<string, { count: number; elements: Set<string> }>();

  const addColor = (raw: string, element: string) => {
    const color = normalizeCssColor(raw);
    if (!color) return;
    const existing = colorMap.get(color) ?? { count: 0, elements: new Set<string>() };
    existing.count += 1;
    existing.elements.add(element);
    colorMap.set(color, existing);
  };

  doc.querySelectorAll("[style]").forEach((el) => {
    const style = el.getAttribute("style") ?? "";
    extractColorsFromCssText(style).forEach((c) => addColor(c, buildVerifiedSelector(el, doc)));
  });

  doc.querySelectorAll("style").forEach((styleEl) => {
    extractColorsFromCssText(styleEl.textContent ?? "").forEach((c) => addColor(c, "stylesheet"));
  });

  return Array.from(colorMap.entries())
    .map(([color, data]) => ({
      color,
      count: data.count,
      elements: Array.from(data.elements).slice(0, 5),
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 30);
}

export function extractColorScheme(doc: Document): ColorSchemeEntry[] {
  const colorMap = new Map<string, { count: number; elements: Set<string> }>();
  const all = doc.querySelectorAll("*");

  all.forEach((el) => {
    const styles = doc.defaultView?.getComputedStyle(el);
    if (!styles) return;

    const colors = [styles.color, styles.backgroundColor, styles.borderColor].filter(
      (c) => c && c !== "rgba(0, 0, 0, 0)" && c !== "transparent",
    );

    colors.forEach((color) => {
      const existing = colorMap.get(color) ?? { count: 0, elements: new Set<string>() };
      existing.count += 1;
      existing.elements.add(buildVerifiedSelector(el, doc));
      colorMap.set(color, existing);
    });
  });

  return Array.from(colorMap.entries())
    .map(([color, data]) => ({
      color,
      count: data.count,
      elements: Array.from(data.elements).slice(0, 5),
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 30);
}

export function rgbToHex(rgb: string): string {
  const match = rgb.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!match) return rgb;
  const [, r, g, b] = match;
  return (
    "#" +
    [r, g, b]
      .map((x) => parseInt(x, 10).toString(16).padStart(2, "0"))
      .join("")
  );
}
