import { Router } from "express";
import { verifyToken } from "../auth.js";
import {
  aiInfo,
  defaultAllowSubmit,
  getJob,
  listJobs,
  publicJob,
  runningJobFor,
  startExploration,
  stopJob,
} from "../explore/agent.js";
import { sendShot } from "../explore/store.js";

const router = Router();

function userIdFrom(req) {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : (typeof req.query.token === "string" ? req.query.token : null);
  return token ? verifyToken(token)?.sub ?? null : null;
}

function requireUser(req, res) {
  const userId = userIdFrom(req);
  if (!userId) res.status(401).json({ error: "Sign in to use Explore with Claude." });
  return userId;
}

async function ownJob(req, res) {
  const userId = requireUser(req, res);
  if (!userId) return null;
  const job = await getJob(req.params.id);
  if (!job || job.userId !== userId) {
    res.status(404).json({ error: "Exploration not found." });
    return null;
  }
  return job;
}

router.get("/explore/defaults", (req, res) => {
  const url = String(req.query.url ?? "");
  res.json({ allowSubmit: defaultAllowSubmit(url), ai: aiInfo() });
});

router.get("/explore", async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  res.json({ jobs: await listJobs(userId) });
});

router.post("/explore", async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  const running = runningJobFor(userId);
  if (running) return res.status(409).json({ error: "You already have an exploration running.", job: publicJob(running) });
  try {
    const { url, goal, maxSteps, viewport, allowSubmit, email, password, scan, source } = req.body ?? {};
    const job = await startExploration({ userId, url, goal, maxSteps, viewport, allowSubmit, email, password, scan, source });
    res.status(201).json({ job: publicJob(job) });
  } catch (e) {
    res.status(e?.status ?? 500).json({ error: String(e?.message ?? e) });
  }
});

router.get("/explore/:id", async (req, res) => {
  const job = await ownJob(req, res);
  if (job) res.json({ job: publicJob(job) });
});

router.post("/explore/:id/stop", async (req, res) => {
  const job = await ownJob(req, res);
  if (job) res.json({ job: publicJob(stopJob(job.id) ?? job) });
});

router.get("/explore/:id/shot/:n", async (req, res) => {
  const job = await ownJob(req, res);
  if (!job) return;
  const n = Number.parseInt(req.params.n, 10);
  await sendShot(res, job.id, n);
});

export default router;
