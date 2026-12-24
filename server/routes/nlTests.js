import { Router } from "express";
import { timingSafeEqual } from "crypto";
import { verifyToken } from "../auth.js";
import { aiProvider } from "../ai/claude.js";
import { gotoSettled, launchChromium, newDevicePage } from "../browser/playwright.js";
import { ACTIONS, planSteps } from "../nlTests/planner.js";
import { discoverJourneys } from "../nlTests/discover.js";
import { collectCandidates, describeCandidates } from "../nlTests/resolver.js";
import { enqueueTestRun, isTestBusy, sendTestAlert } from "../nlTests/executor.js";
import { SCHEDULES, VIEWPORTS } from "../monitoring/store.js";
import {
  createTest,
  deleteTest,
  getRun,
  getTest,
  imageKey,
  listRuns,
  listTests,
  updateTest,
} from "../nlTests/store.js";
import { sendBlob } from "../storage/blobs.js";

const router = Router();

function userIdFrom(req) {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  return token ? verifyToken(token)?.sub ?? null : null;
}

function canAccess(req, test) {
  if (!test) return false;
  const userId = userIdFrom(req);
  return !test.userId || !userId || test.userId === userId;
}

const isSecret = (name) => /pass|secret|token|key|pin|otp/i.test(name);

/** Secret variable values never leave the server. */
function publicTest(t, req, busy = false) {
  const variables = Object.fromEntries(
    Object.entries(t.variables ?? {}).map(([k, v]) => [k, isSecret(k) && v ? "__SECRET_SET__" : v]),
  );
  const { userId, hookToken, ...rest } = t;
  const base = req ? `${req.protocol}://${req.get("host")}` : "";
  return {
    ...rest,
    deployHookUrl: base && hookToken ? `${base}/api/nl-tests/hooks/${t.id}/${hookToken}` : null,
    variables,
    stepsStale: Boolean(t.steps.length && t.plannedFrom !== t.instructions),
    busy,
    steps: t.steps.map(({ cache, ...s }) => ({ ...s, remembered: Boolean(cache) })),
  };
}

/** Keep stored secrets when the client sends back the placeholder. */
function mergeVariables(incoming, existing = {}) {
  if (!incoming || typeof incoming !== "object") return undefined;
  const out = {};
  for (const [k, v] of Object.entries(incoming)) out[k] = v === "__SECRET_SET__" ? existing[k] ?? "" : v;
  return out;
}

function runSummary(r) {
  const { steps, ...rest } = r;
  return {
    ...rest,
    stepCount: steps?.length ?? 0,
    passedCount: steps?.filter((s) => s.status === "pass").length ?? 0,
  };
}

const bad = (res, err, code = 400) =>
  res.status(code).json({ error: err instanceof Error ? err.message : String(err) });

router.get("/nl-tests/meta", (_req, res) => {
  res.json({
    aiProvider: aiProvider(),
    actions: ACTIONS,
    viewports: Object.entries(VIEWPORTS).map(([id, v]) => ({ id, label: v.label, width: v.width, height: v.height })),
    schedules: Object.keys(SCHEDULES),
  });
});

router.get("/nl-tests", async (req, res) => {
  const tests = await Promise.all(
    (await listTests(userIdFrom(req))).map(async (t) => {
      const [last] = await listRuns(t.id, { limit: 1 });
      return { ...publicTest(t, req, last?.status === "running"), lastRun: last ? runSummary(last) : null };
    }),
  );
  res.json({ tests });
});

/** Suggest plain-English tests for a site's main journeys. Body: { url, useAi? } */
router.post("/nl-tests/discover", async (req, res) => {
  const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("bad");
  } catch {
    return bad(res, "Enter a valid http(s) URL.");
  }
  try {
    res.json(await discoverJourneys(url, { useAi: req.body?.useAi !== false }));
  } catch (err) {
    bad(res, err, 500);
  }
});

router.post("/nl-tests", async (req, res) => {
  try {
    res.status(201).json({ test: publicTest(await createTest(req.body ?? {}, userIdFrom(req)), req) });
  } catch (err) {
    bad(res, err);
  }
});

router.patch("/nl-tests/:id", async (req, res) => {
  const test = await getTest(req.params.id);
  if (!canAccess(req, test)) return bad(res, "Test not found.", 404);
  try {
    const body = { ...(req.body ?? {}) };
    const merged = mergeVariables(body.variables, test.variables);
    if (merged) body.variables = merged;
    res.json({ test: publicTest(await updateTest(test.id, body), req, await isTestBusy(test.id)) });
  } catch (err) {
    bad(res, err);
  }
});

router.delete("/nl-tests/:id", async (req, res) => {
  const test = await getTest(req.params.id);
  if (!canAccess(req, test)) return bad(res, "Test not found.", 404);
  if (await isTestBusy(test.id)) return bad(res, "Wait for the current run to finish.", 409);
  await deleteTest(test.id);
  res.json({ ok: true });
});

/** Turn the instructions into steps (looks at the start page first so Claude can use real labels). */
router.post("/nl-tests/:id/plan", async (req, res) => {
  const test = await getTest(req.params.id);
  if (!canAccess(req, test)) return bad(res, "Test not found.", 404);
  const useAi = req.body?.useAi !== false && aiProvider() !== "off";
  try {
    let pageElements = "";
    if (useAi) {
      const browser = await launchChromium();
      try {
        const page = await newDevicePage(browser, test.viewport);
        await gotoSettled(page, test.startUrl, 25_000).catch(() => {});
        pageElements = describeCandidates(await collectCandidates(page).catch(() => []), 80);
      } finally {
        await browser.close().catch(() => {});
      }
    }
    const plan = await planSteps({ instructions: test.instructions, startUrl: test.startUrl, pageElements, useAi });
    const updated = await updateTest(test.id, () => ({
      steps: plan.steps,
      plannedFrom: test.instructions,
      planner: plan.planner,
      planNotes: [plan.warning, plan.notes].filter(Boolean).join(" "),
    }));
    res.json({ test: publicTest(updated, req), warning: plan.warning ?? null, notes: plan.notes });
  } catch (err) {
    bad(res, err, 500);
  }
});

/** Save hand-edited steps. Body: { steps: [{action,target,value,description}] } */
router.put("/nl-tests/:id/steps", async (req, res) => {
  const test = await getTest(req.params.id);
  if (!canAccess(req, test)) return bad(res, "Test not found.", 404);
  if (!Array.isArray(req.body?.steps)) return bad(res, "Send { steps: [...] }.");
  const steps = req.body.steps
    .filter((s) => ACTIONS.includes(s?.action))
    .slice(0, 60)
    .map((s, i) => {
      const prev = test.steps[i];
      const same = prev && prev.action === s.action && prev.target === s.target;
      return {
        action: s.action,
        target: String(s.target ?? ""),
        value: String(s.value ?? ""),
        description: String(s.description ?? ""),
        ...(same && prev.cache ? { cache: prev.cache } : {}),
      };
    });
  const updated = await updateTest(test.id, () => ({ steps, plannedFrom: test.instructions, planner: "manual" }));
  res.json({ test: publicTest(updated, req) });
});

router.post("/nl-tests/:id/run", async (req, res) => {
  const test = await getTest(req.params.id);
  if (!canAccess(req, test)) return bad(res, "Test not found.", 404);
  try {
    res.status(202).json({ run: runSummary(await enqueueTestRun(test.id)) });
  } catch (err) {
    bad(res, err, 409);
  }
});

router.get("/nl-tests/:id/runs", async (req, res) => {
  const test = await getTest(req.params.id);
  if (!canAccess(req, test)) return bad(res, "Test not found.", 404);
  res.json({ runs: (await listRuns(test.id)).map(runSummary) });
});

router.get("/nl-tests/runs/:runId", async (req, res) => {
  const run = await getRun(req.params.runId);
  if (!run || !canAccess(req, await getTest(run.testId))) return bad(res, "Run not found.", 404);
  res.json({ run });
});

router.post("/nl-tests/:id/test-alert", async (req, res) => {
  const test = await getTest(req.params.id);
  if (!canAccess(req, test)) return bad(res, "Test not found.", 404);
  if (!test.webhookUrl) return bad(res, "Add a webhook URL first.");
  const out = await sendTestAlert(
    test,
    { id: "test", status: "failed", steps: [{ index: 0, action: "click", description: "Example step", status: "fail", error: "This is a test alert from AppLens." }] },
    { force: true },
  );
  if (!out.sent) return bad(res, out.error || "Alert was not sent.", 502);
  res.json({ ok: true });
});

/** Deploy hook: POST from CI after a deploy. Optional JSON body { baseUrl } to test a preview deployment. */
router.post("/nl-tests/hooks/:id/:token", async (req, res) => {
  const test = await getTest(req.params.id);
  const a = Buffer.from(String(req.params.token));
  const b = Buffer.from(String(test?.hookToken ?? ""));
  if (!test || a.length !== b.length || !timingSafeEqual(a, b)) return bad(res, "Invalid hook.", 404);
  try {
    const baseUrl = typeof req.body?.baseUrl === "string" && /^https?:\/\//.test(req.body.baseUrl) ? req.body.baseUrl : null;
    const run = await enqueueTestRun(test.id, "deploy", { baseUrl });
    res.status(202).json({ runId: run.id });
  } catch (err) {
    bad(res, err, 409);
  }
});

router.get("/nl-tests/images/:testId/:file", async (req, res) => {
  const key = imageKey(req.params.testId, req.params.file);
  if (!key) return bad(res, "Invalid image path.");
  await sendBlob(res, key);
});

export default router;
