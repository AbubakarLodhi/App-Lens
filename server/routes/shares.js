import { Router } from "express";
import { verifyToken } from "../auth.js";
import * as monitorStore from "../monitoring/store.js";
import * as testStore from "../nlTests/store.js";
import { SHARE_TYPES, countView, createShare, deleteShare, getShare, listShares } from "../shares/store.js";
import { sendBlob } from "../storage/blobs.js";

const router = Router();

function userIdFrom(req) {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  return token ? verifyToken(token)?.sub ?? null : null;
}

const bad = (res, err, code = 400) =>
  res.status(code).json({ error: err instanceof Error ? err.message : String(err) });

/** Loads the run and its owner record, checking the caller may share it. */
async function loadOwned(req, type, runId) {
  const userId = userIdFrom(req);
  if (typeof runId !== "string" || !runId) return null;
  if (type === "monitor-run") {
    const run = await monitorStore.getRun(runId);
    const owner = run ? await monitorStore.getMonitor(run.monitorId) : null;
    if (!run || !owner || (owner.userId && userId && owner.userId !== userId)) return null;
    return { run, owner };
  }
  if (type === "test-run") {
    const run = await testStore.getRun(runId);
    const owner = run ? await testStore.getTest(run.testId) : null;
    if (!run || !owner || (owner.userId && userId && owner.userId !== userId)) return null;
    return { run, owner };
  }
  return null;
}

router.post("/shares", async (req, res) => {
  const { type, runId } = req.body ?? {};
  if (!SHARE_TYPES.includes(type)) return bad(res, "Unknown share type.");
  const found = await loadOwned(req, type, runId);
  if (!found) return bad(res, "Run not found.", 404);
  if (found.run.status === "running") return bad(res, "Wait for the run to finish before sharing it.", 409);
  const days = Number(req.body?.expiresInDays);
  const share = await createShare({
    type,
    runId,
    userId: userIdFrom(req),
    expiresInDays: Number.isFinite(days) && days > 0 ? Math.min(365, days) : null,
  });
  res.status(201).json({ share });
});

router.get("/shares", async (req, res) => {
  const type = String(req.query.type ?? "");
  const runId = String(req.query.runId ?? "");
  if (!(await loadOwned(req, type, runId))) return bad(res, "Run not found.", 404);
  res.json({ shares: await listShares({ type, runId }) });
});

router.delete("/shares/:token", async (req, res) => {
  const share = await getShare(req.params.token);
  if (!share || !(await loadOwned(req, share.type, share.runId))) return bad(res, "Share not found.", 404);
  await deleteShare(share.token);
  res.json({ ok: true });
});

/* ---------- Public, read-only ---------- */

function imageUrl(token, file) {
  return file ? `/api/public/shares/${token}/images/${encodeURIComponent(file)}` : null;
}

async function publicReport(share) {
  if (share.type === "monitor-run") {
    const run = await monitorStore.getRun(share.runId);
    const monitor = run ? await monitorStore.getMonitor(run.monitorId) : null;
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
  const run = await testStore.getRun(share.runId);
  const test = run ? await testStore.getTest(run.testId) : null;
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

/** The blob keys a share may serve: only images the shared run references. */
async function allowedKeys(share) {
  if (share.type === "monitor-run") {
    const run = await monitorStore.getRun(share.runId);
    if (!run) return new Map();
    const files = run.results.flatMap((r) => [r.screenshotFile, r.diffFile, r.diffFile ? r.baselineFile : null]).filter(Boolean);
    return new Map(files.map((f) => [f, monitorStore.imageKey(run.monitorId, f)]));
  }
  const run = await testStore.getRun(share.runId);
  if (!run) return new Map();
  const files = run.steps.map((s) => s.screenshot).filter(Boolean);
  return new Map(files.map((f) => [f, testStore.imageKey(run.testId, f)]));
}

router.get("/public/shares/:token", async (req, res) => {
  const share = await getShare(req.params.token);
  const report = share ? await publicReport(share) : null;
  if (!report) return bad(res, "This link has expired or was removed.", 404);
  await countView(share.token);
  res.set("Cache-Control", "no-store");
  res.json({ report, sharedAt: share.createdAt, expiresAt: share.expiresAt });
});

router.get("/public/shares/:token/images/:file", async (req, res) => {
  const share = await getShare(req.params.token);
  if (!share) return bad(res, "Not found.", 404);
  const key = (await allowedKeys(share)).get(req.params.file);
  if (!key) return bad(res, "Not found.", 404);
  await sendBlob(res, key, "public, max-age=3600");
});

export default router;
