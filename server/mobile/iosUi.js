import { spawn } from "child_process";

function run(cmd, args, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], env: process.env });
    const out = [];
    const err = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(new Error(`${cmd} timed out`));
    }, timeoutMs);
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => err.push(d));
    child.on("error", (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stdout = Buffer.concat(out).toString("utf8");
      const stderr = Buffer.concat(err).toString("utf8");
      if (code !== 0) {
        reject(new Error(stderr || stdout || `${cmd} failed`));
        return;
      }
      resolve(stdout);
    });
  });
}

export async function idbAvailable() {
  try {
    await run("idb", ["--help"], { timeoutMs: 8_000 });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Flatten idb ui describe-all JSON into simple nodes.
 * @param {string} udid
 */
export async function describeUi(udid) {
  const raw = await run("idb", ["ui", "describe-all", "--udid", udid, "--json"], {
    timeoutMs: 25_000,
  });
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // sometimes newline-delimited
    parsed = raw
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  }

  const list = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  const nodes = [];

  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    const frame = node.frame || node.rect || {};
    const x = Number(frame.x ?? frame.left ?? 0);
    const y = Number(frame.y ?? frame.top ?? 0);
    const w = Number(frame.width ?? 0);
    const h = Number(frame.height ?? 0);
    nodes.push({
      type: node.type || node.class || "",
      value: node.value || "",
      title: node.title || node.label || node.name || "",
      placeholder: node.placeholder || "",
      axId: node.AXUniqueId || node.uniqueId || "",
      enabled: node.enabled !== false,
      x,
      y,
      width: w,
      height: h,
      cx: Math.round(x + w / 2),
      cy: Math.round(y + h / 2),
    });
    const kids = node.children || node.subelements || [];
    if (Array.isArray(kids)) kids.forEach(walk);
  };

  list.forEach(walk);
  return nodes;
}

export async function idbTap(udid, x, y) {
  await run("idb", ["ui", "tap", "--udid", udid, String(x), String(y)], { timeoutMs: 15_000 });
}

export async function idbText(udid, text) {
  await run("idb", ["ui", "text", "--udid", udid, String(text)], { timeoutMs: 20_000 });
}

function haystack(n) {
  return `${n.title} ${n.value} ${n.placeholder} ${n.axId} ${n.type}`.toLowerCase();
}

export function findIosPasswordField(nodes) {
  return (
    nodes.find((n) => /secure|password/i.test(n.type) || /password|passwd|pwd/.test(haystack(n))) ||
    null
  );
}

export function findIosUsernameField(nodes, passwordNode) {
  const fields = nodes.filter(
    (n) =>
      n !== passwordNode &&
      (/textfield|text field|searchfield/i.test(n.type) ||
        /user|email|login|phone|account/.test(haystack(n))),
  );
  return (
    fields.find((n) => /user|email|login|phone|account/.test(haystack(n))) ||
    nodes.find(
      (n) => n !== passwordNode && /textfield|text field/i.test(n.type) && !/secure/i.test(n.type),
    ) ||
    null
  );
}

export function findIosLoginButton(nodes) {
  const scored = nodes
    .map((n) => {
      const h = haystack(n);
      let score = 0;
      if (/^(log\s*in|sign\s*in|continue|submit|next)$/i.test((n.title || "").trim())) score += 5;
      if (/log\s*in|sign\s*in|submit|continue/.test(h)) score += 3;
      if (/button/i.test(n.type)) score += 1;
      return { n, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored[0]?.n || null;
}

/**
 * Fallback: type into frontmost Simulator via System Events (no UI element targeting).
 */
export async function typeViaSimulatorKeystrokes(text) {
  const escaped = String(text)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"');
  const script = `
tell application "Simulator" to activate
delay 0.4
tell application "System Events"
  keystroke "${escaped}"
end tell
`;
  await run("osascript", ["-e", script], { timeoutMs: 20_000 });
}

export async function tapViaAppleScriptApprox(x, y) {
  // Best-effort: click at Simulator window coordinates — unreliable across screens.
  const script = `
tell application "Simulator" to activate
delay 0.3
tell application "System Events"
  tell process "Simulator"
    click at {${Math.round(x)}, ${Math.round(y)}}
  end tell
end tell
`;
  try {
    await run("osascript", ["-e", script], { timeoutMs: 15_000 });
  } catch {
    /* ignore */
  }
}

export function summarizeIosNodes(nodes) {
  const texts = nodes
    .map((n) => n.title || n.value || n.placeholder)
    .filter(Boolean)
    .slice(0, 40);
  return {
    textSamples: texts,
    buttonCount: nodes.filter((n) => /button/i.test(n.type)).length,
    inputCount: nodes.filter((n) => /textfield|secure|search/i.test(n.type)).length,
    clickableCount: nodes.filter((n) => /button|cell|link/i.test(n.type)).length,
  };
}
