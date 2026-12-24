import { Router } from "express";
import { verifyToken } from "../auth.js";
import * as monitorStore from "../monitoring/store.js";
import * as testStore from "../nlTests/store.js";
import { SHARE_TYPES, countView, createShare, deleteShare, getShare, listShares } from "../shares/store.js";

const router = Router();

function userIdFrom(req) {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  return token ? verifyToken(token)?.sub ?? null : null;
}

const bad = (res, err, code = 400) =>
  res.status(code).json({ error: err instanceof Error ? err.message : String(err) });

/** Loads the run and its owner record, checking the caller may share it. */
function loadOwned(req, type, runId) {
  const userId = userIdFrom(req);
  if (type === "monitor-run") {
    const run = monitorStore.getRun(runId);
    const owner = run ? monitorStore.getMonitor(run.monitorId) : null;
    if (!run || !owner || (owner.userId && userId && owner.userId !== userId)) return null;
    return { run, owner };
  }
  if (type === "test-run") {
    const run = testStore.getRun(runId);
    const owner = run ? testStore.getTest(run.testId) : null;
    if (!run || !owner || (owner.userId && userId && owner.userId !== userId)) return null;
    return { run, owner };
  }
  return null;
}

router.post("/shares", (req, res) => {
  const { type, runId } = req.body ?? {};
  if (!SHARE_TYPES.includes(type)) return bad(res, "Unknown share type.");
  const found = loadOwned(req, type, runId);
  if (!found) return bad(res, "Run not found.", 404);
  if (found.run.status === "running") return bad(res, "Wait for the run to finish before sharing it.", 409);
  const days = Number(req.body?.expiresInDays);
  const share = createShare({
    type,
    runId,
    userId: userIdFrom(req),
    expiresInDays: Number.isFinite(days) && days > 0 ? Math.min(365, days) : null,
  });
  res.status(201).json({ share });
});

router.get("/shares", (req, res) => {
  const type = String(req.query.type ?? "");
  const runId = String(req.query.runId ?? "");
  if (!loadOwned(req, type, runId)) return bad(res, "Run not found.", 404);
  res.json({ shares: listShares({ type, runId }) });
});

router.delete("/shares/:token", (req, res) => {
  const share = getShare(req.params.token);
  if (!share || !loadOwned(req, share.type, share.runId)) return bad(res, "Share not found.", 404);
  deleteShare(share.token);
  res.json({ ok: true });
});

/* ---------- Public, read-only ---------- */

function imageUrl(token, file) {
  return file ? `/api/public/shares/${token}/images/${encodeURIComponent(file)}` : null;
}

function publicReport(share) {
  if (share.type === "monitor-run") {
    const run = monitorStore.getRun(share.runId);
    const monitor = run ? monitorStore.getMonitor(run.monitorId) : null;
    if (!run || !monitor) return null;
    return {
      type: share.type,
      title: monitor.name,
      status: run.status,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      trigger: run.trigger,
      summary: run.summary,
      ai: run.ai && !run.ai.error ? run.ai : null,
      results: run.results.map((r) => ({
        key: r.key,
        url: r.url,
        viewport: r.viewport,
        status: r.status,
        review: r.review ?? null,
        mismatchPercent: r.mismatchPercent ?? null,
        error: r.error ?? null,
        newConsoleErrors: r.newConsoleErrors ?? [],
        brokenLinks: (r.brokenLinks ?? []).map((l) => ({ url: l.url, status: l.status, text: l.text })),
        current: imageUrl(share.token, r.screenshotFile),
        baseline: r.diffFile ? imageUrl(share.token, r.baselineFile) : null,
        diff: imageUrl(share.token, r.diffFile),
      })),
    };
  }
  const run = testStore.getRun(share.runId);
  const test = run ? testStore.getTest(run.testId) : null;
  if (!run || !test) return null;
  return {
    type: share.type,
    title: test.name,
    startUrl: run.baseUrl || test.startUrl,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    trigger: run.trigger,
    analysis: run.analysis && !run.analysis.error ? run.analysis : null,
    consoleErrors: run.consoleErrors ?? [],
    steps: run.steps.map((s) => ({
      index: s.index,
      action: s.action,
      target: s.target,
      value: s.value,
      description: s.description,
      status: s.status,
      error: s.error,
      durationMs: s.durationMs,
      screenshot: imageUrl(share.token, s.screenshot),
    })),
  };
}

function allowedFiles(share) {
  if (share.type === "monitor-run") {
    const run = monitorStore.getRun(share.runId);
    if (!run) return { dirOf: null, files: new Set() };
    const files = run.results.flatMap((r) => [r.screenshotFile, r.diffFile, r.diffFile ? r.baselineFile : null]).filter(Boolean);
    return { path: (f) => monitorStore.imagePath(run.monitorId, f), files: new Set(files) };
  }
  const run = testStore.getRun(share.runId);
  if (!run) return { files: new Set() };
  return { path: (f) => testStore.imagePath(run.testId, f), files: new Set(run.steps.map((s) => s.screenshot).filter(Boolean)) };
}

router.get("/public/shares/:token", (req, res) => {
  const share = getShare(req.params.token);
  const report = share ? publicReport(share) : null;
  if (!report) return bad(res, "This link has expired or was removed.", 404);
  countView(share.token);
  res.set("Cache-Control", "no-store");
  res.json({ report, sharedAt: share.createdAt, expiresAt: share.expiresAt });
});

router.get("/public/shares/:token/images/:file", (req, res) => {
  const share = getShare(req.params.token);
  if (!share) return bad(res, "Not found.", 404);
  const { path: toPath, files } = allowedFiles(share);
  // Baseline files can be replaced later; only serve files the run still references.
  if (!files.has(req.params.file) || !toPath) return bad(res, "Not found.", 404);
  const p = toPath(req.params.file);
  if (!p) return bad(res, "Not found.", 404);
  res.sendFile(p, { headers: { "Cache-Control": "public, max-age=3600" } }, (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: "Image not found." });
  });
});

export default router;
