import type { PageStats, UIElementInfo } from "../types";
import { buildVerifiedSelector } from "./elementSelector";

const COMPONENT_SELECTOR =
  "button, a, input, select, textarea, img, h1, h2, h3, h4, h5, h6, nav, header, footer, section, form, [data-testid], [role]";

export function parseHtmlDocument(html: string, baseUrl: string): Document {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");
  const base = doc.createElement("base");
  base.href = baseUrl;
  doc.head.prepend(base);
  return doc;
}

export function extractPageMeta(doc: Document) {
  const title = doc.title || "Untitled";
  const desc =
    doc.querySelector('meta[name="description"]')?.getAttribute("content") ||
    doc.querySelector('meta[property="og:description"]')?.getAttribute("content") ||
    "";
  return { title, description: desc };
}

export function extractStats(doc: Document): PageStats {
  return {
    buttons: doc.querySelectorAll("button, [role='button'], input[type='submit']").length,
    inputs: doc.querySelectorAll("input, select, textarea").length,
    images: doc.querySelectorAll("img").length,
    links: doc.querySelectorAll("a[href]").length,
    headings: doc.querySelectorAll("h1, h2, h3, h4, h5, h6").length,
    forms: doc.querySelectorAll("form").length,
    totalComponents: doc.querySelectorAll(COMPONENT_SELECTOR).length,
  };
}

export function extractElementsFromHtml(doc: Document): UIElementInfo[] {
  const results: UIElementInfo[] = [];

  doc.querySelectorAll(COMPONENT_SELECTOR).forEach((el) => {
    const text = (el.textContent ?? "").trim().slice(0, 80);
    const styles = el.getAttribute("style") ?? "";

    results.push({
      tag: el.tagName.toLowerCase(),
      id: el.id || "—",
      classes: el.className?.toString?.() || "—",
      text: text || "—",
      width: parseInt(el.getAttribute("width") ?? "0", 10) || 0,
      height: parseInt(el.getAttribute("height") ?? "0", 10) || 0,
      x: 0,
      y: 0,
      backgroundColor: styles.includes("background") ? "inline" : "—",
      color: styles.includes("color") ? "inline" : "—",
      fontSize: "—",
      fontFamily: "—",
      margin: "—",
      padding: "—",
      borderRadius: "—",
      display: el.getAttribute("role") ?? el.tagName.toLowerCase(),
      selector: buildVerifiedSelector(el, doc),
    });
  });

  return results;
}
