/**
 * Public status pages and the compact check history behind them (90 days).
 */
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "..", "data");
const DB_PATH = path.join(DATA_DIR, "status.json");
const KEEP_MS = 90 * 86_400_000;

fs.mkdirSync(DATA_DIR, { recursive: true });

function readDb() {
  if (!fs.existsSync(DB_PATH)) return { pages: [], checks: [] };
  try {
    const d = JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
    return { pages: d.pages ?? [], checks: d.checks ?? [] };
  } catch {
    return { pages: [], checks: [] };
  }
}

function writeDb(data) {
  const tmp = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), "utf8");
  fs.renameSync(tmp, DB_PATH);
}

/** state: "up" | "degraded" | "down" */
export function recordCheck(kind, id, state, at = new Date().toISOString()) {
  const db = readDb();
  const cutoff = Date.now() - KEEP_MS;
  db.checks = db.checks.filter((c) => new Date(c.at).getTime() >= cutoff);
  db.checks.push({ kind, id, state, at });
  writeDb(db);
}

export function checksFor(kind, id) {
  return readDb().checks.filter((c) => c.kind === kind && c.id === id);
}

const slugify = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);

function normalize(input, existing = {}) {
  const title = String(input.title ?? existing.title ?? "").trim().slice(0, 100) || "Status";
  const slug = slugify(input.slug ?? existing.slug ?? title) || randomUUID().slice(0, 8);
  const ids = (v, prev) => (Array.isArray(v) ? v.map(String).slice(0, 50) : prev ?? []);
  return {
    title,
    slug,
    description: String(input.description ?? existing.description ?? "").slice(0, 500),
    monitorIds: ids(input.monitorIds, existing.monitorIds),
    testIds: ids(input.testIds, existing.testIds),
  };
}

export function listPages(userId) {
  return readDb().pages.filter((p) => !userId || !p.userId || p.userId === userId);
}

export function getPage(id) {
  return readDb().pages.find((p) => p.id === id) ?? null;
}

export function getPageBySlug(slug) {
  return readDb().pages.find((p) => p.slug === slug) ?? null;
}

export function createPage(input, userId) {
  const db = readDb();
  const page = { id: randomUUID(), userId, ...normalize(input), createdAt: new Date().toISOString() };
  if (db.pages.some((p) => p.slug === page.slug)) throw new Error(`The address /status/${page.slug} is taken. Choose another.`);
  db.pages.push(page);
  writeDb(db);
  return page;
}

export function updatePage(id, input) {
  const db = readDb();
  const page = db.pages.find((p) => p.id === id);
  if (!page) return null;
  const next = normalize(input, page);
  if (db.pages.some((p) => p.id !== id && p.slug === next.slug)) {
    throw new Error(`The address /status/${next.slug} is taken. Choose another.`);
  }
  Object.assign(page, next, { updatedAt: new Date().toISOString() });
  writeDb(db);
  return page;
}

export function deletePage(id) {
  const db = readDb();
  const before = db.pages.length;
  db.pages = db.pages.filter((p) => p.id !== id);
  writeDb(db);
  return db.pages.length < before;
}
