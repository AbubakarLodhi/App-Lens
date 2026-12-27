import { mkdir, writeFile, readdir, unlink } from "fs/promises";
import { join, basename } from "path";
import { fileURLToPath } from "url";
import { dirname } from "path";
import { adbInstall, adbShell, getReadyDevice, takeScreenshotPng, adbVersion, listDevices } from "./adb.js";
import { parseApkInfo } from "./apkInfo.js";
import { getIosEnvironment } from "./iosAutomation.js";
import { createMobileJob, getMobileJob, pushJobStep } from "./jobs.js";
import {
  dumpUiHierarchy,
  findLoginButton,
  findPasswordField,
  findUsernameField,
  summarizeScreen,
  tapNode,
  typeText,
  pressKey,
} from "./uiAutomator.js";

export { getMobileJob };

const __dirname = dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = join(__dirname, "../../uploads/apk");
const RESULT_DIR = join(__dirname, "../../uploads/mobile-results");

export async function ensureMobileDirs() {
  await mkdir(UPLOAD_DIR, { recursive: true });
  await mkdir(RESULT_DIR, { recursive: true });
}

export function getUploadDir() {
  return UPLOAD_DIR;
}

async function getAndroidEnvironment() {
  const adb = await adbVersion();
  let devices = [];
  let devicesError = null;
  if (adb.ok) {
    try {
      devices = (await listDevices()).map((d) => ({ ...d, platform: "android" }));
    } catch (err) {
      devicesError = err instanceof Error ? err.message : String(err);
    }
  }

  const ready = devices.filter((d) => d.state === "device");
  return {
    adb,
    devices,
    readyDeviceCount: ready.length,
    ready,
    canAutomate: adb.ok && ready.length > 0,
    setupHints: buildAndroidHints(adb.ok, ready.length),
    devicesError,
  };
}

function buildAndroidHints(adbOk, readyCount) {
  const hints = [];
  if (!adbOk) {
    hints.push("Install platform-tools: brew install --cask android-platform-tools");
  }
  if (readyCount === 0) {
    hints.push("Connect an Android phone with USB debugging enabled, or start an Android emulator");
    hints.push("Confirm with: adb devices (state must be \"device\")");
    hints.push("Android Studio → Device Manager → Create Virtual Device (recommended for local runs)");
  }
  return hints;
}

export async function getMobileEnvironment() {
  const [android, ios] = await Promise.all([getAndroidEnvironment(), getIosEnvironment()]);
  return {
    android,
    ios,
    // Back-compat for older clients
    adb: android.adb,
    devices: [...android.devices, ...ios.devices],
    readyDeviceCount: android.readyDeviceCount + ios.readyDeviceCount,
    ready: [...android.ready, ...ios.ready],
    canAutomate: android.canAutomate || ios.canAutomate,
    setupHints: [...android.setupHints, ...ios.setupHints],
    devicesError: android.devicesError || ios.devicesError,
  };
}

async function saveScreenshot(job, deviceId, label) {
  const png = await takeScreenshotPng(deviceId);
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

async function launchApp(deviceId, packageName, activity) {
  if (activity) {
    const component = activity.includes("/") ? activity : `${packageName}/${activity}`;
    try {
      await adbShell(
        deviceId,
        `am start -n ${component}`,
        { timeoutMs: 20_000 },
      );
      return;
    } catch {
      /* fall through */
    }
  }

  await adbShell(
    deviceId,
    `monkey -p ${packageName} -c android.intent.category.LAUNCHER 1`,
    { timeoutMs: 20_000 },
  );
}

async function attemptLogin(job, deviceId, auth) {
  if (!auth?.username && !auth?.password) return { attempted: false };

  pushJobStep(job, "Looking for login fields…");
  await new Promise((r) => setTimeout(r, 1500));
  let nodes = await dumpUiHierarchy(deviceId);
  let password = findPasswordField(nodes);
  let username = findUsernameField(nodes, password);
  let button = findLoginButton(nodes);

  // Scroll once if nothing found
  if (!password && !username) {
    await adbShell(deviceId, "input swipe 500 1400 500 400 400", { timeoutMs: 10_000 });
    await new Promise((r) => setTimeout(r, 800));
    nodes = await dumpUiHierarchy(deviceId);
    password = findPasswordField(nodes);
    username = findUsernameField(nodes, password);
    button = findLoginButton(nodes);
  }

  if (!username && !password) {
    pushJobStep(job, "No login fields detected on the current screen.");
    return { attempted: false, reason: "no-fields" };
  }

  if (username && auth.username) {
    pushJobStep(job, `Filling username field (${username.resourceId || username.className})…`);
    await tapNode(deviceId, username);
    await new Promise((r) => setTimeout(r, 300));
    await typeText(deviceId, auth.username);
  }

  if (password && auth.password) {
    pushJobStep(job, "Filling password field…");
    await tapNode(deviceId, password);
    await new Promise((r) => setTimeout(r, 300));
    await typeText(deviceId, auth.password);
  }

  await saveScreenshot(job, deviceId, "before-login-submit");

  if (button) {
    pushJobStep(job, `Tapping login control: "${button.text || button.contentDesc || "button"}"…`);
    await tapNode(deviceId, button);
  } else {
    pushJobStep(job, "No login button found — pressing Enter.");
    await pressKey(deviceId, 66);
  }

  await new Promise((r) => setTimeout(r, 2500));
  await saveScreenshot(job, deviceId, "after-login");
  return { attempted: true, hadUsername: !!username, hadPassword: !!password, hadButton: !!button };
}

async function exploreScreens(job, deviceId, maxScreens = 5) {
  const visited = new Set();
  for (let i = 0; i < maxScreens; i++) {
    const nodes = await dumpUiHierarchy(deviceId);
    const summary = summarizeScreen(nodes);
    const signature = summary.textSamples.slice(0, 8).join("|");
    if (visited.has(signature)) break;
    visited.add(signature);

    pushJobStep(job, `Screen ${i + 1}: ${summary.inputCount} inputs, ${summary.buttonCount} buttons`);
    await saveScreenshot(job, deviceId, `screen-${i + 1}`);
    job.screens.push({
      index: i + 1,
      ...summary,
    });

    // Tap a promising navigation-looking control (avoid login again)
    const nav = nodes.find((n) => {
      if (!n.clickable) return false;
      const h = `${n.text} ${n.contentDesc}`.toLowerCase();
      if (!h.trim()) return false;
      if (/log\s*out|sign\s*out|close|cancel|back/.test(h)) return false;
      if (/home|menu|profile|settings|search|next|continue|explore|start/.test(h)) return true;
      return n.className.includes("Button") && n.text.length > 0 && n.text.length < 24;
    });

    if (!nav) break;
    pushJobStep(job, `Navigating via "${nav.text || nav.contentDesc}"…`);
    await tapNode(deviceId, nav);
    await new Promise((r) => setTimeout(r, 1500));
  }
}

/**
 * @param {{ apkPath: string, deviceId?: string, auth?: { username?: string, password?: string }, explore?: boolean }} options
 */
export async function startApkAutomation(options) {
  await ensureMobileDirs();
  const apkInfo = await parseApkInfo(options.apkPath);
  const job = createMobileJob({
    platform: "android",
    apkPath: options.apkPath,
    apkFileName: basename(options.apkPath),
    packageName: apkInfo.packageName,
    appLabel: apkInfo.label,
    versionName: apkInfo.versionName,
    launchableActivity: apkInfo.launchableActivity,
  });

  // Run async
  runApkJob(job, options).catch(() => {
    /* errors recorded on job */
  });

  return job;
}

async function runApkJob(job, options) {
  job.status = "running";
  job.updatedAt = new Date().toISOString();

  try {
    pushJobStep(job, `Parsed APK: ${apkLabel(job)} (${job.packageName})`);
    const device = await getReadyDevice(options.deviceId);
    job.deviceId = device.id;
    job.deviceModel = device.model;
    pushJobStep(job, `Using device ${device.id}${device.model ? ` (${device.model})` : ""}`);

    pushJobStep(job, "Installing APK…");
    await adbInstall(device.id, options.apkPath);
    pushJobStep(job, "Install complete");

    pushJobStep(job, "Launching app…");
    await launchApp(device.id, job.packageName, job.launchableActivity);
    await new Promise((r) => setTimeout(r, 2500));
    await saveScreenshot(job, device.id, "launch");

    const login = await attemptLogin(job, device.id, options.auth);
    job.login = login;

    if (options.explore !== false) {
      pushJobStep(job, "Exploring app screens…");
      await exploreScreens(job, device.id, Math.min(8, Number(options.maxScreens) || 5));
    }

    job.status = "done";
    job.result = {
      platform: "android",
      packageName: job.packageName,
      appLabel: job.appLabel,
      versionName: job.versionName,
      deviceId: job.deviceId,
      screenCount: job.screens.length,
      screenshotCount: job.screenshots.length,
      loginAttempted: !!login?.attempted,
    };
    pushJobStep(job, "APK automation finished");
  } catch (err) {
    job.status = "error";
    job.error = err instanceof Error ? err.message : String(err);
    pushJobStep(job, `Error: ${job.error}`);
  } finally {
    job.updatedAt = new Date().toISOString();
  }
}

function apkLabel(job) {
  return job.appLabel || job.apkFileName || job.packageName;
}

export async function listUploadedApks() {
  await ensureMobileDirs();
  const files = await readdir(UPLOAD_DIR);
  const apks = [];
  for (const file of files) {
    if (!file.toLowerCase().endsWith(".apk")) continue;
    const full = join(UPLOAD_DIR, file);
    try {
      const info = await parseApkInfo(full);
      apks.push({ fileName: file, path: full, platform: "android", ...info });
    } catch {
      apks.push({ fileName: file, path: full, platform: "android", packageName: "unknown" });
    }
  }
  return apks;
}

export async function deleteUploadedApk(fileName) {
  const safe = basename(fileName);
  if (!safe.toLowerCase().endsWith(".apk")) {
    throw new Error("Invalid APK file name.");
  }
  await unlink(join(UPLOAD_DIR, safe));
}
