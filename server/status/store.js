/**
 * Public status pages and the compact check history behind them (90 days).
 */
import { randomUUID } from "crypto";
import { collection } from "../storage/collection.js";

const KEEP_MS = 90 * 86_400_000;

const pages = collection("status_pages", {
  file: "status.json",
  key: "pages",
  userField: "userId",
  sortField: "createdAt",
  lookupFields: ["slug"],
});
const checks = collection("status_checks", {
  file: "status.json",
  key: "checks",
  parentField: "entity",
  sortField: "at",
});

let lastPrune = 0;

/** state: "up" | "degraded" | "down" */
export async function recordCheck(kind, id, state, at = new Date().toISOString()) {
  await checks.insert({ id: randomUUID(), entity: `${kind}:${id}`, kind, entityId: id, state, at });
  if (Date.now() - lastPrune > 3_600_000) {
    lastPrune = Date.now();
    await checks.removeMany({ before: new Date(Date.now() - KEEP_MS).toISOString() });
  }
}

export async function checksFor(kind, id) {
  return checks.list({ parentId: `${kind}:${id}`, order: "asc", since: new Date(Date.now() - KEEP_MS).toISOString() });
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

export async function listPages(userId) {
  return pages.list({ userId, order: "asc" });
}

export async function getPage(id) {
  return pages.get(id);
}

export async function getPageBySlug(slug) {
  return pages.findOne("slug", String(slug));
}

const taken = (slug) => new Error(`The address /status/${slug} is taken. Choose another.`);

export async function createPage(input, userId) {
  const page = { id: randomUUID(), userId, ...normalize(input), createdAt: new Date().toISOString() };
  if (await getPageBySlug(page.slug)) throw taken(page.slug);
  try {
    return await pages.insert(page);
  } catch (err) {
    if (/already taken/.test(err.message)) throw taken(page.slug);
    throw err;
  }
}

export async function updatePage(id, input) {
  const current = await pages.get(id);
  if (!current) return null;
  const next = normalize(input, current);
  const clash = await getPageBySlug(next.slug);
  if (clash && clash.id !== id) throw taken(next.slug);
  try {
    return await pages.update(id, { ...next, updatedAt: new Date().toISOString() });
  } catch (err) {
    if (/already taken/.test(err.message)) throw taken(next.slug);
    throw err;
  }
}

export async function deletePage(id) {
  return pages.remove(id);
}

export { pages as statusPageCollection, checks as statusCheckCollection };
