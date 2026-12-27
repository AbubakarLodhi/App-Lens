import { randomUUID } from "crypto";
import { closeBrowserSafely } from "./puppeteerUtils.js";

const jobs = new Map();
const JOB_TTL_MS = 15 * 60 * 1000;

function pruneOldJobs() {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobs) {
    if (job.updatedAt < cutoff) jobs.delete(id);
  }
}

export function createScanJob(meta = {}) {
  pruneOldJobs();
  const id = randomUUID();
  const now = Date.now();
  jobs.set(id, {
    id,
    status: "running",
    steps: [],
    result: null,
    error: null,
    meta,
    browser: null,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

export function registerScanJobBrowser(jobId, browser) {
  const job = jobs.get(jobId);
  if (job) {
    job.browser = browser;
    job.updatedAt = Date.now();
  }
}

export function appendScanJobStep(jobId, message) {
  const job = jobs.get(jobId);
  if (!job) return;
  job.steps.push({ at: new Date().toISOString(), message });
  job.updatedAt = Date.now();
}

export function isScanJobCancelled(jobId) {
  const job = jobs.get(jobId);
  return job?.status === "cancelled";
}

export function cancelScanJob(jobId) {
  const job = jobs.get(jobId);
  if (!job || job.status !== "running") return false;

  job.status = "cancelled";
  job.error = "Scan cancelled by user.";
  job.updatedAt = Date.now();
  appendScanJobStep(jobId, "Scan cancelled — closing browser.");

  if (job.browser) {
    const browser = job.browser;
    job.browser = null;
    void closeBrowserSafely(browser, { timeoutMs: 5000 }).catch(() => {});
  }

  return true;
}

export function completeScanJob(jobId, result) {
  const job = jobs.get(jobId);
  if (!job || job.status === "cancelled") return;
  job.status = "complete";
  job.result = result;
  job.updatedAt = Date.now();
  appendScanJobStep(jobId, "Automation complete — closing browser.");
}

export function failScanJob(jobId, error) {
  const job = jobs.get(jobId);
  if (!job || job.status === "cancelled") return;
  job.status = "error";
  job.error = error instanceof Error ? error.message : String(error);
  job.updatedAt = Date.now();
  appendScanJobStep(jobId, `Automation failed: ${job.error}`);
}

export function setScanJobAwaitingLogin(jobId, awaiting = true) {
  const job = jobs.get(jobId);
  if (!job) return;
  job.awaitingManualLogin = awaiting;
  job.updatedAt = Date.now();
}

export function signalManualLoginComplete(jobId) {
  const job = jobs.get(jobId);
  if (!job) return false;
  job.manualLoginContinue = true;
  job.updatedAt = Date.now();
  appendScanJobStep(jobId, "Continue signal received — checking login...");
  return true;
}

export function consumeManualLoginContinue(jobId) {
  const job = jobs.get(jobId);
  if (!job?.manualLoginContinue) return false;
  job.manualLoginContinue = false;
  job.updatedAt = Date.now();
  return true;
}

export function getScanJob(jobId) {
  const job = jobs.get(jobId);
  if (!job) return null;
  return {
    id: job.id,
    status: job.status,
    steps: job.steps,
    result: job.result,
    error: job.error,
    meta: job.meta,
    awaitingManualLogin: !!job.awaitingManualLogin,
  };
}
