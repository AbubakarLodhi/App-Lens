/**
 * Executes monitor runs one at a time and schedules recurring runs.
 */
import { launchBrowser } from "../puppeteerUtils.js";
import { capturePage, findBrokenLinks } from "./capture.js";
import { diffImages } from "./imageDiff.js";
import { analyzeRun } from "./ai.js";
import { sendAlert } from "./alerts.js";
import { rebaseUrl } from "../shared/webhook.js";
import { recordCheck } from "../status/store.js";
import {
  createRun,
  failStaleRuns,
  getMonitor,
  getRun,
  listMonitors,
  markMonitorRun,
  monitorDir,
  previousFinishedRun,
  readImage,
  resultKey,
  saveImage,
  setBaseline,
  updateRun,
} from "./store.js";

const queue = [];
let activeRunId = null;
let schedulerTimer = null;

export function getActiveRunId() {
  return activeRunId;
}

export function isMonitorBusy(monitorId) {
  if (queue.some((q) => q.monitorId === monitorId)) return true;
  const active = activeRunId ? getRun(activeRunId) : null;
  return Boolean(active && active.monitorId === monitorId);
}

/** Queue a run; returns the created run record. */
export function enqueueRun(monitorId, trigger = "manual", { baseUrl = null, batchId = null } = {}) {
  const monitor = getMonitor(monitorId);
  if (!monitor) throw new Error("Monitor not found.");
  if (isMonitorBusy(monitorId)) throw new Error("A run for this monitor is already queued or running.");
  const run = createRun(monitor, trigger, { baseUrl, batchId });
  markMonitorRun(monitor.id, run.id);
  queue.push({ monitorId, runId: run.id });
  void drain();
  return run;
}

async function drain() {
  if (activeRunId) return;
  const next = queue.shift();
  if (!next) return;
  activeRunId = next.runId;
  try {
    await executeRun(next.monitorId, next.runId);
  } catch (err) {
    updateRun(next.runId, {
      status: "error",
      error: err instanceof Error ? err.message : String(err),
      finishedAt: new Date().toISOString(),
    });
  } finally {
    activeRunId = null;
    void drain();
  }
}

function progress(runId, done, total, message) {
  updateRun(runId, { progress: { done, total, message } });
}

async function executeRun(monitorId, runId) {
  const monitor = getMonitor(monitorId);
  if (!monitor) throw new Error("Monitor was deleted.");
  const baseUrl = getRun(runId)?.baseUrl ?? null;
  const previousRun = previousFinishedRun(monitorId, runId);
  const prevByKey = new Map((previousRun?.results ?? []).map((r) => [r.key, r]));
  const total = monitor.urls.length * monitor.viewports.length;
  const results = [];
  let done = 0;

  const browser = await launchBrowser();
  try {
    for (const url of monitor.urls) {
      let brokenLinks = null;
      for (const viewport of monitor.viewports) {
        const key = resultKey(url, viewport);
        progress(runId, done, total, `Capturing ${viewport} · ${url}`);
        const base = { key, url, viewport };
        try {
          const cap = await capturePage(browser, rebaseUrl(url, baseUrl), viewport);
          const stamp = Date.now();
          const screenshotFile = saveImage(monitorId, `shot-${runId}-${done}-${stamp}.png`, cap.screenshot);

          // Link checks once per URL (on the first viewport).
          if (monitor.checkLinks && brokenLinks === null) {
            progress(runId, done, total, `Checking ${cap.links.length} links · ${url}`);
            brokenLinks = await findBrokenLinks(cap.links);
          }

          const prev = prevByKey.get(key);
          const prevErrors = new Set(prev?.consoleErrors ?? []);
          const prevBroken = new Set((prev?.brokenLinks ?? []).map((l) => l.url));
          const result = {
            ...base,
            title: cap.title,
            httpStatus: cap.httpStatus,
            width: cap.width,
            height: cap.height,
            truncated: cap.truncated,
            screenshotFile,
            consoleErrors: cap.consoleErrors,
            newConsoleErrors: prev ? cap.consoleErrors.filter((e) => !prevErrors.has(e)) : [],
            brokenLinks: viewport === monitor.viewports[0] ? brokenLinks ?? [] : [],
            newBrokenLinks: [],
            status: "pass",
            review: null,
          };
          if (viewport === monitor.viewports[0] && prev) {
            result.newBrokenLinks = result.brokenLinks.filter((l) => !prevBroken.has(l.url));
          }

          const baseline = getMonitor(monitorId)?.baselines?.[key];
          const baselinePng = baseline ? readImage(monitorId, baseline.file) : null;
          if (!baselinePng && baseUrl) {
            // Preview runs never create baselines.
            Object.assign(result, { status: "new", baselineFile: null, mismatchPercent: null, previewUrl: rebaseUrl(url, baseUrl) });
          } else if (!baselinePng) {
            // First capture becomes the baseline automatically.
            const saved = setBaseline(monitorId, key, {
              file: screenshotFile,
              runId,
              width: cap.width,
              height: cap.height,
            });
            Object.assign(result, {
              status: "new",
              baselineFile: saved?.file ?? null,
              mismatchPercent: null,
            });
          } else {
            progress(runId, done, total, `Comparing ${viewport} · ${url}`);
            const diff = await diffImages(browser, baselinePng, cap.screenshot);
            const diffFile = saveImage(monitorId, `diff-${runId}-${done}-${stamp}.png`, diff.diffPng);
            Object.assign(result, {
              baselineFile: baseline.file,
              baselineHeight: baseline.height,
              diffFile,
              mismatchPercent: diff.mismatchPercent,
              mismatchedPixels: diff.mismatchedPixels,
              sizeChanged: diff.sizeChanged,
              regions: diff.regions,
              status: diff.mismatchPercent > monitor.threshold ? "changed" : "pass",
            });
          }
          if (cap.httpStatus && cap.httpStatus >= 400) result.status = "error";
          if (cap.httpStatus && cap.httpStatus >= 400) result.error = `Page returned HTTP ${cap.httpStatus}`;
          results.push(result);
        } catch (err) {
          results.push({
            ...base,
            status: "error",
            error: err instanceof Error ? err.message : String(err),
            consoleErrors: [],
            newConsoleErrors: [],
            brokenLinks: [],
            newBrokenLinks: [],
          });
        }
        done += 1;
        updateRun(runId, { results: [...results] });
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }

  const summary = summarize(results);
  const finalStatus =
    summary.errors || summary.changed || summary.newConsoleErrors || summary.newBrokenLinks ? "failed" : "passed";
  const fresh = getMonitor(monitorId) ?? monitor;
  const needsAi = fresh.aiEnabled && (finalStatus === "failed" || summary.newBaselines > 0);
  let run = updateRun(runId, {
    results,
    summary,
    progress: { done: total, total, message: needsAi ? "AI is reviewing the results…" : "Finishing…" },
  });

  if (needsAi) {
    try {
      const ai = await analyzeRun({ monitor: fresh, run, previousRun, monitorFolder: monitorDir(monitorId) });
      run = updateRun(runId, { ai });
    } catch (err) {
      run = updateRun(runId, {
        ai: { error: err instanceof Error ? err.message : String(err), generatedAt: new Date().toISOString() },
      });
    }
  }

  run = updateRun(runId, {
    status: finalStatus,
    finishedAt: new Date().toISOString(),
    progress: { done: total, total, message: "Done" },
  });
  // Status pages: production checks only (not CI previews). Visual changes are not downtime.
  if (!baseUrl) {
    const errors = results.filter((r) => r.status === "error").length;
    recordCheck("monitor", monitorId, errors === 0 ? "up" : errors === results.length ? "down" : "degraded");
  }
  const alert = await sendAlert(fresh, run);
  if (alert.sent || alert.error) updateRun(runId, { alert });
}

function summarize(results) {
  const count = (s) => results.filter((r) => r.status === s).length;
  return {
    total: results.length,
    passed: count("pass"),
    changed: count("changed"),
    newBaselines: count("new"),
    errors: count("error"),
    consoleErrors: results.reduce((n, r) => n + (r.consoleErrors?.length ?? 0), 0),
    newConsoleErrors: results.reduce((n, r) => n + (r.newConsoleErrors?.length ?? 0), 0),
    brokenLinks: results.reduce((n, r) => n + (r.brokenLinks?.length ?? 0), 0),
    newBrokenLinks: results.reduce((n, r) => n + (r.newBrokenLinks?.length ?? 0), 0),
    maxMismatch: Math.max(0, ...results.map((r) => r.mismatchPercent ?? 0)),
  };
}

/** Re-run AI on a finished run (e.g. after signing in to Claude). */
export async function reanalyzeRun(runId) {
  const run = getRun(runId);
  if (!run) throw new Error("Run not found.");
  if (run.status === "running") throw new Error("Run is still in progress.");
  const monitor = getMonitor(run.monitorId);
  if (!monitor) throw new Error("Monitor not found.");
  const previousRun = previousFinishedRun(monitor.id, run.id);
  const ai = await analyzeRun({ monitor, run, previousRun, monitorFolder: monitorDir(monitor.id) });
  return updateRun(runId, { ai });
}

export function startScheduler() {
  if (schedulerTimer) return;
  failStaleRuns();
  const tick = () => {
    const now = Date.now();
    for (const m of listMonitors()) {
      if (!m.enabled || m.schedule === "manual" || !m.nextRunAt) continue;
      if (new Date(m.nextRunAt).getTime() > now || isMonitorBusy(m.id)) continue;
      try {
        enqueueRun(m.id, "schedule");
      } catch (err) {
        console.error(`[monitor] could not start scheduled run for ${m.name}:`, err.message);
      }
    }
  };
  schedulerTimer = setInterval(tick, 60_000);
  schedulerTimer.unref?.();
  setTimeout(tick, 5_000).unref?.();
}
