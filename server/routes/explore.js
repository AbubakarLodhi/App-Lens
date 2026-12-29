import { Router } from "express";
import fs from "fs";
import { verifyToken } from "../auth.js";
import {
  defaultAllowSubmit,
  getJob,
  listJobs,
  publicJob,
  runningJobFor,
  shotPath,
  startExploration,
  stopJob,
} from "../explore/agent.js";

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

function ownJob(req, res) {
  const userId = requireUser(req, res);
  if (!userId) return null;
  const job = getJob(req.params.id);
  if (!job || job.userId !== userId) {
    res.status(404).json({ error: "Exploration not found." });
    return null;
  }
  return job;
}

router.get("/explore/defaults", (req, res) => {
  const url = String(req.query.url ?? "");
  res.json({ allowSubmit: defaultAllowSubmit(url) });
});

router.get("/explore", (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  res.json({ jobs: listJobs(userId) });
});

router.post("/explore", (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  const running = runningJobFor(userId);
  if (running) return res.status(409).json({ error: "You already have an exploration running.", job: publicJob(running) });
  try {
    const { url, goal, maxSteps, viewport, allowSubmit, email, password, scan, source } = req.body ?? {};
    const job = startExploration({ userId, url, goal, maxSteps, viewport, allowSubmit, email, password, scan, source });
    res.status(201).json({ job: publicJob(job) });
  } catch (e) {
    res.status(e?.status ?? 500).json({ error: String(e?.message ?? e) });
  }
});

router.get("/explore/:id", (req, res) => {
  const job = ownJob(req, res);
  if (job) res.json({ job: publicJob(job) });
});

router.post("/explore/:id/stop", (req, res) => {
  const job = ownJob(req, res);
  if (job) res.json({ job: publicJob(stopJob(job.id)) });
});

router.get("/explore/:id/shot/:n", (req, res) => {
  const job = ownJob(req, res);
  if (!job) return;
  const n = Number.parseInt(req.params.n, 10);
  const file = Number.isFinite(n) && n > 0 ? shotPath(job, n) : null;
  if (!file || !fs.existsSync(file)) return res.status(404).end();
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.type("image/jpeg").sendFile(file);
});

export default router;
