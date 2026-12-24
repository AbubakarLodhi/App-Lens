/**
 * Turns plain-English instructions into executable steps.
 * Uses Claude when available; falls back to a phrase parser that understands
 * common patterns ("click Login", "type {{email}} into Email", "check that page shows Welcome").
 */
import { aiProvider, askClaude } from "../ai/claude.js";

export const ACTIONS = [
  "goto", "click", "fill", "select", "check", "uncheck", "press", "hover", "scroll", "wait",
  "waitForText", "assertText", "assertNotText", "assertVisible", "assertUrl", "assertTitle",
];

const STEP_SCHEMA = {
  type: "object",
  properties: {
    steps: {
      type: "array",
      items: {
        type: "object",
        properties: {
          action: { type: "string", enum: ACTIONS },
          target: { type: "string", description: "Human description of the element, using its visible text or label. Empty when not needed." },
          value: { type: "string", description: "Text to type, option, key, URL, milliseconds or expected text. Empty when not needed." },
          description: { type: "string", description: "Short plain-English description of this step." },
        },
        required: ["action", "target", "value", "description"],
      },
    },
    notes: { type: "string", description: "Anything ambiguous in the instructions, or empty." },
  },
  required: ["steps", "notes"],
};

const PLANNER_SYSTEM = `You convert plain-English web test instructions into precise browser steps for AppLens.
Actions:
- goto: value = absolute URL or path relative to the start URL
- click / hover / check / uncheck: target = the element's visible text, label or aria-label (e.g. "Log in" or "Remember me")
- fill: target = the field's label/placeholder (e.g. "Email"), value = text to type
- select: target = the dropdown's label, value = option text
- press: value = key name (Enter, Tab, Escape, ArrowDown)
- scroll: target = element to scroll to, or empty for the bottom of the page
- wait: value = milliseconds; waitForText: value = text to wait for
- assertText / assertNotText: value = text that must (not) appear on the page
- assertVisible: target = element that must be visible
- assertUrl: value = text the URL must contain; assertTitle: value = text the title must contain
Rules:
- Keep {{variable}} placeholders exactly as written; never invent passwords or emails.
- Split compound sentences into separate steps. Add an assertion when the user says "check", "verify", "should" or "make sure".
- Prefer the exact visible text from the page elements list when it clearly matches what the user meant.
- Do not add a goto for the start URL: the test already opens it.`;

const unquote = (s) => s.trim().replace(/^["'“‘`]+|["'”’`.]+$/g, "").trim();
const KEY_NAMES = { enter: "Enter", return: "Enter", tab: "Tab", escape: "Escape", esc: "Escape", space: "Space",
  backspace: "Backspace", delete: "Delete", "arrow down": "ArrowDown", "arrow up": "ArrowUp", "down arrow": "ArrowDown",
  "up arrow": "ArrowUp", arrowdown: "ArrowDown", arrowup: "ArrowUp", "page down": "PageDown", "page up": "PageUp" };

function parseAssertion(text) {
  let m;
  if ((m = text.match(/^(?:the\s+)?(?:url|address|link)\s+(?:contains|includes|is|ends with|has)\s+(.+)$/i))) {
    return { action: "assertUrl", value: unquote(m[1]) };
  }
  if ((m = text.match(/^(?:the\s+)?(?:page\s+)?title\s+(?:is|contains|includes|says)\s+(.+)$/i))) {
    return { action: "assertTitle", value: unquote(m[1]) };
  }
  if ((m = text.match(/^(?:the\s+)?(?:page|it|screen|site)?\s*(?:does not|doesn't|should not|shouldn't|no longer|never)\s+(?:show|contain|display|say|have|include)s?\s+(.+)$/i))) {
    return { action: "assertNotText", value: unquote(m[1]) };
  }
  if ((m = text.match(/^(?:the\s+)?(.+?)\s+(?:is|are)\s+(?:visible|shown|displayed|present)$/i))) {
    return { action: "assertVisible", target: unquote(m[1]) };
  }
  if ((m = text.match(/^(?:the\s+)?(?:page|it|screen|site)?\s*(?:should\s+)?(?:show|contain|display|say|have|include)s?\s+(.+)$/i))) {
    return { action: "assertText", value: unquote(m[1]) };
  }
  if ((m = text.match(/^(?:i\s+)?(?:should\s+)?see\s+(.+)$/i))) return { action: "assertText", value: unquote(m[1]) };
  if ((m = text.match(/^["“](.+)["”]\s+(?:appears|is shown|is displayed|shows up)$/i))) {
    return { action: "assertText", value: m[1] };
  }
  return null;
}

function parseLine(raw) {
  const line = raw.trim().replace(/^(?:\d+[.)]|[-*•])\s*/, "").replace(/[.;]$/, "").trim();
  if (!line) return null;
  let m;
  const step = (s) => ({ target: "", value: "", description: line, ...s });

  if ((m = line.match(/^(?:go to|open|visit|navigate to|load)\s+(?:the\s+)?(.+)$/i))) return step({ action: "goto", value: unquote(m[1]) });
  if ((m = line.match(/^(?:verify|assert|confirm|expect|make sure|ensure|check)\s+(?:that\s+)?(.+)$/i))) {
    const a = parseAssertion(m[1]);
    if (a) return step(a);
    if (/^check\s+/i.test(line) && !/\bthat\b/i.test(line)) return step({ action: "check", target: unquote(m[1]) });
    return step({ action: "assertText", value: unquote(m[1]) });
  }
  if ((m = line.match(/^(?:press|hit)\s+(?:the\s+)?(.+?)(?:\s+key)?$/i)) && KEY_NAMES[m[1].toLowerCase()]) {
    return step({ action: "press", value: KEY_NAMES[m[1].toLowerCase()] });
  }
  if ((m = line.match(/^(?:click|tap|press|hit|choose)\s+(?:on\s+)?(?:the\s+)?(.+?)$/i))) return step({ action: "click", target: unquote(m[1]) });
  if ((m = line.match(/^(?:type|enter|input|write|put)\s+(.+?)\s+(?:into|in|on|inside)\s+(?:the\s+)?(.+)$/i))) {
    return step({ action: "fill", target: unquote(m[2]), value: unquote(m[1]) });
  }
  if ((m = line.match(/^(?:fill(?:\s+in)?|set|enter)\s+(?:the\s+)?(.+?)\s+(?:with|to|as)\s+(.+)$/i))) {
    return step({ action: "fill", target: unquote(m[1]), value: unquote(m[2]) });
  }
  if ((m = line.match(/^(?:select|pick|choose)\s+(.+?)\s+(?:from|in)\s+(?:the\s+)?(.+)$/i))) {
    return step({ action: "select", target: unquote(m[2]), value: unquote(m[1]) });
  }
  if ((m = line.match(/^(?:tick|check)\s+(?:the\s+)?(.+)$/i))) return step({ action: "check", target: unquote(m[1]) });
  if ((m = line.match(/^(?:untick|uncheck)\s+(?:the\s+)?(.+)$/i))) return step({ action: "uncheck", target: unquote(m[1]) });
  if ((m = line.match(/^hover\s+(?:over\s+|on\s+)?(?:the\s+)?(.+)$/i))) return step({ action: "hover", target: unquote(m[1]) });
  if ((m = line.match(/^scroll(?:\s+down)?(?:\s+to)?(?:\s+the)?\s*(.*)$/i))) {
    const t = unquote(m[1] || "");
    return step({ action: "scroll", target: /^(bottom|end)(\s+of the page)?$/i.test(t) ? "" : t });
  }
  if ((m = line.match(/^wait\s+(?:for\s+)?(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|secs?|seconds?)?$/i))) {
    const n = Number(m[1]);
    return step({ action: "wait", value: String(/^ms|milli/i.test(m[2] || "s") ? n : n * 1000) });
  }
  if ((m = line.match(/^wait\s+(?:for|until)\s+(.+?)(?:\s+(?:to\s+)?(?:appear|appears|is shown|shows up|loads))?$/i))) {
    return step({ action: "waitForText", value: unquote(m[1]) });
  }
  const a = parseAssertion(line);
  if (a) return step(a);
  return { action: null, target: "", value: "", description: line };
}

export function planWithRules(instructions) {
  const lines = instructions
    .split(/\n|(?:,\s*|\s+)then\s+|\.\s+(?=[A-Z])/i)
    .map((l) => l.trim())
    .filter(Boolean);
  const steps = [];
  const unparsed = [];
  for (const l of lines) {
    const s = parseLine(l);
    if (!s) continue;
    if (s.action) steps.push(s);
    else unparsed.push(l);
  }
  return {
    steps,
    planner: "rules",
    notes: unparsed.length
      ? `Could not understand: ${unparsed.map((u) => `"${u}"`).join(", ")}. Rephrase these lines (e.g. "click Sign in", "type {{email}} into Email", "verify page shows Welcome").`
      : "",
  };
}

function cleanSteps(steps) {
  return (Array.isArray(steps) ? steps : [])
    .filter((s) => ACTIONS.includes(s?.action))
    .slice(0, 60)
    .map((s) => ({
      action: s.action,
      target: String(s.target ?? "").slice(0, 200),
      value: String(s.value ?? "").slice(0, 2000),
      description: String(s.description ?? "").slice(0, 300),
    }));
}

/**
 * @param {{ instructions: string, startUrl: string, pageElements?: string, useAi?: boolean }} input
 */
export async function planSteps({ instructions, startUrl, pageElements = "", useAi = true }) {
  if (!instructions?.trim()) throw new Error("Write some instructions first.");
  if (useAi && aiProvider() !== "off") {
    try {
      const prompt = [
        `Start URL: ${startUrl}`,
        "",
        "Instructions:",
        instructions.trim(),
        pageElements ? `\nInteractive elements visible on the start page:\n${pageElements}` : "",
      ].join("\n");
      const data = await askClaude({ system: PLANNER_SYSTEM, prompt, schema: STEP_SCHEMA, timeoutMs: 120_000 });
      const steps = cleanSteps(data.steps);
      if (steps.length) return { steps, planner: "ai", notes: String(data.notes ?? "") };
      throw new Error("Claude returned no steps.");
    } catch (err) {
      const fallback = planWithRules(instructions);
      return {
        ...fallback,
        warning: `AI planning unavailable (${err instanceof Error ? err.message : err}). Used the built-in phrase parser instead.`,
      };
    }
  }
  return planWithRules(instructions);
}
