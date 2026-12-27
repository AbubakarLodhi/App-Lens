import { writeFile, unlink, mkdir } from "fs/promises";
import { join } from "path";
import { tmpdir } from "os";
import { adbShell, runAdb } from "./adb.js";

/**
 * Parse bounds like [0,0][1080,240]
 * @param {string} bounds
 */
export function parseBounds(bounds) {
  if (!bounds) return null;
  const match = String(bounds).match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!match) return null;
  const x1 = Number(match[1]);
  const y1 = Number(match[2]);
  const x2 = Number(match[3]);
  const y2 = Number(match[4]);
  return {
    x1,
    y1,
    x2,
    y2,
    cx: Math.round((x1 + x2) / 2),
    cy: Math.round((y1 + y2) / 2),
    width: x2 - x1,
    height: y2 - y1,
  };
}

/**
 * @param {string} xml
 */
export function parseUiNodes(xml) {
  const nodes = [];
  const re = /<node\b([^>]*)\/?>/g;
  let match;
  while ((match = re.exec(xml))) {
    const attrs = match[1];
    const get = (name) => {
      const m = attrs.match(new RegExp(`${name}="([^"]*)"`));
      return m ? m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<") : "";
    };
    const bounds = parseBounds(get("bounds"));
    if (!bounds) continue;
    nodes.push({
      text: get("text"),
      contentDesc: get("content-desc"),
      resourceId: get("resource-id"),
      className: get("class"),
      packageName: get("package"),
      clickable: get("clickable") === "true",
      enabled: get("enabled") !== "false",
      focusable: get("focusable") === "true",
      password: get("password") === "true",
      checkable: get("checkable") === "true",
      checked: get("checked") === "true",
      bounds,
    });
  }
  return nodes;
}

export async function dumpUiHierarchy(deviceId) {
  const remote = "/sdcard/applens_window_dump.xml";
  const local = join(tmpdir(), `applens-ui-${Date.now()}.xml`);

  try {
    await adbShell(deviceId, `uiautomator dump ${remote}`, { timeoutMs: 20_000 });
  } catch {
    // Some devices need without path
    await adbShell(deviceId, "uiautomator dump", { timeoutMs: 20_000 });
  }

  try {
    await runAdb(["-s", deviceId, "pull", remote, local], { timeoutMs: 15_000 });
  } catch {
    // Fallback: cat via shell (may truncate on some devices)
    const { stdout } = await adbShell(deviceId, `cat ${remote}`, { timeoutMs: 15_000 });
    await mkdir(tmpdir(), { recursive: true });
    await writeFile(local, stdout);
  }

  const { readFile } = await import("fs/promises");
  const xml = await readFile(local, "utf8");
  try {
    await unlink(local);
  } catch {
    /* ignore */
  }
  try {
    await adbShell(deviceId, `rm ${remote}`, { timeoutMs: 5_000 });
  } catch {
    /* ignore */
  }

  return parseUiNodes(xml);
}

export async function tap(deviceId, x, y) {
  await adbShell(deviceId, `input tap ${x} ${y}`, { timeoutMs: 10_000 });
}

export async function pressKey(deviceId, keycode) {
  await adbShell(deviceId, `input keyevent ${keycode}`, { timeoutMs: 10_000 });
}

/** Escape text for `adb shell input text` (spaces → %s). */
export function escapeAdbInputText(text) {
  return String(text)
    .replace(/\\/g, "\\\\")
    .replace(/ /g, "%s")
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\"')
    .replace(/&/g, "\\&")
    .replace(/</g, "\\<")
    .replace(/>/g, "\\>")
    .replace(/\|/g, "\\|")
    .replace(/;/g, "\\;")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/\$/g, "\\$");
}

export async function typeText(deviceId, text) {
  const value = String(text ?? "");
  if (!value) return;

  // Clear existing text roughly (select-all is flaky; repeated deletes help empty fields)
  for (let i = 0; i < 24; i++) {
    await pressKey(deviceId, 67); // KEYCODE_DEL
  }

  // Chunk to avoid shell arg limits
  const chunkSize = 40;
  for (let i = 0; i < value.length; i += chunkSize) {
    const chunk = value.slice(i, i + chunkSize);
    const escaped = escapeAdbInputText(chunk);
    await adbShell(deviceId, `input text "${escaped}"`, { timeoutMs: 15_000 });
  }
}

export async function tapNode(deviceId, node) {
  await tap(deviceId, node.bounds.cx, node.bounds.cy);
}

function haystack(node) {
  return `${node.text} ${node.contentDesc} ${node.resourceId}`.toLowerCase();
}

export function findPasswordField(nodes) {
  return (
    nodes.find((n) => n.password && n.className.includes("EditText")) ||
    nodes.find((n) => /password|passwd|pwd/.test(haystack(n)) && n.className.includes("EditText"))
  );
}

export function findUsernameField(nodes, passwordNode) {
  const edits = nodes.filter(
    (n) => n.className.includes("EditText") && n !== passwordNode && !n.password,
  );
  const preferred = edits.find((n) =>
    /user|email|login|phone|mobile|account|id/.test(haystack(n)),
  );
  return preferred || edits[0];
}

export function findLoginButton(nodes) {
  const candidates = nodes.filter((n) => n.clickable || n.className.includes("Button"));
  const scored = candidates
    .map((n) => {
      const h = haystack(n);
      let score = 0;
      if (/^(log\s*in|sign\s*in|sign\s*up|continue|submit|next|get started)$/i.test(n.text.trim()))
        score += 5;
      if (/log\s*in|sign\s*in|submit|continue|signin|login/.test(h)) score += 3;
      if (n.className.includes("Button")) score += 1;
      return { n, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored[0]?.n;
}

export function summarizeScreen(nodes) {
  const texts = nodes
    .map((n) => n.text || n.contentDesc)
    .filter(Boolean)
    .slice(0, 40);
  const buttons = nodes.filter(
    (n) => n.clickable && (n.className.includes("Button") || n.text || n.contentDesc),
  );
  const inputs = nodes.filter((n) => n.className.includes("EditText"));
  return {
    textSamples: texts,
    buttonCount: buttons.length,
    inputCount: inputs.length,
    clickableCount: nodes.filter((n) => n.clickable).length,
  };
}
