/**
 * Saved "Explore with Claude" runs (Postgres when DATABASE_URL is set, else data/explore/runs.json).
 * Step screenshots are blobs keyed "explore/<runId>/step-N.jpg".
 * Login details are never stored: only publicJob()-style documents are saved.
 */
import { collection } from "../storage/collection.js";
import { getBlob, putBlob, removeBlobFolder, sendBlob } from "../storage/blobs.js";

const MAX_RUNS_PER_USER = 30;

export const exploreRunCollection = collection("explore_runs", {
  file: "explore/runs.json",
  key: "runs",
  userField: "userId",
  sortField: "startedAt",
});

const runs = exploreRunCollection;

export function shotKey(runId, n) {
  if (!/^[\w-]+$/.test(String(runId)) || !Number.isInteger(n) || n < 1) return null;
  return `explore/${runId}/step-${n}.jpg`;
}

export async function saveShot(runId, n, buffer) {
  const key = shotKey(runId, n);
  if (key && buffer?.length) await putBlob(key, buffer);
}

export async function sendShot(res, runId, n) {
  const key = shotKey(runId, n);
  if (!key) return res.status(404).end();
  return sendBlob(res, key, "private, max-age=3600");
}

export async function hasShot(runId, n) {
  const key = shotKey(runId, n);
  return key ? Boolean(await getBlob(key)) : false;
}

/** Insert or replace a run document. */
export async function saveRun(doc) {
  const existing = await runs.get(doc.id);
  if (existing) return runs.update(doc.id, () => doc);
  return runs.insert(doc);
}

export async function getRun(id) {
  return id ? runs.get(id) : null;
}

export async function listRuns(userId, limit = MAX_RUNS_PER_USER) {
  // list() with userId also returns documents without an owner; runs always have one.
  const all = await runs.list({ userId, limit });
  return all.filter((r) => r.userId === userId);
}

/** The latest finished run with a report for the same site (origin), excluding one run. */
export async function lastFinishedRunFor(userId, origin, excludeId = null) {
  const list = await listRuns(userId);
  return (
    list.find((r) => {
      if (r.id === excludeId || r.status !== "done" || !r.report) return false;
      try {
        return new URL(r.url).origin === origin;
      } catch {
        return false;
      }
    }) ?? null
  );
}

/** Keep the newest MAX_RUNS_PER_USER runs per user. */
export async function pruneRuns(userId) {
  const all = (await runs.list({ userId })).filter((r) => r.userId === userId);
  for (const old of all.slice(MAX_RUNS_PER_USER)) {
    if (old.status === "running") continue;
    await runs.remove(old.id);
    await removeBlobFolder(`explore/${old.id}`).catch(() => {});
  }
}

/** Runs left "running" by a previous server process can never finish: mark them. */
export async function markInterruptedRuns(liveIds) {
  const all = await runs.list({});
  for (const r of all) {
    if (r.status !== "running" || liveIds.has(r.id)) continue;
    await runs.update(r.id, {
      status: "error",
      error: "The server restarted while this exploration was running. Run it again.",
      message: "Interrupted by a server restart.",
      finishedAt: r.finishedAt ?? new Date().toISOString(),
    });
  }
}
