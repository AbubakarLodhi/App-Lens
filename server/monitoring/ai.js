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
import { spawn } from "child_process";
import { imagePath } from "./store.js";

const CLI_BIN = process.env.CLAUDE_CLI_PATH || "claude";
const CLI_MODEL = process.env.MONITOR_AI_CLI_MODEL || "sonnet";
const API_MODEL = process.env.MONITOR_AI_MODEL || "claude-sonnet-5-5";
const TIMEOUT_MS = 4 * 60_000;
const MAX_IMAGE_RESULTS = 4;
const MAX_API_IMAGE_BYTES = 3_500_000;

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

export function aiProvider() {
  const setting = (process.env.MONITOR_AI_PROVIDER || "auto").toLowerCase();
  if (setting === "off") return "off";
  if (setting === "cli" || setting === "api") return setting;
  return process.env.ANTHROPIC_API_KEY ? "api" : "cli";
}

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

function changedWithImages(run, monitorId) {
  return run.results
    .filter((r) => r.status === "changed" && r.diffFile && r.baselineFile && r.screenshotFile)
    .slice(0, MAX_IMAGE_RESULTS)
    .map((r) => ({
      key: r.key,
      baseline: imagePath(monitorId, r.baselineFile),
      current: imagePath(monitorId, r.screenshotFile),
      diff: imagePath(monitorId, r.diffFile),
    }));
}

function parseJsonLoose(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

function runCli(prompt, cwd) {
  return new Promise((resolve, reject) => {
    const args = [
      "-p",
      "--output-format", "json",
      "--model", CLI_MODEL,
      "--no-session-persistence",
      "--json-schema", JSON.stringify(FINDINGS_SCHEMA),
      "--allowedTools", "Read",
      "--add-dir", cwd,
    ];
    const child = spawn(CLI_BIN, args, { cwd, env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("Claude CLI timed out."));
    }, TIMEOUT_MS);

    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(
        new Error(
          err.code === "ENOENT"
            ? "Claude Code CLI not found. Install Claude Code or set CLAUDE_CLI_PATH."
            : err.message,
        ),
      );
    });
    child.on("close", () => {
      clearTimeout(timer);
      const envelope = parseJsonLoose(stdout);
      if (!envelope) {
        return reject(new Error(stderr.trim() || "Claude CLI returned no output."));
      }
      if (envelope.is_error) {
        const msg = String(envelope.result || "Claude CLI error");
        return reject(
          new Error(
            /not logged in|login/i.test(msg)
              ? "Claude Code is not signed in. Run `claude` in a terminal and use /login with your subscription."
              : msg,
          ),
        );
      }
      const data = envelope.structured_output ?? parseJsonLoose(envelope.result);
      if (!data) return reject(new Error("Could not parse Claude's answer."));
      resolve(data);
    });

    child.stdin.end(prompt);
  });
}

async function runApi(text, images) {
  const content = [{ type: "text", text }];
  const fs = await import("fs");
  for (const img of images) {
    for (const [label, file] of [["baseline", img.baseline], ["current", img.current], ["diff", img.diff]]) {
      if (!file || !fs.existsSync(file)) continue;
      const buf = fs.readFileSync(file);
      if (buf.length > MAX_API_IMAGE_BYTES) continue;
      content.push({ type: "text", text: `${label} screenshot for key="${img.key}":` });
      content.push({
        type: "image",
        source: { type: "base64", media_type: "image/png", data: buf.toString("base64") },
      });
    }
  }
  content.push({
    type: "text",
    text: `Reply with only a JSON object matching this schema:\n${JSON.stringify(FINDINGS_SCHEMA)}`,
  });

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: API_MODEL,
      max_tokens: 4000,
      system: INSTRUCTIONS,
      messages: [{ role: "user", content }],
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error?.message || `Anthropic API error ${res.status}`);
  const textOut = (body.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  const data = parseJsonLoose(textOut);
  if (!data) throw new Error("Could not parse Claude's answer.");
  return data;
}

/**
 * Returns { provider, model, verdict, headline, summary, findings, generatedAt }
 * or throws with a readable message.
 */
export async function analyzeRun({ monitor, run, previousRun, monitorFolder }) {
  const provider = aiProvider();
  if (provider === "off") throw new Error("AI review is turned off (MONITOR_AI_PROVIDER=off).");

  const text = describeRun(monitor, run, previousRun);
  const images = changedWithImages(run, monitor.id);
  let data;

  if (provider === "cli") {
    const imageLines = images.length
      ? [
          "",
          "Screenshots to inspect with the Read tool (absolute paths):",
          ...images.map(
            (i) => `- key="${i.key}": baseline=${i.baseline} current=${i.current} diff(red=changed)=${i.diff}`,
          ),
        ]
      : [];
    data = await runCli([INSTRUCTIONS, "", text, ...imageLines].join("\n"), monitorFolder);
  } else {
    data = await runApi(text, images);
  }

  return {
    provider,
    model: provider === "cli" ? CLI_MODEL : API_MODEL,
    verdict: data.verdict ?? "review",
    headline: data.headline ?? "",
    summary: data.summary ?? "",
    findings: Array.isArray(data.findings) ? data.findings.slice(0, 30) : [],
    generatedAt: new Date().toISOString(),
  };
}
