import { Router } from "express";
import { verifyToken } from "../auth.js";
import { getMonitor, listMonitors } from "../monitoring/store.js";
import { getTest, listTests } from "../nlTests/store.js";
import { checksFor, createPage, deletePage, getPage, getPageBySlug, listPages, updatePage } from "../status/store.js";

const router = Router();
const DAY = 86_400_000;
const RANK = { up: 0, degraded: 1, down: 2 };

function userIdFrom(req) {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  return token ? verifyToken(token)?.sub ?? null : null;
}

const bad = (res, err, code = 400) =>
  res.status(code).json({ error: err instanceof Error ? err.message : String(err) });

function canAccess(req, page) {
  if (!page) return false;
  const userId = userIdFrom(req);
  return !page.userId || !userId || page.userId === userId;
}

/** Only allow monitors/tests the caller owns. */
async function ownedIds(req, body) {
  const userId = userIdFrom(req);
  const monitors = new Set((await listMonitors(userId)).map((m) => m.id));
  const tests = new Set((await listTests(userId)).map((t) => t.id));
  return {
    ...body,
    monitorIds: Array.isArray(body.monitorIds) ? body.monitorIds.filter((id) => monitors.has(id)) : undefined,
    testIds: Array.isArray(body.testIds) ? body.testIds.filter((id) => tests.has(id)) : undefined,
  };
}

router.get("/status-pages", async (req, res) => {
  res.json({ pages: await listPages(userIdFrom(req)) });
});

router.post("/status-pages", async (req, res) => {
  try {
    res.status(201).json({ page: await createPage(await ownedIds(req, req.body ?? {}), userIdFrom(req)) });
  } catch (err) {
    bad(res, err);
  }
});

router.patch("/status-pages/:id", async (req, res) => {
  const page = await getPage(req.params.id);
  if (!canAccess(req, page)) return bad(res, "Status page not found.", 404);
  try {
    res.json({ page: await updatePage(page.id, await ownedIds(req, req.body ?? {})) });
  } catch (err) {
    bad(res, err);
  }
});

router.delete("/status-pages/:id", async (req, res) => {
  const page = await getPage(req.params.id);
  if (!canAccess(req, page)) return bad(res, "Status page not found.", 404);
  await deletePage(page.id);
  res.json({ ok: true });
});

async function component(kind, id, name, days) {
  const checks = (await checksFor(kind, id)).sort((a, b) => a.at.localeCompare(b.at));
  const now = Date.now();
  const uptime = (windowDays) => {
    const recent = checks.filter((c) => now - new Date(c.at).getTime() <= windowDays * DAY);
    if (!recent.length) return null;
    const up = recent.filter((c) => c.state !== "down").length;
    return Math.round((up / recent.length) * 10000) / 100;
  };
  const daily = [];
  for (let i = days - 1; i >= 0; i--) {
    const start = new Date(now - i * DAY);
    start.setHours(0, 0, 0, 0);
    const end = start.getTime() + DAY;
    const dayChecks = checks.filter((c) => {
      const t = new Date(c.at).getTime();
      return t >= start.getTime() && t < end;
    });
    const worst = dayChecks.reduce((w, c) => (RANK[c.state] > RANK[w] ? c.state : w), "up");
    daily.push({
      date: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`,
      state: dayChecks.length ? worst : null,
      checks: dayChecks.length,
      down: dayChecks.filter((c) => c.state === "down").length,
    });
  }
  const last = checks[checks.length - 1] ?? null;
  return {
    name,
    kind,
    state: last?.state ?? null,
    lastCheckedAt: last?.at ?? null,
    uptime30: uptime(30),
    uptime90: uptime(90),
    daily,
  };
}

router.get("/public/status/:slug", async (req, res) => {
  const page = await getPageBySlug(req.params.slug);
  if (!page) return bad(res, "Status page not found.", 404);
  const days = 90;
  const components = (
    await Promise.all([
      ...page.monitorIds.map(async (id) => {
        const m = await getMonitor(id);
        return m ? component("monitor", id, m.name, days) : null;
      }),
      ...page.testIds.map(async (id) => {
        const t = await getTest(id);
        return t ? component("test", id, t.name, days) : null;
      }),
    ])
  ).filter(Boolean);
  const known = components.filter((c) => c.state);
  const worst = known.reduce((w, c) => (RANK[c.state] > RANK[w] ? c.state : w), "up");
  res.set("Cache-Control", "public, max-age=30");
  res.json({
    title: page.title,
    description: page.description,
    overall: known.length ? worst : null,
    components,
    generatedAt: new Date().toISOString(),
  });
});

export default router;
