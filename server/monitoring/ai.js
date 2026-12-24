/**
 * AI review of a monitoring run.
 *
 * Providers (MONITOR_AI_PROVIDER = auto | cli | api | off, default auto):
 *  - cli: runs the local `claude` CLI (Claude Code) in print mode, so it uses the
 *         Claude subscription you are signed in with on this machine. No API key.
 *         Only works where Claude Code is installed and logged in (not on Railway),
 *         and a personal subscription is for your own use, not for serving other users.
 *  - api: calls the Anthropic Messages API with ANTHROPIC_API_KEY (for deployments).
 *  auto = api when ANTHROPIC_API_KEY is set, otherwise cli.
 */
import { aiModel, aiProvider, askClaude } from "../ai/claude.js";
import path from "path";
import { imageFile } from "./store.js";

export { aiProvider };
const MAX_IMAGE_RESULTS = 4;

const FINDINGS_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["pass", "review", "regression"] },
    headline: { type: "string", description: "One short sentence for an alert title." },
    summary: { type: "string", description: "2-4 plain-English sentences for a non-technical reader." },
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          key: { type: "string", description: "The result key this finding is about, or empty." },
          severity: { type: "string", enum: ["critical", "high", "medium", "low", "info"] },
          category: { type: "string", enum: ["visual", "console", "links", "availability"] },
          title: { type: "string" },
          explanation: { type: "string" },
          likelyIntentional: {
            type: "boolean",
            description: "True when the change looks like deliberate content/design or dynamic content (dates, carousels, ads).",
          },
          suggestedFix: { type: "string" },
        },
        required: ["severity", "category", "title", "explanation", "likelyIntentional"],
      },
    },
  },
  required: ["verdict", "headline", "summary", "findings"],
};

function describeRun(monitor, run, previousRun) {
  const lines = [
    `Website monitor "${monitor.name}". Visual diff threshold: ${monitor.threshold}% of pixels.`,
    `Run trigger: ${run.trigger}. Previous run: ${previousRun ? previousRun.startedAt : "none"}.`,
    "",
    "Results per page and viewport:",
  ];
  for (const r of run.results) {
    lines.push(
      `- key="${r.key}" url=${r.url} viewport=${r.viewport} status=${r.status}` +
        (r.error ? ` error="${r.error}"` : "") +
        (r.httpStatus ? ` http=${r.httpStatus}` : "") +
        (r.mismatchPercent != null ? ` mismatch=${r.mismatchPercent}%` : "") +
        (r.sizeChanged ? ` pageSizeChanged(${r.baselineHeight}px -> ${r.height}px)` : "") +
        (r.regions?.length
          ? ` changedRegions=${JSON.stringify(r.regions.slice(0, 6).map((g) => [g.x, g.y, g.width, g.height]))}`
          : ""),
    );
    if (r.newConsoleErrors?.length) {
      lines.push(`  NEW console errors: ${JSON.stringify(r.newConsoleErrors.slice(0, 8))}`);
    }
    if (r.consoleErrors?.length) lines.push(`  console errors total: ${r.consoleErrors.length}`);
    if (r.newBrokenLinks?.length) {
      lines.push(
        `  NEW broken links: ${JSON.stringify(r.newBrokenLinks.slice(0, 8).map((l) => `${l.status} ${l.url}`))}`,
      );
    }
  }
  return lines.join("\n");
}

const INSTRUCTIONS = `You are the QA reviewer for AppLens, a website monitoring tool.
Review this monitoring run and explain what changed and whether it is a bug.
- A "changed" status means the screenshot differs from the approved baseline above the threshold.
- Look at the screenshots when given: decide if a visual change looks like a real regression
  (broken layout, missing/overlapping elements, unstyled page, error page, blank areas) or an
  intentional/dynamic change (new copy, rotated banner, date, ad, personalised content).
- New console errors and new broken links are regressions unless clearly harmless.
- Write for a busy developer: concrete, short, no filler. Give a specific suggested fix where you can.
- verdict: "regression" if anything looks broken, "review" if changes need a human look, "pass" otherwise.`;

async function changedWithImages(run, monitorId) {
  const picked = run.results
    .filter((r) => r.status === "changed" && r.diffFile && r.baselineFile && r.screenshotFile)
    .slice(0, MAX_IMAGE_RESULTS);
  const out = [];
  for (const r of picked) {
    const [baseline, current, diff] = await Promise.all([
      imageFile(monitorId, r.baselineFile),
      imageFile(monitorId, r.screenshotFile),
      imageFile(monitorId, r.diffFile),
    ]);
    if (baseline && current && diff) out.push({ key: r.key, baseline, current, diff });
  }
  return out;
}

/**
 * Returns { provider, model, verdict, headline, summary, findings, generatedAt }
 * or throws with a readable message.
 */
export async function analyzeRun({ monitor, run, previousRun }) {
  const provider = aiProvider();
  if (provider === "off") throw new Error("AI review is turned off (MONITOR_AI_PROVIDER=off).");

  const text = describeRun(monitor, run, previousRun);
  const images = (await changedWithImages(run, monitor.id)).flatMap((i) => [
    { label: `baseline for key="${i.key}"`, path: i.baseline },
    { label: `current for key="${i.key}"`, path: i.current },
    { label: `diff for key="${i.key}" (red = changed)`, path: i.diff },
  ]);
  const data = await askClaude({
    system: INSTRUCTIONS,
    prompt: text,
    schema: FINDINGS_SCHEMA,
    images,
    cwd: images[0] ? path.dirname(images[0].path) : undefined,
  });

  return {
    provider,
    model: aiModel(provider),
    verdict: data.verdict ?? "review",
    headline: data.headline ?? "",
    summary: data.summary ?? "",
    findings: Array.isArray(data.findings) ? data.findings.slice(0, 30) : [],
    generatedAt: new Date().toISOString(),
  };
}
