import { spawn } from "child_process";
import { existsSync } from "fs";
import { homedir } from "os";
import { join } from "path";

const ADB_CANDIDATES = [
  process.env.ADB_PATH,
  "adb",
  "/usr/local/bin/adb",
  "/opt/homebrew/bin/adb",
  join(homedir(), "Library/Android/sdk/platform-tools/adb"),
  join(homedir(), "Android/Sdk/platform-tools/adb"),
].filter(Boolean);

let cachedAdb = null;

export function resolveAdbPath() {
  if (cachedAdb) return cachedAdb;
  for (const candidate of ADB_CANDIDATES) {
    if (candidate === "adb") {
      cachedAdb = "adb";
      return cachedAdb;
    }
    if (existsSync(candidate)) {
      cachedAdb = candidate;
      return cachedAdb;
    }
  }
  cachedAdb = "adb";
  return cachedAdb;
}

/**
 * @param {string[]} args
 * @param {{ timeoutMs?: number, input?: Buffer | string }} [opts]
 */
export function runAdb(args, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const adb = resolveAdbPath();

  return new Promise((resolve, reject) => {
    const child = spawn(adb, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env },
    });

    const chunks = [];
    const errChunks = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(new Error(`adb ${args.join(" ")} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on("data", (d) => chunks.push(d));
    child.stderr.on("data", (d) => errChunks.push(d));

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err.code === "ENOENT") {
        reject(
          new Error(
            "adb not found. Install Android platform-tools (e.g. brew install --cask android-platform-tools).",
          ),
        );
        return;
      }
      reject(err);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stdout = Buffer.concat(chunks);
      const stderr = Buffer.concat(errChunks).toString("utf8").trim();
      if (code !== 0) {
        reject(
          new Error(
            stderr || `adb ${args.join(" ")} exited with code ${code ?? "unknown"}`,
          ),
        );
        return;
      }
      resolve({ stdout, stderr, code });
    });

    if (opts.input != null) {
      child.stdin.end(opts.input);
    } else {
      child.stdin.end();
    }
  });
}

export async function adbVersion() {
  try {
    const { stdout } = await runAdb(["version"], { timeoutMs: 10_000 });
    const text = stdout.toString("utf8");
    const match = text.match(/Android Debug Bridge version\s+([\d.]+)/i);
    return { ok: true, version: match?.[1] ?? text.split("\n")[0]?.trim() ?? "unknown", path: resolveAdbPath() };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), path: resolveAdbPath() };
  }
}

/**
 * @returns {Promise<Array<{ id: string, state: string, model?: string, product?: string, transport?: string }>>}
 */
export async function listDevices() {
  const { stdout } = await runAdb(["devices", "-l"], { timeoutMs: 15_000 });
  const lines = stdout.toString("utf8").split("\n").slice(1);
  const devices = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    const id = parts[0];
    const state = parts[1] || "unknown";
    if (!id || id === "List") continue;

    const meta = {};
    for (const part of parts.slice(2)) {
      const eq = part.indexOf(":");
      if (eq > 0) meta[part.slice(0, eq)] = part.slice(eq + 1);
    }

    devices.push({
      id,
      state,
      model: meta.model,
      product: meta.product,
      transport: meta.transport_id,
    });
  }

  return devices;
}

export async function getReadyDevice(preferredId) {
  const devices = await listDevices();
  const ready = devices.filter((d) => d.state === "device");
  if (preferredId) {
    const match = ready.find((d) => d.id === preferredId);
    if (!match) {
      throw new Error(
        ready.length
          ? `Device "${preferredId}" is not ready. Connected: ${ready.map((d) => d.id).join(", ")}`
          : `Device "${preferredId}" not found. Connect a device or start an emulator, then enable USB debugging.`,
      );
    }
    return match;
  }
  if (!ready.length) {
    throw new Error(
      "No Android device/emulator ready. Connect a phone with USB debugging, or start an Android emulator, then run: adb devices",
    );
  }
  return ready[0];
}

export async function adbShell(deviceId, command, opts = {}) {
  return runAdb(["-s", deviceId, "shell", command], opts);
}

export async function adbInstall(deviceId, apkPath) {
  return runAdb(["-s", deviceId, "install", "-r", "-t", apkPath], { timeoutMs: 180_000 });
}

export async function takeScreenshotPng(deviceId) {
  const { stdout } = await runAdb(["-s", deviceId, "exec-out", "screencap", "-p"], {
    timeoutMs: 30_000,
  });
  return stdout;
}
