/**
 * Storage for visual monitors, baselines and runs (Postgres or JSON files, see ../storage).
 * Images are blobs keyed "monitoring/<monitorId>/<file>.png".
 */
import { randomBytes, randomUUID } from "crypto";
import { collection } from "../storage/collection.js";
import { blobToLocalFile, getBlob, putBlob, removeBlobFolder, removeBlobs } from "../storage/blobs.js";

const MAX_RUNS_PER_MONITOR = 30;
/** Runs with no progress for this long are treated as crashed. */
export const STALE_RUN_MS = 20 * 60_000;

const monitors = collection("monitors", {
  file: "monitoring/monitors.json",
  key: "monitors",
  userField: "userId",
  sortField: "createdAt",
});
const runs = collection("monitor_runs", {
  file: "monitoring/monitors.json",
  key: "runs",
  parentField: "monitorId",
  sortField: "startedAt",
});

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


export function imageKey(monitorId, file) {
  if (!/^[\w-]+$/.test(String(monitorId)) || !/^[\w.-]+\.png$/.test(String(file))) return null;
  return `monitoring/${monitorId}/${file}`;
}

export async function saveImage(monitorId, file, buffer) {
  await putBlob(imageKey(monitorId, file), buffer);
  return file;
}

export async function readImage(monitorId, file) {
  const key = file ? imageKey(monitorId, file) : null;
  return key ? getBlob(key) : null;
}

/** Local file path for an image (for the Claude CLI). */
export async function imageFile(monitorId, file) {
  const key = file ? imageKey(monitorId, file) : null;
  return key ? blobToLocalFile(key) : null;
}

async function removeImages(monitorId, files) {
  await removeBlobs(files.filter(Boolean).map((f) => imageKey(monitorId, f)).filter(Boolean));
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

export async function listMonitors(userId) {
  return monitors.list({ userId, order: "asc" });
}

export async function getMonitor(id) {
  return id ? monitors.get(id) : null;
}

export async function createMonitor(input, userId = null) {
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
  return monitors.insert(monitor);
}

export async function updateMonitor(id, input) {
  const current = await monitors.get(id);
  if (!current) return null;
  const normalized = normalizeMonitorInput(input, current); // validate before locking
  return monitors.update(id, (m) => {
    const next = { ...normalized, updatedAt: new Date().toISOString() };
    if (normalized.schedule !== m.schedule || !m.nextRunAt) next.nextRunAt = computeNextRunAt(normalized.schedule);
    return next;
  });
}

export async function deleteMonitor(id) {
  if (!(await monitors.remove(id))) return false;
  await runs.removeMany({ parentId: id });
  await removeBlobFolder(`monitoring/${id}`);
  return true;
}

export async function markMonitorRun(id, runId) {
  await monitors.update(id, (m) => ({
    lastRunAt: new Date().toISOString(),
    lastRunId: runId,
    nextRunAt: computeNextRunAt(m.schedule),
  }));
}

/** Copy a run screenshot to a new baseline image; the old baseline image is deleted. */
export async function setBaseline(monitorId, key, { file, runId, width, height }) {
  const source = await readImage(monitorId, file);
  if (!source) return null;
  const baselineFile = `baseline-${randomUUID()}.png`;
  await saveImage(monitorId, baselineFile, source);
  let old = null;
  const entry = { file: baselineFile, runId, width, height, approvedAt: new Date().toISOString() };
  const updated = await monitors.update(monitorId, (m) => {
    old = m.baselines?.[key] ?? null;
    return { baselines: { ...(m.baselines ?? {}), [key]: entry } };
  });
  if (!updated) {
    await removeImages(monitorId, [baselineFile]);
    return null;
  }
  if (old?.file) await removeImages(monitorId, [old.file]);
  return entry;
}

export async function createRun(monitor, trigger, extra = {}) {
  const now = new Date().toISOString();
  const run = {
    id: randomUUID(),
    monitorId: monitor.id,
    trigger,
    status: "running",
    startedAt: now,
    updatedAt: now,
    finishedAt: null,
    progress: { done: 0, total: monitor.urls.length * monitor.viewports.length, message: "Queued" },
    results: [],
    summary: null,
    ai: null,
    error: null,
    ...extra,
  };
  await runs.insert(run);

  // Keep the newest runs only and delete their images.
  const all = await runs.list({ parentId: monitor.id, order: "desc" });
  const drop = all.slice(MAX_RUNS_PER_MONITOR);
  if (drop.length) {
    await runs.removeMany({ ids: drop.map((r) => r.id) });
    await removeImages(
      monitor.id,
      drop.flatMap((r) => (r.results ?? []).flatMap((res) => [res.screenshotFile, res.diffFile])),
    );
  }
  return run;
}

/** patch: object or (run) => object. Also refreshes updatedAt (the run's heartbeat). */
export async function updateRun(runId, patch) {
  return runs.update(runId, (run) => ({
    ...(typeof patch === "function" ? patch(run) : patch),
    updatedAt: new Date().toISOString(),
  }));
}

export async function getRun(runId) {
  return runId ? runs.get(runId) : null;
}

export async function listRuns(monitorId, { limit } = {}) {
  return runs.list({ parentId: monitorId, order: "desc", limit });
}

export async function latestRun(monitorId) {
  return (await runs.list({ parentId: monitorId, order: "desc", limit: 1 }))[0] ?? null;
}

export async function previousFinishedRun(monitorId, beforeRunId) {
  return (await listRuns(monitorId)).find((r) => r.id !== beforeRunId && r.status !== "running") ?? null;
}

/**
 * Mark runs that will never finish as errors.
 * all=true (single process start-up): every "running" run. Otherwise only runs with no heartbeat for STALE_RUN_MS.
 */
export async function failStaleRuns({ all = false } = {}) {
  const cutoff = Date.now() - STALE_RUN_MS;
  for (const m of await monitors.list()) {
    const latest = await latestRun(m.id);
    if (!latest || latest.status !== "running") continue;
    const beat = new Date(latest.updatedAt ?? latest.startedAt).getTime();
    if (!all && beat > cutoff) continue;
    await runs.update(latest.id, {
      status: "error",
      error: all ? "Server restarted while this run was in progress." : "This run stopped responding and was cancelled.",
      finishedAt: new Date().toISOString(),
    });
  }
}

export { monitors as monitorCollection, runs as monitorRunCollection };
