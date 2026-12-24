import { Router } from "express";
import { timingSafeEqual } from "crypto";
import { verifyToken } from "../auth.js";
import { aiProvider } from "../monitoring/ai.js";
import { sendAlert } from "../monitoring/alerts.js";
import { enqueueRun, isMonitorBusy, reanalyzeRun } from "../monitoring/runner.js";
import {
  SCHEDULES,
  VIEWPORTS,
  createMonitor,
  deleteMonitor,
  getMonitor,
  getRun,
  imageKey,
  listMonitors,
  listRuns,
  setBaseline,
  updateRun,
  updateMonitor,
} from "../monitoring/store.js";
import { sendBlob } from "../storage/blobs.js";
import { queueInfo } from "../queue/jobs.js";

const router = Router();

/** Optional auth: monitors are scoped to the signed-in user when a token is sent. */
function userIdFrom(req) {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  return token ? verifyToken(token)?.sub ?? null : null;
}

function canAccess(req, monitor) {
  if (!monitor) return false;
  const userId = userIdFrom(req);
  return !monitor.userId || !userId || monitor.userId === userId;
}

async function publicMonitor(m, req) {
  const { hookToken, ...rest } = m;
  const base = `${req.protocol}://${req.get("host")}`;
  return {
    ...rest,
    busy: await isMonitorBusy(m.id),
    baselineCount: Object.keys(m.baselines ?? {}).length,
    deployHookUrl: `${base}/api/monitor/hooks/${m.id}/${hookToken}`,
  };
}

function runSummary(r) {
  const { results, ...rest } = r;
  return { ...rest, resultCount: results?.length ?? 0 };
}

const bad = (res, err, code = 400) =>
  res.status(code).json({ error: err instanceof Error ? err.message : String(err) });

router.get("/monitor/meta", (_req, res) => {
  res.json({
    viewports: Object.entries(VIEWPORTS).map(([id, v]) => ({ id, label: v.label, width: v.width, height: v.height })),
    schedules: Object.keys(SCHEDULES),
    aiProvider: aiProvider(),
    backend: queueInfo(),
  });
});

router.get("/monitor/monitors", async (req, res) => {
  const userId = userIdFrom(req);
  const monitors = await Promise.all(
    (await listMonitors(userId)).map(async (m) => {
      const [latest] = await listRuns(m.id, { limit: 1 });
      return { ...(await publicMonitor(m, req)), lastRun: latest ? runSummary(latest) : null };
    }),
  );
  res.json({ monitors });
});

router.post("/monitor/monitors", async (req, res) => {
  try {
    const monitor = await createMonitor(req.body ?? {}, userIdFrom(req));
    res.status(201).json({ monitor: await publicMonitor(monitor, req) });
  } catch (err) {
    bad(res, err);
  }
});

router.patch("/monitor/monitors/:id", async (req, res) => {
  const existing = await getMonitor(req.params.id);
  if (!canAccess(req, existing)) return bad(res, "Monitor not found.", 404);
  try {
    res.json({ monitor: await publicMonitor(await updateMonitor(existing.id, req.body ?? {}), req) });
  } catch (err) {
    bad(res, err);
  }
});

router.delete("/monitor/monitors/:id", async (req, res) => {
  const existing = await getMonitor(req.params.id);
  if (!canAccess(req, existing)) return bad(res, "Monitor not found.", 404);
  if (await isMonitorBusy(existing.id)) return bad(res, "Wait for the current run to finish.", 409);
  await deleteMonitor(existing.id);
  res.json({ ok: true });
});

router.post("/monitor/monitors/:id/run", async (req, res) => {
  const existing = await getMonitor(req.params.id);
  if (!canAccess(req, existing)) return bad(res, "Monitor not found.", 404);
  try {
    res.status(202).json({ run: runSummary(await enqueueRun(existing.id, "manual")) });
  } catch (err) {
    bad(res, err, 409);
  }
});

router.get("/monitor/monitors/:id/runs", async (req, res) => {
  const existing = await getMonitor(req.params.id);
  if (!canAccess(req, existing)) return bad(res, "Monitor not found.", 404);
  res.json({ runs: (await listRuns(existing.id)).map(runSummary) });
});

router.post("/monitor/monitors/:id/test-alert", async (req, res) => {
  const existing = await getMonitor(req.params.id);
  if (!canAccess(req, existing)) return bad(res, "Monitor not found.", 404);
  if (!existing.webhookUrl) return bad(res, "Add a webhook URL first.");
  const fake = {
    id: "test",
    status: "failed",
    summary: { changed: 1, newConsoleErrors: 0, newBrokenLinks: 0, errors: 0 },
    ai: { headline: "This is a test alert from AppLens monitoring.", findings: [] },
  };
  const out = await sendAlert(existing, fake, { force: true });
  if (!out.sent) return bad(res, out.error || "Alert was not sent.", 502);
  res.json({ ok: true });
});

router.get("/monitor/runs/:runId", async (req, res) => {
  const run = await getRun(req.params.runId);
  if (!run || !canAccess(req, await getMonitor(run.monitorId))) return bad(res, "Run not found.", 404);
  res.json({ run });
});

/** Accept results as the new baseline. Body: { keys?: string[] } (default: all changed/new). */
router.post("/monitor/runs/:runId/approve", async (req, res) => {
  const run = await getRun(req.params.runId);
  const monitor = run ? await getMonitor(run.monitorId) : null;
  if (!run || !canAccess(req, monitor)) return bad(res, "Run not found.", 404);
  if (run.status === "running") return bad(res, "Run is still in progress.", 409);

  const keys = Array.isArray(req.body?.keys) ? new Set(req.body.keys) : null;
  const approved = [];
  for (const r of run.results) {
    if (!r.screenshotFile) continue;
    if (keys ? !keys.has(r.key) : !["changed", "new"].includes(r.status)) continue;
    const saved = await setBaseline(monitor.id, r.key, {
      file: r.screenshotFile,
      runId: run.id,
      width: r.width,
      height: r.height,
    });
    if (saved) approved.push(r.key);
  }
  const updated = await updateRun(run.id, (cur) => ({
    results: cur.results.map((r) =>
      approved.includes(r.key) ? { ...r, review: "approved", reviewedAt: new Date().toISOString() } : r,
    ),
  }));
  res.json({ approved, run: updated });
});

/** Mark a result as a bug (keeps the old baseline). Body: { key, note? } */
router.post("/monitor/runs/:runId/reject", async (req, res) => {
  const run = await getRun(req.params.runId);
  if (!run || !canAccess(req, await getMonitor(run.monitorId))) return bad(res, "Run not found.", 404);
  const key = req.body?.key;
  if (!run.results.some((r) => r.key === key)) return bad(res, "Unknown result key.");
  const note = typeof req.body?.note === "string" ? req.body.note.slice(0, 500) : "";
  const updated = await updateRun(run.id, (cur) => ({
    results: cur.results.map((r) =>
      r.key === key ? { ...r, review: "bug", reviewNote: note, reviewedAt: new Date().toISOString() } : r,
    ),
  }));
  res.json({ run: updated });
});

router.post("/monitor/runs/:runId/analyze", async (req, res) => {
  const run = await getRun(req.params.runId);
  if (!run || !canAccess(req, await getMonitor(run.monitorId))) return bad(res, "Run not found.", 404);
  try {
    res.json({ run: await reanalyzeRun(run.id) });
  } catch (err) {
    bad(res, err, 502);
  }
});

/** Deploy hook: POST from CI after a deploy to trigger a run. */
router.post("/monitor/hooks/:id/:token", async (req, res) => {
  const monitor = await getMonitor(req.params.id);
  const a = Buffer.from(String(req.params.token));
  const b = Buffer.from(String(monitor?.hookToken ?? ""));
  if (!monitor || a.length !== b.length || !timingSafeEqual(a, b)) {
    return bad(res, "Invalid hook.", 404);
  }
  try {
    const baseUrl = typeof req.body?.baseUrl === "string" && /^https?:\/\//.test(req.body.baseUrl) ? req.body.baseUrl : null;
    const run = await enqueueRun(monitor.id, "deploy", { baseUrl });
    res.status(202).json({ runId: run.id });
  } catch (err) {
    bad(res, err, 409);
  }
});

/** Images are addressed by unguessable file names (UUIDs), so <img> tags can load them. */
router.get("/monitor/images/:monitorId/:file", async (req, res) => {
  const key = imageKey(req.params.monitorId, req.params.file);
  if (!key) return bad(res, "Invalid image path.");
  await sendBlob(res, key);
});

export default router;
