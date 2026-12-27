import { Router } from "express";
import multer from "multer";
import { basename, extname, join } from "path";
import {
  deleteUploadedApk,
  ensureMobileDirs,
  getMobileEnvironment,
  getMobileJob,
  getUploadDir,
  listUploadedApks,
  startApkAutomation,
} from "../mobile/apkAutomation.js";
import { parseApkInfo } from "../mobile/apkInfo.js";
import {
  deleteUploadedIosApp,
  ensureIosDirs,
  getIosUploadDir,
  listUploadedIosApps,
  startIosAutomation,
} from "../mobile/iosAutomation.js";
import { parseIosAppInfo } from "../mobile/iosAppInfo.js";

const router = Router();

function detectPlatform(fileName = "") {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".apk")) return "android";
  if (lower.endsWith(".ipa") || lower.endsWith(".zip")) return "ios";
  return null;
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const platform = detectPlatform(file.originalname) || req.query.platform || "android";
    const prepare = platform === "ios" ? ensureIosDirs : ensureMobileDirs;
    const dir = platform === "ios" ? getIosUploadDir() : getUploadDir();
    prepare()
      .then(() => cb(null, dir))
      .catch((err) => cb(err));
  },
  filename: (_req, file, cb) => {
    const ext = extname(file.originalname).toLowerCase() || ".apk";
    const base = basename(file.originalname, extname(file.originalname))
      .replace(/[^\w.-]+/g, "_")
      .slice(0, 80);
    cb(null, `${Date.now()}_${base || "app"}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 400 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const lower = file.originalname.toLowerCase();
    const ok =
      lower.endsWith(".apk") ||
      lower.endsWith(".ipa") ||
      lower.endsWith(".zip") ||
      file.mimetype === "application/vnd.android.package-archive" ||
      file.mimetype === "application/octet-stream" ||
      file.mimetype === "application/zip" ||
      file.mimetype === "application/x-zip-compressed";
    if (!ok) {
      cb(new Error("Only .apk, .ipa, or .zip (containing .app) files are allowed."));
      return;
    }
    cb(null, true);
  },
});

router.get("/mobile/status", async (_req, res) => {
  try {
    const env = await getMobileEnvironment();
    res.json(env);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Status failed." });
  }
});

router.get("/mobile/apps", async (_req, res) => {
  try {
    const [apks, iosApps] = await Promise.all([listUploadedApks(), listUploadedIosApps()]);
    res.json({ apps: [...apks, ...iosApps] });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "List failed." });
  }
});

/** @deprecated prefer /mobile/apps */
router.get("/mobile/apks", async (_req, res) => {
  try {
    const [apks, iosApps] = await Promise.all([listUploadedApks(), listUploadedIosApps()]);
    res.json({ apks: [...apks, ...iosApps] });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "List failed." });
  }
});

router.post("/mobile/upload", (req, res) => {
  upload.single("apk")(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || "Upload failed." });
    }
    if (!req.file) {
      return res.status(400).json({ error: "Missing apk/app file field (form field name: apk)." });
    }
    return respondUpload(req, res);
  });
});

async function respondUpload(req, res) {
  const platform = detectPlatform(req.file.filename) || "android";
  try {
    if (platform === "ios") {
      const info = await parseIosAppInfo(req.file.path);
      return res.json({
        fileName: req.file.filename,
        originalName: req.file.originalname,
        size: req.file.size,
        path: req.file.path,
        platform: "ios",
        ...info,
      });
    }
    const info = await parseApkInfo(req.file.path);
    return res.json({
      fileName: req.file.filename,
      originalName: req.file.originalname,
      size: req.file.size,
      path: req.file.path,
      platform: "android",
      ...info,
    });
  } catch (parseErr) {
    return res.status(400).json({
      error: parseErr instanceof Error ? parseErr.message : "Could not parse app package.",
      fileName: req.file.filename,
      platform,
    });
  }
}

router.delete("/mobile/apks/:fileName", async (req, res) => {
  try {
    const fileName = basename(req.params.fileName);
    const platform = detectPlatform(fileName);
    if (platform === "ios") await deleteUploadedIosApp(fileName);
    else await deleteUploadedApk(fileName);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Delete failed." });
  }
});

router.delete("/mobile/apps/:fileName", async (req, res) => {
  try {
    const fileName = basename(req.params.fileName);
    const platform = detectPlatform(fileName);
    if (platform === "ios") await deleteUploadedIosApp(fileName);
    else await deleteUploadedApk(fileName);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Delete failed." });
  }
});

router.post("/mobile/run", async (req, res) => {
  try {
    const fileName = typeof req.body?.fileName === "string" ? basename(req.body.fileName) : "";
    const platform =
      req.body?.platform === "ios" || req.body?.platform === "android"
        ? req.body.platform
        : detectPlatform(fileName);

    if (!platform) {
      return res.status(400).json({ error: "Provide an uploaded .apk, .ipa, or .zip fileName." });
    }

    const auth =
      req.body?.auth && typeof req.body.auth === "object"
        ? {
            username: String(req.body.auth.username ?? ""),
            password: String(req.body.auth.password ?? ""),
          }
        : undefined;

    const common = {
      deviceId: typeof req.body?.deviceId === "string" ? req.body.deviceId : undefined,
      auth,
      explore: req.body?.explore !== false,
      maxScreens: req.body?.maxScreens,
    };

    if (platform === "ios") {
      const filePath = join(getIosUploadDir(), fileName);
      const job = await startIosAutomation({ filePath, ...common });
      return res.json({
        jobId: job.id,
        status: job.status,
        platform: "ios",
        packageName: job.packageName,
        appLabel: job.appLabel,
      });
    }

    const apkPath = join(getUploadDir(), fileName);
    const job = await startApkAutomation({ apkPath, ...common });
    res.json({
      jobId: job.id,
      status: job.status,
      platform: "android",
      packageName: job.packageName,
      appLabel: job.appLabel,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Run failed." });
  }
});

router.get("/mobile/jobs/:jobId", (req, res) => {
  const job = getMobileJob(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: "Job not found." });
  }

  res.json({
    id: job.id,
    status: job.status,
    platform: job.platform || "android",
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    steps: job.steps,
    error: job.error,
    result: job.result,
    packageName: job.packageName,
    appLabel: job.appLabel,
    versionName: job.versionName,
    deviceId: job.deviceId,
    deviceModel: job.deviceModel,
    login: job.login,
    screens: job.screens,
    screenshots: (job.screenshots || []).map((s) => ({
      label: s.label,
      file: s.file,
      dataUrl: s.dataUrl,
    })),
  });
});

export default router;
