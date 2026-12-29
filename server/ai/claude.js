/**
 * Shared Claude access for AppLens features.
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
import fs from "fs";
import os from "os";

const CLI_BIN = process.env.CLAUDE_CLI_PATH || "claude";
export const CLI_MODEL = process.env.MONITOR_AI_CLI_MODEL || "sonnet";
export const API_MODEL = process.env.MONITOR_AI_MODEL || "claude-sonnet-5-6";
const DEFAULT_TIMEOUT_MS = 4 * 60_000;
const MAX_API_IMAGE_BYTES = 3_500_000;

export function aiProvider() {
  const setting = (process.env.MONITOR_AI_PROVIDER || "auto").toLowerCase();
  if (setting === "off") return "off";
  if (setting === "cli" || setting === "api") return setting;
  return process.env.ANTHROPIC_API_KEY ? "api" : "cli";
}

export function aiModel(provider = aiProvider()) {
  return provider === "cli" ? CLI_MODEL : API_MODEL;
}

export function parseJsonLoose(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const match = String(text).match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

function runCli({ prompt, schema, cwd, allowRead, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const args = ["-p", "--output-format", "json", "--model", CLI_MODEL, "--no-session-persistence"];
    if (schema) args.push("--json-schema", JSON.stringify(schema));
    if (allowRead) args.push("--allowedTools", "Read", "--add-dir", cwd);
    else args.push("--tools", "");
    const child = spawn(CLI_BIN, args, { cwd, env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("Claude CLI timed out."));
    }, timeoutMs);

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
      if (!envelope) return reject(new Error(stderr.trim() || "Claude CLI returned no output."));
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
      const data = schema ? envelope.structured_output ?? parseJsonLoose(envelope.result) : envelope.result;
      if (data == null) return reject(new Error("Could not parse Claude's answer."));
      resolve(data);
    });

    child.stdin.end(prompt);
  });
}

async function runApi({ system, prompt, schema, images, timeoutMs }) {
  const content = [{ type: "text", text: prompt }];
  for (const img of images) {
    if (!img.path || !fs.existsSync(img.path)) continue;
    const buf = fs.readFileSync(img.path);
    if (buf.length > MAX_API_IMAGE_BYTES) continue;
    content.push({ type: "text", text: `${img.label}:` });
    const mediaType = /\.jpe?g$/i.test(img.path) ? "image/jpeg" : /\.webp$/i.test(img.path) ? "image/webp" : "image/png";
    content.push({ type: "image", source: { type: "base64", media_type: mediaType, data: buf.toString("base64") } });
  }
  if (schema) {
    content.push({ type: "text", text: `Reply with only a JSON object matching this schema:\n${JSON.stringify(schema)}` });
  }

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
      // The system prompt repeats on every agent step: let the API cache it (applies once it is long enough).
      system: system ? [{ type: "text", text: system, cache_control: { type: "ephemeral" } }] : undefined,
      messages: [{ role: "user", content }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error?.message || `Anthropic API error ${res.status}`);
  const textOut = (body.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  if (!schema) return textOut;
  const data = parseJsonLoose(textOut);
  if (!data) throw new Error("Could not parse Claude's answer.");
  return data;
}

/**
 * Ask Claude a question. Returns parsed JSON when `schema` is given, else text.
 * images: [{ label, path }] — the CLI reads them with its Read tool, the API gets them inline.
 */
export async function askClaude({ system = "", prompt, schema = null, images = [], cwd, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const provider = aiProvider();
  if (provider === "off") throw new Error("AI is turned off (MONITOR_AI_PROVIDER=off).");

  if (provider === "cli") {
    const imageLines = images.length
      ? ["", "Images to inspect with the Read tool (absolute paths):", ...images.map((i) => `- ${i.label}: ${i.path}`)]
      : [];
    return runCli({
      prompt: [system, "", prompt, ...imageLines].join("\n"),
      schema,
      cwd: cwd || os.tmpdir(),
      allowRead: images.length > 0,
      timeoutMs,
    });
  }
  return runApi({ system, prompt, schema, images, timeoutMs });
}
