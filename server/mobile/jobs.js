/** Shared mobile automation job store */

/** @type {Map<string, object>} */
const jobs = new Map();

export function getMobileJob(id) {
  return jobs.get(id) ?? null;
}

export function createMobileJob(meta = {}) {
  const id = `mob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const job = {
    id,
    status: "queued",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    steps: [],
    screenshots: [],
    screens: [],
    error: null,
    result: null,
    ...meta,
  };
  jobs.set(id, job);
  return job;
}

export function pushJobStep(job, message) {
  job.steps.push({ at: new Date().toISOString(), message });
  job.updatedAt = new Date().toISOString();
}
