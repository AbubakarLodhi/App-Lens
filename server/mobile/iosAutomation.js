import { mkdir, writeFile, readdir, unlink } from "fs/promises";
import { basename, dirname, join } from "path";
import { fileURLToPath } from "url";
import { prepareIosApp, parseIosAppInfo } from "./iosAppInfo.js";
import {
  getReadySimulator,
  installApp,
  launchApp,
  listSimulators,
  simctlAvailable,
  takeSimulatorScreenshot,
} from "./iosSimctl.js";
import {
  describeUi,
  findIosLoginButton,
  findIosPasswordField,
  findIosUsernameField,
  idbAvailable,
  idbTap,
  idbText,
  summarizeIosNodes,
  typeViaSimulatorKeystrokes,
} from "./iosUi.js";
import { createMobileJob, pushJobStep } from "./jobs.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = join(__dirname, "../../uploads/ios");
const RESULT_DIR = join(__dirname, "../../uploads/mobile-results");

export async function ensureIosDirs() {
  await mkdir(UPLOAD_DIR, { recursive: true });
  await mkdir(RESULT_DIR, { recursive: true });
}

export function getIosUploadDir() {
  return UPLOAD_DIR;
}

export async function getIosEnvironment() {
  const simctl = await simctlAvailable();
  const idb = await idbAvailable();
  let devices = [];
  let devicesError = null;

  if (simctl.ok) {
    try {
      devices = await listSimulators();
    } catch (err) {
      devicesError = err instanceof Error ? err.message : String(err);
    }
  }

  const ready = devices.filter((d) => d.state === "booted");
  const canAutomate = simctl.ok; // we can boot a simulator if any exist
  const hasSims = devices.length > 0;

  return {
    simctl,
    idb,
    devices,
    readyDeviceCount: ready.length,
    ready,
    canAutomate: canAutomate && hasSims,
    setupHints: buildIosHints(simctl, hasSims, ready.length, idb.ok),
    devicesError,
  };
}

function buildIosHints(simctl, hasSims, readyCount, idbOk) {
  const hints = [];
  if (!simctl.ok) {
    hints.push("Install full Xcode from the Mac App Store (Command Line Tools alone are not enough)");
    hints.push("Then run: sudo xcode-select -s /Applications/Xcode.app/Contents/Developer");
    hints.push("Open Xcode once to accept the license and install extra components");
  } else if (!hasSims) {
    hints.push("Xcode → Window → Devices and Simulators → Simulators → + to create an iPhone");
  } else if (readyCount === 0) {
    hints.push("No simulator booted yet — AppLens will try to boot one when you run automation");
  }
  if (simctl.ok && !idbOk) {
    hints.push(
      "Optional for better login tapping: brew tap facebook/fb && brew install idb-companion && pipx install fb-idb",
    );
  }
  hints.push("Upload a simulator .app as .zip, or an .ipa that contains Payload/*.app");
  return hints;
}

async function saveScreenshot(job, udid, label) {
  const png = await takeSimulatorScreenshot(udid);
  const file = `${job.id}_${job.screenshots.length + 1}_${label.replace(/\W+/g, "_")}.png`;
  const path = join(RESULT_DIR, file);
  await writeFile(path, png);
  const entry = {
    label,
    file,
    dataUrl: `data:image/png;base64,${png.toString("base64")}`,
  };
  job.screenshots.push(entry);
  return entry;
}

async function attemptIosLogin(job, udid, auth, useIdb) {
  if (!auth?.username && !auth?.password) return { attempted: false };

  pushJobStep(job, "Looking for iOS login fields…");
  await new Promise((r) => setTimeout(r, 1500));

  if (!useIdb) {
    pushJobStep(
      job,
      "idb not available — typing credentials via Simulator keystrokes (best-effort).",
    );
    if (auth.username) {
      await typeViaSimulatorKeystrokes(auth.username);
      await typeViaSimulatorKeystrokes("\t");
    }
    if (auth.password) {
      await typeViaSimulatorKeystrokes(auth.password);
    }
    await saveScreenshot(job, udid, "after-login-keystrokes");
    return { attempted: true, mode: "keystrokes" };
  }

  let nodes = await describeUi(udid);
  let password = findIosPasswordField(nodes);
  let username = findIosUsernameField(nodes, password);
  let button = findIosLoginButton(nodes);

  if (!username && !password) {
    pushJobStep(job, "No login fields detected on the current screen.");
    return { attempted: false, reason: "no-fields" };
  }

  if (username && auth.username) {
    pushJobStep(job, `Tapping username field (${username.title || username.type})…`);
    await idbTap(udid, username.cx, username.cy);
    await new Promise((r) => setTimeout(r, 200));
    await idbText(udid, auth.username);
  }

  if (password && auth.password) {
    pushJobStep(job, "Filling password field…");
    await idbTap(udid, password.cx, password.cy);
    await new Promise((r) => setTimeout(r, 200));
    await idbText(udid, auth.password);
  }

  await saveScreenshot(job, udid, "before-login-submit");

  if (button) {
    pushJobStep(job, `Tapping login control: "${button.title || button.type}"…`);
    await idbTap(udid, button.cx, button.cy);
  }

  await new Promise((r) => setTimeout(r, 2500));
  await saveScreenshot(job, udid, "after-login");
  return {
    attempted: true,
    mode: "idb",
    hadUsername: !!username,
    hadPassword: !!password,
    hadButton: !!button,
  };
}

async function exploreIosScreens(job, udid, useIdb, maxScreens = 5) {
  if (!useIdb) {
    pushJobStep(job, "Skipping UI explore (install idb for deeper iOS UI walks).");
    await saveScreenshot(job, udid, "screen-1");
    job.screens.push({
      index: 1,
      textSamples: [],
      buttonCount: 0,
      inputCount: 0,
    });
    return;
  }

  const visited = new Set();
  for (let i = 0; i < maxScreens; i++) {
    const nodes = await describeUi(udid);
    const summary = summarizeIosNodes(nodes);
    const signature = summary.textSamples.slice(0, 8).join("|");
    if (visited.has(signature)) break;
    visited.add(signature);

    pushJobStep(job, `Screen ${i + 1}: ${summary.inputCount} inputs, ${summary.buttonCount} buttons`);
    await saveScreenshot(job, udid, `screen-${i + 1}`);
    job.screens.push({ index: i + 1, ...summary });

    const nav = nodes.find((n) => {
      const h = `${n.title} ${n.value}`.toLowerCase();
      if (!h.trim()) return false;
      if (/log\s*out|sign\s*out|cancel|close|back/.test(h)) return false;
      if (/home|menu|profile|settings|search|next|continue|explore|start/.test(h)) return true;
      return /button/i.test(n.type) && (n.title || "").length > 0 && (n.title || "").length < 24;
    });

    if (!nav) break;
    pushJobStep(job, `Navigating via "${nav.title || nav.type}"…`);
    await idbTap(udid, nav.cx, nav.cy);
    await new Promise((r) => setTimeout(r, 1500));
  }
}

/**
 * @param {{ filePath: string, deviceId?: string, auth?: { username?: string, password?: string }, explore?: boolean, maxScreens?: number }} options
 */
export async function startIosAutomation(options) {
  await ensureIosDirs();
  const info = await parseIosAppInfo(options.filePath);
  const job = createMobileJob({
    platform: "ios",
    apkPath: options.filePath,
    apkFileName: basename(options.filePath),
    packageName: info.bundleId,
    appLabel: info.label,
    versionName: info.versionName,
  });

  runIosJob(job, options).catch(() => {});
  return job;
}

async function runIosJob(job, options) {
  job.status = "running";
  job.updatedAt = new Date().toISOString();

  try {
    pushJobStep(job, `Prepared iOS app: ${job.appLabel} (${job.packageName})`);
    const idb = await idbAvailable();
    const device = await getReadySimulator(options.deviceId);
    job.deviceId = device.id;
    job.deviceModel = device.name || device.model;
    pushJobStep(job, `Using simulator ${device.name || device.id} (${device.id})`);

    const prepared = await prepareIosApp(options.filePath);
    pushJobStep(job, "Installing app on simulator…");
    await installApp(device.id, prepared.appPath);
    pushJobStep(job, "Install complete");

    pushJobStep(job, "Launching app…");
    await launchApp(device.id, prepared.bundleId);
    await new Promise((r) => setTimeout(r, 2500));
    await saveScreenshot(job, device.id, "launch");

    const login = await attemptIosLogin(job, device.id, options.auth, idb.ok);
    job.login = login;

    if (options.explore !== false) {
      pushJobStep(job, "Exploring app screens…");
      await exploreIosScreens(
        job,
        device.id,
        idb.ok,
        Math.min(8, Number(options.maxScreens) || 5),
      );
    }

    job.status = "done";
    job.result = {
      platform: "ios",
      packageName: job.packageName,
      appLabel: job.appLabel,
      versionName: job.versionName,
      deviceId: job.deviceId,
      screenCount: job.screens.length,
      screenshotCount: job.screenshots.length,
      loginAttempted: !!login?.attempted,
      idb: idb.ok,
    };
    pushJobStep(job, "iOS automation finished");
  } catch (err) {
    job.status = "error";
    job.error = err instanceof Error ? err.message : String(err);
    pushJobStep(job, `Error: ${job.error}`);
  } finally {
    job.updatedAt = new Date().toISOString();
  }
}

export async function listUploadedIosApps() {
  await ensureIosDirs();
  const files = await readdir(UPLOAD_DIR);
  const apps = [];
  for (const file of files) {
    const lower = file.toLowerCase();
    if (!lower.endsWith(".ipa") && !lower.endsWith(".zip")) continue;
    const full = join(UPLOAD_DIR, file);
    try {
      const info = await parseIosAppInfo(full);
      apps.push({
        fileName: file,
        path: full,
        platform: "ios",
        packageName: info.packageName,
        label: info.label,
        versionName: info.versionName,
        versionCode: info.versionCode,
        bundleId: info.bundleId,
      });
    } catch {
      apps.push({
        fileName: file,
        path: full,
        platform: "ios",
        packageName: "unknown",
        label: file,
      });
    }
  }
  return apps;
}

export async function deleteUploadedIosApp(fileName) {
  const safe = basename(fileName);
  const lower = safe.toLowerCase();
  if (!lower.endsWith(".ipa") && !lower.endsWith(".zip")) {
    throw new Error("Invalid iOS app file name.");
  }
  await unlink(join(UPLOAD_DIR, safe));
}
