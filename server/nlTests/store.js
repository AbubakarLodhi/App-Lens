/**
 * Storage for plain-English tests and their runs (Postgres or JSON files, see ../storage).
 * Step screenshots are blobs keyed "nl-tests/<testId>/<file>.jpg".
 */
import { randomBytes, randomUUID } from "crypto";
import { SCHEDULES, STALE_RUN_MS, VIEWPORTS } from "../monitoring/store.js";
import { collection } from "../storage/collection.js";
import { blobToLocalFile, putBlob, removeBlobFolder, removeBlobs } from "../storage/blobs.js";

const MAX_RUNS_PER_TEST = 20;

const tests = collection("nl_tests", {
  file: "nl-tests/tests.json",
  key: "tests",
  userField: "userId",
  sortField: "createdAt",
});
const runs = collection("nl_test_runs", {
  file: "nl-tests/tests.json",
  key: "runs",
  parentField: "testId",
  sortField: "startedAt",
});

export function imageKey(testId, file) {
  if (!/^[\w-]+$/.test(String(testId)) || !/^[\w.-]+\.(png|jpg)$/.test(String(file))) return null;
  return `nl-tests/${testId}/${file}`;
}

export async function saveImage(testId, file, buffer) {
  await putBlob(imageKey(testId, file), buffer);
  return file;
}

/** Local file path for an image (for the Claude CLI). */
export async function imageFile(testId, file) {
  const key = file ? imageKey(testId, file) : null;
  return key ? blobToLocalFile(key) : null;
}

export function nextRunFrom(schedule, from = Date.now()) {
  const ms = SCHEDULES[schedule] ?? 0;
  return ms ? new Date(from + ms).toISOString() : null;
}

function normalizeVariables(input) {
  if (!input || typeof input !== "object") return {};
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    const key = String(k).trim();
    if (/^[\w-]{1,40}$/.test(key)) out[key] = String(v ?? "").slice(0, 500);
  }
  return out;
}

function normalizeInput(input, existing = {}) {
  const startUrl = String(input.startUrl ?? existing.startUrl ?? "").trim();
  const parsed = new URL(startUrl);
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Start URL must be http(s).");
  const instructions = String(input.instructions ?? existing.instructions ?? "").slice(0, 8000);
  return {
    name: String(input.name ?? existing.name ?? "").trim().slice(0, 120) || "Untitled test",
    startUrl,
    instructions,
    variables: input.variables !== undefined ? normalizeVariables(input.variables) : existing.variables ?? {},
    viewport: VIEWPORTS[input.viewport] ? input.viewport : existing.viewport ?? "desktop",
    aiHealing: input.aiHealing !== undefined ? Boolean(input.aiHealing) : existing.aiHealing ?? true,
    schedule: SCHEDULES[input.schedule] !== undefined ? input.schedule : existing.schedule ?? "manual",
    webhookUrl: typeof input.webhookUrl === "string" ? input.webhookUrl.trim() : existing.webhookUrl ?? "",
  };
}

export async function listTests(userId) {
  return tests.list({ userId, order: "asc" });
}

export async function getTest(id) {
  return id ? tests.get(id) : null;
}

export async function createTest(input, userId = null) {
  const now = new Date().toISOString();
  const test = {
    id: randomUUID(),
    userId,
    ...normalizeInput(input),
    steps: [],
    plannedFrom: null,
    planner: null,
    planNotes: "",
    createdAt: now,
    updatedAt: now,
    lastRunId: null,
    lastRunAt: null,
    hookToken: randomBytes(16).toString("hex"),
  };
  test.nextRunAt = nextRunFrom(test.schedule);
  return tests.insert(test);
}

/** patch: user input (validated) or (test) => fields to set. */
export async function updateTest(id, patch) {
  let normalized = null;
  if (typeof patch !== "function") {
    const current = await tests.get(id);
    if (!current) return null;
    normalized = normalizeInput(patch, current); // validate before locking
  }
  return tests.update(id, (test) => {
    const next = typeof patch === "function" ? patch(test) : { ...normalized };
    if (normalized) {
      if (normalized.schedule !== test.schedule || (normalized.schedule !== "manual" && !test.nextRunAt)) {
        next.nextRunAt = nextRunFrom(normalized.schedule);
      }
    }
    if (!test.hookToken && !next.hookToken) next.hookToken = randomBytes(16).toString("hex");
    next.updatedAt = new Date().toISOString();
    return next;
  });
}

export async function deleteTest(id) {
  if (!(await tests.remove(id))) return false;
  await runs.removeMany({ parentId: id });
  await removeBlobFolder(`nl-tests/${id}`);
  return true;
}

export async function createRun(test, trigger = "manual", extra = {}) {
  const now = new Date().toISOString();
  const run = {
    id: randomUUID(),
    testId: test.id,
    trigger,
    status: "running",
    startedAt: now,
    updatedAt: now,
    finishedAt: null,
    message: "Queued",
    steps: [],
    consoleErrors: [],
    planner: null,
    planWarning: null,
    analysis: null,
    error: null,
    ...extra,
  };
  await runs.insert(run);
  const all = await runs.list({ parentId: test.id, order: "desc" });
  const drop = all.slice(MAX_RUNS_PER_TEST);
  if (drop.length) {
    await runs.removeMany({ ids: drop.map((r) => r.id) });
    await removeBlobs(drop.flatMap((r) => (r.steps ?? []).map((s) => (s.screenshot ? imageKey(test.id, s.screenshot) : null))).filter(Boolean));
  }
  await tests.update(test.id, (t) => ({
    lastRunId: run.id,
    lastRunAt: run.startedAt,
    nextRunAt: nextRunFrom(t.schedule ?? "manual"),
  }));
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

export async function listRuns(testId, { limit } = {}) {
  return runs.list({ parentId: testId, order: "desc", limit });
}

export async function latestRun(testId) {
  return (await listRuns(testId, { limit: 1 }))[0] ?? null;
}

/** See monitoring/store.js failStaleRuns. */
export async function failStaleRuns({ all = false } = {}) {
  const cutoff = Date.now() - STALE_RUN_MS;
  for (const t of await tests.list()) {
    const latest = await latestRun(t.id);
    if (!latest || latest.status !== "running") continue;
    const beat = new Date(latest.updatedAt ?? latest.startedAt).getTime();
    if (!all && beat > cutoff) continue;
    await runs.update(latest.id, {
      status: "error",
      error: all ? "Server restarted during this run." : "This run stopped responding and was cancelled.",
      finishedAt: new Date().toISOString(),
    });
  }
}

export { tests as testCollection, runs as testRunCollection };
