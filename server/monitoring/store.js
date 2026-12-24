/**
 * JSON-file storage for visual monitors, baselines and runs.
 * Images are stored as PNG files under data/monitoring/<monitorId>/.
 */
import fs from "fs";
import path from "path";
import { randomBytes, randomUUID } from "crypto";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MONITOR_DATA_DIR = path.join(__dirname, "..", "..", "data", "monitoring");
const DB_PATH = path.join(MONITOR_DATA_DIR, "monitors.json");
const MAX_RUNS_PER_MONITOR = 30;

const IOS_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const IPAD_UA =
  "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

/** Screen sizes and real-device profiles (user agent + touch) used by monitoring and tests. */
export const VIEWPORTS = {
  desktop: { label: "Desktop 1280", width: 1280, height: 900, isMobile: false },
  laptop: { label: "Laptop 1440", width: 1440, height: 900, isMobile: false },
  tablet: { label: "Tablet 768", width: 768, height: 1024, isMobile: true },
  mobile: { label: "Mobile 390", width: 390, height: 844, isMobile: true },
  iphone15: { label: "iPhone 15", width: 393, height: 852, isMobile: true, userAgent: IOS_UA },
  iphoneSE: { label: "iPhone SE", width: 375, height: 667, isMobile: true, userAgent: IOS_UA },
  pixel9: { label: "Pixel 9", width: 412, height: 915, isMobile: true, userAgent: ANDROID_UA },
  galaxyS24: { label: "Galaxy S24", width: 360, height: 780, isMobile: true, userAgent: ANDROID_UA },
  ipadAir: { label: "iPad Air", width: 820, height: 1180, isMobile: true, userAgent: IPAD_UA },
};

export const SCHEDULES = {
  manual: 0,
  "15m": 15 * 60_000,
  hourly: 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  daily: 24 * 60 * 60_000,
};

fs.mkdirSync(MONITOR_DATA_DIR, { recursive: true });

function readDb() {
  if (!fs.existsSync(DB_PATH)) return { monitors: [], runs: [] };
  try {
    const data = JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
    return { monitors: data.monitors ?? [], runs: data.runs ?? [] };
  } catch {
    return { monitors: [], runs: [] };
  }
}

function writeDb(data) {
  const tmp = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, DB_PATH);
}

export function monitorDir(monitorId) {
  const dir = path.join(MONITOR_DATA_DIR, monitorId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Resolve a stored image file name safely inside the monitor's folder. */
export function imagePath(monitorId, file) {
  if (!/^[\w-]+$/.test(monitorId) || !/^[\w.-]+\.png$/.test(file)) return null;
  return path.join(MONITOR_DATA_DIR, monitorId, file);
}

export function saveImage(monitorId, file, buffer) {
  fs.writeFileSync(path.join(monitorDir(monitorId), file), buffer);
  return file;
}

export function readImage(monitorId, file) {
  const p = file ? imagePath(monitorId, file) : null;
  return p && fs.existsSync(p) ? fs.readFileSync(p) : null;
}

function removeImage(monitorId, file) {
  const p = file ? imagePath(monitorId, file) : null;
  if (p && fs.existsSync(p)) fs.unlinkSync(p);
}

export function resultKey(url, viewport) {
  return `${viewport}|${url}`;
}

function computeNextRunAt(schedule, from = Date.now()) {
  const interval = SCHEDULES[schedule] ?? 0;
  return interval ? new Date(from + interval).toISOString() : null;
}

function normalizeMonitorInput(input, existing = {}) {
  const urls = Array.isArray(input.urls)
    ? input.urls
    : typeof input.urls === "string"
      ? input.urls.split(/\s+/)
      : existing.urls ?? [];
  const cleanUrls = [...new Set(urls.map((u) => String(u).trim()).filter(Boolean))].slice(0, 20);
  for (const u of cleanUrls) {
    const parsed = new URL(u);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      throw new Error(`Only http(s) URLs can be monitored: ${u}`);
    }
  }
  if (!cleanUrls.length) throw new Error("Add at least one URL to monitor.");

  const viewports = (Array.isArray(input.viewports) ? input.viewports : existing.viewports ?? ["desktop"])
    .filter((v) => VIEWPORTS[v]);
  const schedule = SCHEDULES[input.schedule] !== undefined ? input.schedule : existing.schedule ?? "manual";
  const threshold = Number.isFinite(Number(input.threshold))
    ? Math.min(50, Math.max(0, Number(input.threshold)))
    : existing.threshold ?? 0.5;

  return {
    name: String(input.name ?? existing.name ?? "").trim() || new URL(cleanUrls[0]).hostname,
    urls: cleanUrls,
    viewports: viewports.length ? viewports : ["desktop"],
    schedule,
    threshold,
    webhookUrl: typeof input.webhookUrl === "string" ? input.webhookUrl.trim() : existing.webhookUrl ?? "",
    aiEnabled: input.aiEnabled !== undefined ? Boolean(input.aiEnabled) : existing.aiEnabled ?? true,
    checkLinks: input.checkLinks !== undefined ? Boolean(input.checkLinks) : existing.checkLinks ?? true,
    enabled: input.enabled !== undefined ? Boolean(input.enabled) : existing.enabled ?? true,
  };
}

export function listMonitors(userId) {
  const db = readDb();
  return db.monitors.filter((m) => !userId || !m.userId || m.userId === userId);
}

export function getMonitor(id) {
  return readDb().monitors.find((m) => m.id === id) ?? null;
}

export function createMonitor(input, userId = null) {
  const db = readDb();
  const now = new Date().toISOString();
  const monitor = {
    id: randomUUID(),
    userId,
    ...normalizeMonitorInput(input),
    hookToken: randomBytes(16).toString("hex"),
    baselines: {},
    createdAt: now,
    updatedAt: now,
    lastRunAt: null,
    lastRunId: null,
    nextRunAt: null,
  };
  monitor.nextRunAt = computeNextRunAt(monitor.schedule);
  db.monitors.push(monitor);
  writeDb(db);
  return monitor;
}

export function updateMonitor(id, input) {
  const db = readDb();
  const monitor = db.monitors.find((m) => m.id === id);
  if (!monitor) return null;
  const prevSchedule = monitor.schedule;
  Object.assign(monitor, normalizeMonitorInput(input, monitor), { updatedAt: new Date().toISOString() });
  if (monitor.schedule !== prevSchedule || !monitor.nextRunAt) {
    monitor.nextRunAt = computeNextRunAt(monitor.schedule);
  }
  writeDb(db);
  return monitor;
}

export function deleteMonitor(id) {
  const db = readDb();
  const exists = db.monitors.some((m) => m.id === id);
  if (!exists) return false;
  db.monitors = db.monitors.filter((m) => m.id !== id);
  db.runs = db.runs.filter((r) => r.monitorId !== id);
  writeDb(db);
  fs.rmSync(path.join(MONITOR_DATA_DIR, id), { recursive: true, force: true });
  return true;
}

export function markMonitorRun(id, runId) {
  const db = readDb();
  const monitor = db.monitors.find((m) => m.id === id);
  if (!monitor) return;
  monitor.lastRunAt = new Date().toISOString();
  monitor.lastRunId = runId;
  monitor.nextRunAt = computeNextRunAt(monitor.schedule);
  writeDb(db);
}

/** Point a baseline at an image file; old baseline images are deleted once unused. */
export function setBaseline(monitorId, key, { file, runId, width, height }) {
  const db = readDb();
  const monitor = db.monitors.find((m) => m.id === monitorId);
  if (!monitor) return null;
  const baselineFile = `baseline-${randomUUID()}.png`;
  const source = readImage(monitorId, file);
  if (!source) return null;
  saveImage(monitorId, baselineFile, source);
  const old = monitor.baselines[key];
  monitor.baselines[key] = {
    file: baselineFile,
    runId,
    width,
    height,
    approvedAt: new Date().toISOString(),
  };
  writeDb(db);
  if (old?.file) removeImage(monitorId, old.file);
  return monitor.baselines[key];
}

export function createRun(monitor, trigger, extra = {}) {
  const db = readDb();
  const run = {
    id: randomUUID(),
    monitorId: monitor.id,
    trigger,
    status: "running",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    progress: { done: 0, total: monitor.urls.length * monitor.viewports.length, message: "Queued" },
    results: [],
    summary: null,
    ai: null,
    error: null,
    ...extra,
  };
  db.runs.push(run);

  // Keep the newest runs only and delete their images.
  const monitorRuns = db.runs
    .filter((r) => r.monitorId === monitor.id)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const excess = monitorRuns.length - MAX_RUNS_PER_MONITOR;
  if (excess > 0) {
    const drop = new Set(monitorRuns.slice(0, excess).map((r) => r.id));
    for (const r of monitorRuns.slice(0, excess)) {
      for (const res of r.results ?? []) {
        removeImage(monitor.id, res.screenshotFile);
        removeImage(monitor.id, res.diffFile);
      }
    }
    db.runs = db.runs.filter((r) => !drop.has(r.id));
  }

  writeDb(db);
  return run;
}

export function updateRun(runId, patch) {
  const db = readDb();
  const run = db.runs.find((r) => r.id === runId);
  if (!run) return null;
  Object.assign(run, typeof patch === "function" ? patch(run) : patch);
  writeDb(db);
  return run;
}

export function getRun(runId) {
  return readDb().runs.find((r) => r.id === runId) ?? null;
}

export function listRuns(monitorId) {
  return readDb()
    .runs.filter((r) => r.monitorId === monitorId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function previousFinishedRun(monitorId, beforeRunId) {
  return listRuns(monitorId).find((r) => r.id !== beforeRunId && r.status !== "running") ?? null;
}

/** Runs left "running" by a crashed or restarted server. */
export function failStaleRuns() {
  const db = readDb();
  let changed = false;
  for (const run of db.runs) {
    if (run.status === "running") {
      run.status = "error";
      run.error = "Server restarted while this run was in progress.";
      run.finishedAt = new Date().toISOString();
      changed = true;
    }
  }
  if (changed) writeDb(db);
}
