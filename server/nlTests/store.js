/**
 * JSON-file storage for plain-English tests and their runs.
 * Step screenshots live under data/nl-tests/<testId>/.
 */
import fs from "fs";
import path from "path";
import { randomBytes, randomUUID } from "crypto";
import { SCHEDULES, VIEWPORTS } from "../monitoring/store.js";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const NL_DATA_DIR = path.join(__dirname, "..", "..", "data", "nl-tests");
const DB_PATH = path.join(NL_DATA_DIR, "tests.json");
const MAX_RUNS_PER_TEST = 20;

fs.mkdirSync(NL_DATA_DIR, { recursive: true });

function readDb() {
  if (!fs.existsSync(DB_PATH)) return { tests: [], runs: [] };
  try {
    const d = JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
    return { tests: d.tests ?? [], runs: d.runs ?? [] };
  } catch {
    return { tests: [], runs: [] };
  }
}

function writeDb(data) {
  const tmp = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, DB_PATH);
}

export function testDir(testId) {
  const dir = path.join(NL_DATA_DIR, testId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function imagePath(testId, file) {
  if (!/^[\w-]+$/.test(testId) || !/^[\w.-]+\.(png|jpg)$/.test(file)) return null;
  return path.join(NL_DATA_DIR, testId, file);
}

function removeImage(testId, file) {
  const p = file ? imagePath(testId, file) : null;
  if (p && fs.existsSync(p)) fs.unlinkSync(p);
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

export function listTests(userId) {
  return readDb().tests.filter((t) => !userId || !t.userId || t.userId === userId);
}

export function getTest(id) {
  return readDb().tests.find((t) => t.id === id) ?? null;
}

export function createTest(input, userId = null) {
  const db = readDb();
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
  db.tests.push(test);
  writeDb(db);
  return test;
}

export function updateTest(id, patch) {
  const db = readDb();
  const test = db.tests.find((t) => t.id === id);
  if (!test) return null;
  if (typeof patch === "function") Object.assign(test, patch(test));
  else {
    const prevSchedule = test.schedule;
    Object.assign(test, normalizeInput(patch, test));
    if (test.schedule !== prevSchedule || (test.schedule !== "manual" && !test.nextRunAt)) {
      test.nextRunAt = nextRunFrom(test.schedule);
    }
  }
  if (!test.hookToken) test.hookToken = randomBytes(16).toString("hex");
  test.updatedAt = new Date().toISOString();
  writeDb(db);
  return test;
}

export function deleteTest(id) {
  const db = readDb();
  if (!db.tests.some((t) => t.id === id)) return false;
  db.tests = db.tests.filter((t) => t.id !== id);
  db.runs = db.runs.filter((r) => r.testId !== id);
  writeDb(db);
  fs.rmSync(path.join(NL_DATA_DIR, id), { recursive: true, force: true });
  return true;
}

export function createRun(test, trigger = "manual", extra = {}) {
  const db = readDb();
  const run = {
    id: randomUUID(),
    testId: test.id,
    trigger,
    status: "running",
    startedAt: new Date().toISOString(),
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
  db.runs.push(run);
  const own = db.runs.filter((r) => r.testId === test.id).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const excess = own.length - MAX_RUNS_PER_TEST;
  if (excess > 0) {
    const drop = own.slice(0, excess);
    for (const r of drop) for (const s of r.steps ?? []) removeImage(test.id, s.screenshot);
    const ids = new Set(drop.map((r) => r.id));
    db.runs = db.runs.filter((r) => !ids.has(r.id));
  }
  const t = db.tests.find((x) => x.id === test.id);
  if (t) {
    t.lastRunId = run.id;
    t.lastRunAt = run.startedAt;
    t.nextRunAt = nextRunFrom(t.schedule ?? "manual");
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

export function listRuns(testId) {
  return readDb().runs.filter((r) => r.testId === testId).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function failStaleRuns() {
  const db = readDb();
  let changed = false;
  for (const r of db.runs) {
    if (r.status === "running") {
      Object.assign(r, { status: "error", error: "Server restarted during this run.", finishedAt: new Date().toISOString() });
      changed = true;
    }
  }
  if (changed) writeDb(db);
}
