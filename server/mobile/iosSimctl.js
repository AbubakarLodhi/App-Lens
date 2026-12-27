import { spawn } from "child_process";
import { existsSync } from "fs";

const XCODE_APP = "/Applications/Xcode.app";

export function hasFullXcode() {
  return existsSync(XCODE_APP) || existsSync("/Applications/Xcode-beta.app");
}

/**
 * @param {string[]} args args after `xcrun simctl`
 * @param {{ timeoutMs?: number, input?: string | Buffer }} [opts]
 */
export function runSimctl(args, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 60_000;
  return new Promise((resolve, reject) => {
    const child = spawn("xcrun", ["simctl", ...args], {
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
      reject(new Error(`simctl ${args.join(" ")} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on("data", (d) => chunks.push(d));
    child.stderr.on("data", (d) => errChunks.push(d));

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        new Error(
          err.code === "ENOENT"
            ? "xcrun not found. Install Xcode from the Mac App Store."
            : err.message,
        ),
      );
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stdout = Buffer.concat(chunks);
      const stderr = Buffer.concat(errChunks).toString("utf8").trim();
      if (code !== 0) {
        const msg = stderr || stdout.toString("utf8") || `simctl exited ${code}`;
        if (/unable to find utility "simctl"/i.test(msg) || /xcode-select/i.test(msg)) {
          reject(
            new Error(
              "iOS Simulator tools unavailable. Install full Xcode (not only Command Line Tools), then run: sudo xcode-select -s /Applications/Xcode.app/Contents/Developer",
            ),
          );
          return;
        }
        reject(new Error(msg));
        return;
      }
      resolve({ stdout, stderr, code });
    });

    if (opts.input != null) child.stdin.end(opts.input);
    else child.stdin.end();
  });
}

export async function simctlAvailable() {
  try {
    await runSimctl(["help"], { timeoutMs: 10_000 });
    return { ok: true, hasXcodeApp: hasFullXcode() };
  } catch (err) {
    return {
      ok: false,
      hasXcodeApp: hasFullXcode(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * @returns {Promise<Array<{ id: string, name: string, state: string, runtime?: string, platform: 'ios' }>>}
 */
export async function listSimulators() {
  const { stdout } = await runSimctl(["list", "devices", "-j"], { timeoutMs: 20_000 });
  const data = JSON.parse(stdout.toString("utf8"));
  const devices = [];

  for (const [runtime, list] of Object.entries(data.devices || {})) {
    if (!Array.isArray(list)) continue;
    if (!/iOS|iphoneos|ios/i.test(runtime) && !runtime.includes("SimRuntime.iOS")) continue;
    for (const d of list) {
      if (d.isAvailable === false) continue;
      devices.push({
        id: d.udid,
        name: d.name,
        state: String(d.state || "").toLowerCase(), // Booted | Shutdown
        runtime,
        model: d.name,
        platform: "ios",
      });
    }
  }

  return devices;
}

export async function getReadySimulator(preferredId) {
  const devices = await listSimulators();
  let ready = devices.filter((d) => d.state === "booted");

  if (preferredId) {
    const match = devices.find((d) => d.id === preferredId);
    if (!match) {
      throw new Error(`Simulator "${preferredId}" not found.`);
    }
    if (match.state !== "booted") {
      await bootSimulator(match.id);
      ready = await listSimulators().then((all) => all.filter((d) => d.state === "booted"));
    }
    const booted = ready.find((d) => d.id === preferredId) || match;
    return { ...booted, state: "booted" };
  }

  if (!ready.length) {
    const candidate =
      devices.find((d) => /iPhone/i.test(d.name)) ||
      devices.find((d) => d.state === "shutdown") ||
      devices[0];
    if (!candidate) {
      throw new Error(
        "No iOS simulators found. Install Xcode → Window → Devices and Simulators → create an iPhone simulator.",
      );
    }
    await bootSimulator(candidate.id);
    return { ...candidate, state: "booted" };
  }

  return ready[0];
}

export async function bootSimulator(udid) {
  try {
    await runSimctl(["boot", udid], { timeoutMs: 120_000 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/already booted/i.test(msg)) throw err;
  }
  // Open Simulator.app so UI automation / screenshots are reliable
  spawn("open", ["-a", "Simulator"], { stdio: "ignore", detached: true }).unref();
  await waitForBoot(udid);
}

async function waitForBoot(udid, timeoutMs = 120_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const devices = await listSimulators();
    const d = devices.find((x) => x.id === udid);
    if (d?.state === "booted") {
      try {
        await runSimctl(["bootstatus", udid, "-b"], { timeoutMs: 60_000 });
      } catch {
        /* older Xcode may lack bootstatus */
      }
      return;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Simulator ${udid} did not finish booting in time.`);
}

export async function installApp(udid, appPath) {
  await runSimctl(["install", udid, appPath], { timeoutMs: 180_000 });
}

export async function launchApp(udid, bundleId) {
  await runSimctl(["launch", udid, bundleId], { timeoutMs: 30_000 });
}

export async function terminateApp(udid, bundleId) {
  try {
    await runSimctl(["terminate", udid, bundleId], { timeoutMs: 15_000 });
  } catch {
    /* ignore if not running */
  }
}

export async function takeSimulatorScreenshot(udid) {
  const { mkdtemp, readFile, unlink } = await import("fs/promises");
  const { join } = await import("path");
  const { tmpdir } = await import("os");
  const dir = await mkdtemp(join(tmpdir(), "applens-ios-"));
  const file = join(dir, "shot.png");
  await runSimctl(["io", udid, "screenshot", file], { timeoutMs: 30_000 });
  const png = await readFile(file);
  try {
    await unlink(file);
  } catch {
    /* ignore */
  }
  return png;
}

export async function openUrl(udid, url) {
  await runSimctl(["openurl", udid, url], { timeoutMs: 15_000 });
}
