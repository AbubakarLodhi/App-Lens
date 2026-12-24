/**
 * Executes monitor runs as background jobs (Redis/BullMQ or in-process, see ../queue/jobs.js)
 * and schedules recurring runs.
 */
import { launchChromium } from "../browser/playwright.js";
import { acquireLock, assertTopology, defineJob, useRedis } from "../queue/jobs.js";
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
  latestRun,
  listMonitors,
  markMonitorRun,
  previousFinishedRun,
  readImage,
  resultKey,
  saveImage,
  setBaseline,
  updateRun,
} from "./store.js";

let schedulerTimer = null;

const monitorJob = defineJob("monitor-runs", async ({ monitorId, runId }) => {
  try {
    await executeRun(monitorId, runId);
  } catch (err) {
    await updateRun(runId, {
      status: "error",
      error: err instanceof Error ? err.message : String(err),
      finishedAt: new Date().toISOString(),
    });
  }
});

/** A monitor is busy while its latest run is still running (works across processes). */
export async function isMonitorBusy(monitorId) {
  return (await latestRun(monitorId))?.status === "running";
}

/** Queue a run; returns the created run record. */
export async function enqueueRun(monitorId, trigger = "manual", { baseUrl = null, batchId = null } = {}) {
  const monitor = await getMonitor(monitorId);
  if (!monitor) throw new Error("Monitor not found.");
  if (await isMonitorBusy(monitorId)) throw new Error("A run for this monitor is already queued or running.");
  const run = await createRun(monitor, trigger, { baseUrl, batchId });
  await markMonitorRun(monitor.id, run.id);
  try {
    await monitorJob.enqueue({ monitorId, runId: run.id });
  } catch (err) {
    await updateRun(run.id, { status: "error", error: `Could not queue the run: ${err.message}`, finishedAt: new Date().toISOString() });
    throw err;
  }
  return run;
}

function progress(runId, done, total, message) {
  return updateRun(runId, { progress: { done, total, message } });
}

async function executeRun(monitorId, runId) {
  const monitor = await getMonitor(monitorId);
  if (!monitor) throw new Error("Monitor was deleted.");
  const baseUrl = (await getRun(runId))?.baseUrl ?? null;
  const previousRun = await previousFinishedRun(monitorId, runId);
  const prevByKey = new Map((previousRun?.results ?? []).map((r) => [r.key, r]));
  const total = monitor.urls.length * monitor.viewports.length;
  const results = [];
  let done = 0;

  const browser = await launchChromium();
  try {
    for (const url of monitor.urls) {
      let brokenLinks = null;
      for (const viewport of monitor.viewports) {
        const key = resultKey(url, viewport);
        await progress(runId, done, total, `Capturing ${viewport} · ${url}`);
        const base = { key, url, viewport };
        try {
          const cap = await capturePage(browser, rebaseUrl(url, baseUrl), viewport);
          const stamp = Date.now();
          const screenshotFile = await saveImage(monitorId, `shot-${runId}-${done}-${stamp}.png`, cap.screenshot);

          // Link checks once per URL (on the first viewport).
          if (monitor.checkLinks && brokenLinks === null) {
            await progress(runId, done, total, `Checking ${cap.links.length} links · ${url}`);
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

          const baseline = (await getMonitor(monitorId))?.baselines?.[key];
          const baselinePng = baseline ? await readImage(monitorId, baseline.file) : null;
          if (!baselinePng && baseUrl) {
            // Preview runs never create baselines.
            Object.assign(result, { status: "new", baselineFile: null, mismatchPercent: null, previewUrl: rebaseUrl(url, baseUrl) });
          } else if (!baselinePng) {
            // First capture becomes the baseline automatically.
            const saved = await setBaseline(monitorId, key, {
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
            await progress(runId, done, total, `Comparing ${viewport} · ${url}`);
            const diff = await diffImages(browser, baselinePng, cap.screenshot);
            const diffFile = await saveImage(monitorId, `diff-${runId}-${done}-${stamp}.png`, diff.diffPng);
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
        await updateRun(runId, { results: [...results] });
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }

  const summary = summarize(results);
  const finalStatus =
    summary.errors || summary.changed || summary.newConsoleErrors || summary.newBrokenLinks ? "failed" : "passed";
  const fresh = (await getMonitor(monitorId)) ?? monitor;
  const needsAi = fresh.aiEnabled && (finalStatus === "failed" || summary.newBaselines > 0);
  let run = await updateRun(runId, {
    results,
    summary,
    progress: { done: total, total, message: needsAi ? "AI is reviewing the results…" : "Finishing…" },
  });

  if (needsAi) {
    try {
      const ai = await analyzeRun({ monitor: fresh, run, previousRun });
      run = await updateRun(runId, { ai });
    } catch (err) {
      run = await updateRun(runId, {
        ai: { error: err instanceof Error ? err.message : String(err), generatedAt: new Date().toISOString() },
      });
    }
  }

  run = await updateRun(runId, {
    status: finalStatus,
    finishedAt: new Date().toISOString(),
    progress: { done: total, total, message: "Done" },
  });
  // Status pages: production checks only (not CI previews). Visual changes are not downtime.
  if (!baseUrl) {
    const errors = results.filter((r) => r.status === "error").length;
    await recordCheck("monitor", monitorId, errors === 0 ? "up" : errors === results.length ? "down" : "degraded");
  }
  const alert = await sendAlert(fresh, run);
  if (alert.sent || alert.error) await updateRun(runId, { alert });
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
  const run = await getRun(runId);
  if (!run) throw new Error("Run not found.");
  if (run.status === "running") throw new Error("Run is still in progress.");
  const monitor = await getMonitor(run.monitorId);
  if (!monitor) throw new Error("Monitor not found.");
  const previousRun = await previousFinishedRun(monitor.id, run.id);
  const ai = await analyzeRun({ monitor, run, previousRun });
  return updateRun(runId, { ai });
}

/** Starts this process's job worker (if it runs jobs) and the lock-guarded scheduler tick. */
export function startScheduler() {
  if (schedulerTimer) return;
  assertTopology();
  monitorJob.startWorker();
  // Single process: nothing else can be running a job, so every "running" run is orphaned.
  if (!useRedis()) failStaleRuns({ all: true }).catch((err) => console.error("[monitor]", err.message));
  const tick = async () => {
    if (!(await acquireLock("monitor-scheduler", 50_000))) return;
    if (useRedis()) await failStaleRuns();
    const now = Date.now();
    for (const m of await listMonitors()) {
      if (!m.enabled || m.schedule === "manual" || !m.nextRunAt) continue;
      if (new Date(m.nextRunAt).getTime() > now || (await isMonitorBusy(m.id))) continue;
      try {
        await enqueueRun(m.id, "schedule");
      } catch (err) {
        console.error(`[monitor] could not start scheduled run for ${m.name}:`, err.message);
      }
    }
  };
  const safeTick = () => tick().catch((err) => console.error("[monitor] scheduler:", err.message));
  schedulerTimer = setInterval(safeTick, 60_000);
  schedulerTimer.unref?.();
  setTimeout(safeTick, 5_000).unref?.();
}
