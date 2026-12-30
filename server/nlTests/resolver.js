/**
 * Finds the element a plain-English step refers to.
 * 1. cached fingerprint from a previous passing run
 * 2. text/label/role scoring over visible interactive elements
 * 3. Claude picks from the candidates ("self-healing") when scoring is unsure
 */
import { aiProvider, askClaude } from "../ai/claude.js";

const REF_ATTR = "data-applens-ref";
const MATCH_THRESHOLD = 0.55;

/** Runs in the page: tags visible candidates with data-applens-ref and describes them. */
function collectCandidatesInPage({ refAttr, includeText }) {
  document.querySelectorAll(`[${refAttr}]`).forEach((el) => el.removeAttribute(refAttr));
  const selector = [
    "a[href]", "button", "input:not([type=hidden])", "select", "textarea", "label", "summary",
    "[role=button]", "[role=link]", "[role=tab]", "[role=menuitem]", "[role=checkbox]", "[role=radio]",
    "[role=switch]", "[role=option]", "[role=combobox]", "[role=textbox]", "[onclick]", "[contenteditable=true]",
    "[tabindex]:not([tabindex='-1'])",
    ...(includeText ? ["h1", "h2", "h3", "h4", "h5", "p", "li", "span", "div", "td", "img[alt]"] : []),
  ].join(",");

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) {
      // Hidden native inputs styled via their label still count.
      if (!(el instanceof HTMLInputElement && ["checkbox", "radio"].includes(el.type))) return false;
    }
    // Content of a closed <details> still has a layout box but can't be seen or clicked
    // (its <summary> can). checkVisibility() also covers content-visibility and hidden ancestors;
    // opacity is left out because scroll-reveal sections sit at opacity 0 until scrolled to.
    const closed = el.closest("details:not([open])");
    if (closed && !el.closest("summary")) return false;
    if (typeof el.checkVisibility === "function" && !el.checkVisibility({ visibilityProperty: true })) {
      if (!(el instanceof HTMLInputElement && ["checkbox", "radio"].includes(el.type))) return false;
    }
    const s = getComputedStyle(el);
    if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) <= 0.05) return false;
    // Clipped out of view by a container (carousel slides, horizontal scrollers): not clickable as is.
    const r2 = el.getBoundingClientRect();
    let a = el.parentElement;
    for (let i = 0; a && a !== document.body && i < 10; i++, a = a.parentElement) {
      const o = getComputedStyle(a);
      if (/(hidden|clip)/.test(o.overflowX + o.overflowY)) {
        const ar = a.getBoundingClientRect();
        if (r2.right <= ar.left + 1 || r2.left >= ar.right - 1 || r2.bottom <= ar.top + 1 || r2.top >= ar.bottom - 1) return false;
      }
    }
    return true;
  };
  const clean = (t) => (t || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const labelFor = (el) => {
    const parts = [];
    if (el.labels) for (const l of el.labels) parts.push(l.innerText);
    const by = el.getAttribute("aria-labelledby");
    if (by) by.split(/\s+/).forEach((id) => parts.push(document.getElementById(id)?.innerText || ""));
    return clean(parts.join(" "));
  };

  const out = [];
  let n = 0;
  for (const el of document.querySelectorAll(selector)) {
    if (out.length >= 400) break;
    if (!visible(el)) continue;
    const tag = el.tagName.toLowerCase();
    const text = clean(el.innerText || el.textContent);
    if (includeText && ["p", "li", "span", "div", "td"].includes(tag)) {
      // Only leaf-ish text blocks, to keep the list useful.
      if (!text || text.length > 120 || el.children.length > 3) continue;
    }
    const ref = String(n++);
    el.setAttribute(refAttr, ref);
    out.push({
      ref,
      tag,
      type: el.getAttribute("type") || "",
      role: el.getAttribute("role") || "",
      text,
      ariaLabel: clean(el.getAttribute("aria-label")),
      label: labelFor(el),
      placeholder: clean(el.getAttribute("placeholder")),
      title: clean(el.getAttribute("title")),
      alt: clean(el.getAttribute("alt")),
      name: el.getAttribute("name") || "",
      id: el.id || "",
      value: tag === "input" && ["submit", "button"].includes(el.type) ? clean(el.value) : "",
      href: tag === "a" ? el.getAttribute("href") || "" : "",
      checked: "checked" in el ? Boolean(el.checked) : null,
    });
  }
  return out;
}

export async function collectCandidates(page, { includeText = false } = {}) {
  return page.evaluate(collectCandidatesInPage, { refAttr: REF_ATTR, includeText });
}

/** Compact list for prompts (planner and healing). */
export function describeCandidates(candidates, limit = 80) {
  return candidates
    .slice(0, limit)
    .map((c) => {
      const bits = [`#${c.ref} <${c.tag}${c.type ? ` type=${c.type}` : ""}${c.role ? ` role=${c.role}` : ""}>`];
      for (const k of ["text", "label", "ariaLabel", "placeholder", "value", "alt", "title", "name", "id"]) {
        if (c[k]) bits.push(`${k}="${c[k]}"`);
      }
      return bits.join(" ");
    })
    .join("\n");
}

const STOP = new Set(["the", "a", "an", "on", "in", "to", "of", "and", "my", "your", "field", "input", "box", "textbox",
  "button", "btn", "link", "icon", "checkbox", "dropdown", "menu", "option", "tab", "text", "area", "page"]);

const norm = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}@.+\s-]/gu, " ").replace(/\s+/g, " ").trim();
const tokens = (s) => norm(s).split(" ").filter((t) => t && !STOP.has(t));

function roleHint(target) {
  const t = norm(target);
  if (/\b(button|btn)\b/.test(t)) return "button";
  if (/\blink\b/.test(t)) return "link";
  if (/\b(field|input|box|textbox|textarea)\b/.test(t)) return "input";
  if (/\b(checkbox|tick box)\b/.test(t)) return "checkbox";
  if (/\b(dropdown|select|combobox)\b/.test(t)) return "select";
  if (/\btab\b/.test(t)) return "tab";
  return null;
}

function kindOf(c) {
  if (c.tag === "select" || c.role === "combobox") return "select";
  if (c.tag === "textarea" || c.role === "textbox" || (c.tag === "input" && !["submit", "button", "checkbox", "radio", "reset", "image"].includes(c.type))) return "input";
  if (c.type === "checkbox" || c.type === "radio" || ["checkbox", "radio", "switch"].includes(c.role)) return "checkbox";
  if (c.tag === "a" || c.role === "link") return "link";
  if (c.role === "tab") return "tab";
  if (c.tag === "button" || c.role === "button" || (c.tag === "input" && ["submit", "button"].includes(c.type))) return "button";
  if (c.tag === "label") return "label";
  return "other";
}

function similarity(target, field) {
  const a = norm(target);
  const b = norm(field);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = tokens(target);
  const tb = tokens(field);
  const core = ta.join(" ");
  if (core && core === tb.join(" ")) return 0.97;
  if (core.length >= 3 && norm(field).includes(core)) return 0.85 - Math.min(0.2, (b.length - core.length) / 200);
  if (b.length >= 3 && a.includes(b)) return 0.7;
  if (!ta.length || !tb.length) return 0;
  const setB = new Set(tb);
  const overlap = ta.filter((t) => setB.has(t)).length;
  return overlap ? (overlap / Math.max(ta.length, tb.length)) * 0.8 : 0;
}

function scoreCandidate(c, target, action) {
  const fields = [c.text, c.label, c.ariaLabel, c.placeholder, c.value, c.alt, c.title, c.name, c.id];
  let score = Math.max(...fields.map((f) => similarity(target, f)));
  const kind = kindOf(c);
  const hint = roleHint(target);
  if (hint && (hint === kind || (hint === "button" && kind === "link") || (hint === "checkbox" && kind === "label"))) score += 0.12;
  if (action === "fill" && kind !== "input") score -= kind === "label" ? 0.2 : 0.6;
  if (action === "select" && kind !== "select") score -= kind === "label" ? 0.2 : 0.4;
  if ((action === "check" || action === "uncheck") && !["checkbox", "label"].includes(kind)) score -= 0.3;
  if (action === "click" && kind === "other") score -= 0.05;
  if (action === "click" && kind === "input") score -= 0.15;
  return score;
}

function fingerprint(c) {
  return { tag: c.tag, type: c.type, id: c.id, name: c.name, text: c.text, label: c.label, placeholder: c.placeholder, ariaLabel: c.ariaLabel };
}

function matchesFingerprint(c, fp) {
  if (!fp || c.tag !== fp.tag) return false;
  if (fp.id && c.id === fp.id) return true;
  const keys = ["name", "text", "label", "placeholder", "ariaLabel", "type"];
  const filled = keys.filter((k) => fp[k]);
  return filled.length > 0 && filled.every((k) => c[k] === fp[k]);
}

const HEAL_SCHEMA = {
  type: "object",
  properties: {
    ref: { type: "string", description: "The #number of the element (digits only), or empty if none fits." },
    reason: { type: "string" },
  },
  required: ["ref", "reason"],
};

async function healWithAi(step, candidates, pageUrl) {
  const data = await askClaude({
    system:
      "You help a browser test find the element a plain-English step refers to. Pick the single best element from the list, " +
      "considering synonyms, icons, translations and renamed buttons. Answer with an empty ref only if nothing plausibly matches.",
    prompt: [
      `Page: ${pageUrl}`,
      `Step: ${step.action} ${step.target ? `"${step.target}"` : ""} ${step.value && step.action !== "fill" ? `value "${step.value}"` : ""}`,
      `Step description: ${step.description || "(none)"}`,
      "",
      "Elements:",
      describeCandidates(candidates, 150),
    ].join("\n"),
    schema: HEAL_SCHEMA,
    timeoutMs: 90_000,
  });
  const ref = String(data.ref ?? "").replace(/\D/g, "");
  const found = ref ? candidates.find((c) => c.ref === ref) : null;
  return found ? { candidate: found, reason: String(data.reason ?? "") } : null;
}

/**
 * Resolve a step's target to an element handle.
 * Returns { handle, candidate, via: "selector"|"cache"|"match"|"ai", score, reason, fingerprint }
 * or throws with suggestions.
 */
export async function resolveTarget(page, step, { cache, allowAi = true, includeText = false } = {}) {
  const target = String(step.target || "").trim();
  if (!target) throw new Error("This step needs a target element.");

  // Explicit CSS selector: "css:#login" or anything that looks like one.
  const css = target.startsWith("css:") ? target.slice(4).trim() : /^[#.[][\w-]/.test(target) ? target : null;
  if (css) {
    const handle = await page.$(css).catch(() => null);
    if (handle) return { handle, via: "selector", score: 1, candidate: null, fingerprint: null };
  }

  const candidates = await collectCandidates(page, { includeText });
  const handleFor = (c) => page.$(`[${REF_ATTR}="${c.ref}"]`);

  if (cache) {
    const hit = candidates.find((c) => matchesFingerprint(c, cache));
    if (hit) return { handle: await handleFor(hit), candidate: hit, via: "cache", score: 1, fingerprint: fingerprint(hit) };
  }

  const ranked = candidates
    .map((c) => ({ c, score: scoreCandidate(c, target, step.action) }))
    .sort((x, y) => y.score - x.score || (x.c.text?.length ?? 0) - (y.c.text?.length ?? 0));
  const best = ranked[0];

  if (best && best.score >= MATCH_THRESHOLD) {
    return { handle: await handleFor(best.c), candidate: best.c, via: "match", score: best.score, fingerprint: fingerprint(best.c) };
  }

  if (allowAi && aiProvider() !== "off" && candidates.length) {
    try {
      const healed = await healWithAi(step, candidates, page.url());
      if (healed) {
        return {
          handle: await handleFor(healed.candidate),
          candidate: healed.candidate,
          via: "ai",
          score: best?.score ?? 0,
          reason: healed.reason,
          fingerprint: fingerprint(healed.candidate),
        };
      }
    } catch (err) {
      const suggestions = ranked.slice(0, 5).map((r) => r.c.text || r.c.label || r.c.placeholder || r.c.ariaLabel).filter(Boolean);
      throw new Error(
        `Could not find "${target}". AI healing unavailable: ${err instanceof Error ? err.message : err}` +
          (suggestions.length ? ` Closest elements: ${suggestions.map((s) => `"${s}"`).join(", ")}.` : ""),
      );
    }
  }

  const suggestions = ranked.slice(0, 5).map((r) => r.c.text || r.c.label || r.c.placeholder || r.c.ariaLabel).filter(Boolean);
  throw new Error(
    `Could not find an element matching "${target}".` +
      (suggestions.length ? ` Closest elements: ${suggestions.map((s) => `"${s}"`).join(", ")}.` : ""),
  );
}
