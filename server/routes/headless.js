import { Router } from "express";
import {
  cancelScanJob,
  completeScanJob,
  createScanJob,
  failScanJob,
  getScanJob,
  isScanJobCancelled,
  signalManualLoginComplete,
} from "../scanJobs.js";
import { crawlSiteFromUrl } from "../siteCrawl.js";
import { testSiteLogin } from "../siteAuth.js";
import { capturePageFromUrl } from "../uiCapture.js";
import { captureScreenshotFromUrl } from "../screenshotCapture.js";

const router = Router();

function parseWait(value) {
  return Math.min(15000, Math.max(1000, parseInt(String(value ?? "5000"), 10) || 5000));
}

router.get("/scan-job/:jobId", (req, res) => {
  const job = getScanJob(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: "Scan job not found." });
  }
  res.json(job);
});

router.post("/continue-manual-login/:jobId", (req, res) => {
  const job = getScanJob(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: "Scan job not found." });
  }
  if (job.status !== "running") {
    return res.status(400).json({ error: "Scan is not waiting for login." });
  }
  signalManualLoginComplete(req.params.jobId);
  res.json({ ok: true });
});

router.post("/cancel-scan-job/:jobId", (req, res) => {
  const cancelled = cancelScanJob(req.params.jobId);
  if (!cancelled) {
    const job = getScanJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: "Scan job not found." });
    }
    return res.json({ cancelled: false, status: job.status });
  }
  res.json({ cancelled: true, status: "cancelled" });
});

router.post("/crawl-site", async (req, res) => {
  const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
  const scope = req.body?.scope === "full-site" ? "full-site" : "homepage";
  const auth = req.body?.auth ?? null;
  const liveScan = !!req.body?.liveScan;
  const customScanUrls = Array.isArray(req.body?.customScanUrls)
    ? req.body.customScanUrls.filter((u) => typeof u === "string")
    : [];
  const scanOnlyCustomUrls = !!req.body?.scanOnlyCustomUrls;

  if (!url) {
    return res.status(400).json({ error: "Missing url parameter." });
  }

  try {
    new URL(url);
  } catch {
    return res.status(400).json({ error: "Invalid URL." });
  }

  const jobId = createScanJob({ url, scope, liveScan });
  crawlSiteFromUrl(url, {
    auth,
    scope,
    liveScan,
    jobId,
    customScanUrls,
    scanOnlyCustomUrls,
  })
    .then((result) => completeScanJob(jobId, result))
    .catch((err) => {
      if (!isScanJobCancelled(jobId)) {
        failScanJob(jobId, err);
      }
    });

  res.json({ async: true, jobId, liveScan });
});

router.post("/test-site-login", async (req, res) => {
  const targetUrl = typeof req.body?.url === "string" ? req.body.url.trim() : "";
  const auth = req.body?.auth ?? null;

  if (!targetUrl) {
    return res.status(400).json({ error: "Missing url parameter." });
  }

  try {
    new URL(targetUrl);
  } catch {
    return res.status(400).json({ error: "Invalid URL." });
  }

  if (!auth?.enabled) {
    return res.status(400).json({ error: "Site login credentials are not configured." });
  }
  if (!auth?.manualLogin && (!auth?.username || !auth?.password)) {
    return res.status(400).json({ error: "Site login credentials are not configured." });
  }

  try {
    const result = await testSiteLogin(auth, targetUrl);
    if (!result.success) {
      return res.status(401).json(result);
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "Login test failed.",
      steps: [],
    });
  }
});

router.post("/capture-page", async (req, res) => {
  const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
  const wait = parseWait(req.body?.wait);
  const auth = req.body?.auth ?? null;

  if (!url) {
    return res.status(400).json({ error: "Missing url parameter." });
  }

  try {
    new URL(url);
  } catch {
    return res.status(400).json({ error: "Invalid URL." });
  }

  try {
    const result = await capturePageFromUrl(url, wait, auth);
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Page capture failed.",
    });
  }
});

router.post("/capture-screenshot", async (req, res) => {
  const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
  const wait = parseWait(req.body?.wait);
  const auth = req.body?.auth ?? null;

  if (!url) {
    return res.status(400).json({ error: "Missing url parameter." });
  }

  try {
    new URL(url);
  } catch {
    return res.status(400).json({ error: "Invalid URL." });
  }

  try {
    const result = await captureScreenshotFromUrl(url, wait, auth);
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Screenshot capture failed.",
    });
  }
});

export default router;
