import AdmZip from "adm-zip";
import { spawn } from "child_process";
import { existsSync } from "fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { basename, dirname, extname, join } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTRACT_ROOT = join(__dirname, "../../uploads/ios-extract");

function run(cmd, args, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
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
      if (code !== 0) {
        reject(new Error(Buffer.concat(err).toString("utf8") || `${cmd} failed`));
        return;
      }
      resolve(Buffer.concat(out).toString("utf8"));
    });
  });
}

async function plistToJson(plistPath) {
  // Prefer plutil (macOS)
  try {
    const jsonText = await run("plutil", ["-convert", "json", "-o", "-", plistPath]);
    return JSON.parse(jsonText);
  } catch {
    // Fallback: python plistlib
    const script = `
import plistlib, json, sys
with open(sys.argv[1], "rb") as f:
    print(json.dumps(plistlib.load(f)))
`;
    const jsonText = await run("python3", ["-c", script, plistPath]);
    return JSON.parse(jsonText);
  }
}

async function findAppBundle(rootDir) {
  const queue = [rootDir];
  while (queue.length) {
    const dir = queue.shift();
    let entries = [];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = join(dir, ent.name);
      if (ent.isDirectory() && ent.name.endsWith(".app")) {
        return full;
      }
      if (ent.isDirectory() && ent.name !== "__MACOSX") {
        queue.push(full);
      }
    }
  }
  return null;
}

/**
 * Resolve an uploaded iOS artifact to a .app directory + Info.plist metadata.
 * Accepts: .ipa, .zip (containing .app), or a path that already is/extracts to .app
 * @param {string} uploadedPath
 */
export async function prepareIosApp(uploadedPath) {
  await mkdir(EXTRACT_ROOT, { recursive: true });
  const lower = uploadedPath.toLowerCase();
  const st = await stat(uploadedPath);

  let appPath = null;

  if (st.isDirectory() && uploadedPath.endsWith(".app")) {
    appPath = uploadedPath;
  } else if (lower.endsWith(".ipa") || lower.endsWith(".zip")) {
    const dest = await mkdtemp(join(EXTRACT_ROOT, "app-"));
    const zip = new AdmZip(uploadedPath);
    zip.extractAllTo(dest, true);
    appPath = await findAppBundle(dest);
    if (!appPath) {
      // Also check Payload explicitly
      const payload = join(dest, "Payload");
      if (existsSync(payload)) {
        appPath = await findAppBundle(payload);
      }
    }
    if (!appPath) {
      await rm(dest, { recursive: true, force: true }).catch(() => {});
      throw new Error(
        "No .app bundle found inside the upload. Use a simulator .app zipped, or an .ipa that contains Payload/*.app.",
      );
    }
  } else {
    throw new Error("iOS uploads must be .ipa or a .zip containing an .app bundle.");
  }

  const infoPlist = join(appPath, "Info.plist");
  if (!existsSync(infoPlist)) {
    throw new Error(`Info.plist missing in ${basename(appPath)}`);
  }

  const info = await plistToJson(infoPlist);
  const bundleId = info.CFBundleIdentifier;
  if (!bundleId) {
    throw new Error("CFBundleIdentifier missing in Info.plist.");
  }

  const label =
    (typeof info.CFBundleDisplayName === "string" && info.CFBundleDisplayName) ||
    (typeof info.CFBundleName === "string" && info.CFBundleName) ||
    bundleId;

  return {
    appPath,
    bundleId,
    packageName: bundleId,
    label,
    versionName: info.CFBundleShortVersionString || info.CFBundleVersion,
    versionCode: info.CFBundleVersion,
    platform: "ios",
    minimumOsVersion: info.MinimumOSVersion || info.LSRequiresIPhoneOS,
  };
}

/**
 * Quick metadata parse without keeping extract forever for listing.
 * @param {string} uploadedPath
 */
export async function parseIosAppInfo(uploadedPath) {
  const prepared = await prepareIosApp(uploadedPath);
  return {
    packageName: prepared.bundleId,
    bundleId: prepared.bundleId,
    label: prepared.label,
    versionName: prepared.versionName,
    versionCode: prepared.versionCode,
    platform: "ios",
    appPath: prepared.appPath,
  };
}

/** Write a tiny placeholder note file helper for tests */
export async function writeTextFile(path, text) {
  await writeFile(path, text, "utf8");
}
