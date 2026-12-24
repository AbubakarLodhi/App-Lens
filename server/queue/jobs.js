/**
 * Background jobs (monitor runs, plain-English test runs).
 *
 *  - REDIS_URL set: BullMQ queues in Redis. Any number of worker processes can run jobs
 *    (APPLENS_ROLE=worker, or `npm run worker`), and web processes only enqueue (APPLENS_ROLE=web).
 *    Scheduler ticks take a Redis lock so only one process enqueues scheduled runs.
 *  - Otherwise: an in-process FIFO queue, one job at a time per queue (the previous behaviour).
 */
import IORedis from "ioredis";
import { Queue, Worker } from "bullmq";
import { usePostgres } from "../storage/postgres.js";

export const useRedis = () => Boolean(process.env.REDIS_URL);

/** all (default) = serve HTTP and run jobs; web = only serve and enqueue; worker = only run jobs. */
export function role() {
  const r = String(process.env.APPLENS_ROLE || "all").toLowerCase();
  return ["web", "worker"].includes(r) ? r : "all";
}

export const runsJobs = () => role() !== "web";

let connection = null;
function redis() {
  if (!connection) {
    connection = new IORedis(process.env.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true });
    connection.on("error", (err) => console.error("[redis]", err.message));
  }
  return connection;
}

/** Split web/worker processes need shared storage. */
export function assertTopology() {
  if (role() !== "all" && !usePostgres()) {
    throw new Error(`APPLENS_ROLE=${role()} needs DATABASE_URL: separate web and worker processes can't share JSON files.`);
  }
  if (role() !== "all" && !useRedis()) {
    throw new Error(`APPLENS_ROLE=${role()} needs REDIS_URL so web processes can hand jobs to workers.`);
  }
}

const registry = new Map();

/**
 * Define a job type. handler(data) runs the job; it should record its own errors.
 * Returns { enqueue(data), startWorker() }.
 */
export function defineJob(name, handler, { concurrency = Number(process.env.WORKER_CONCURRENCY) || 1 } = {}) {
  if (registry.has(name)) return registry.get(name);

  const memory = { queue: [], active: 0 };
  let bullQueue = null;
  let worker = null;

  async function drainMemory() {
    while (memory.active < concurrency && memory.queue.length) {
      const data = memory.queue.shift();
      memory.active += 1;
      Promise.resolve()
        .then(() => handler(data))
        .catch((err) => console.error(`[jobs:${name}]`, err))
        .finally(() => {
          memory.active -= 1;
          void drainMemory();
        });
    }
  }

  const job = {
    name,
    async enqueue(data) {
      if (!useRedis()) {
        memory.queue.push(data);
        void drainMemory();
        return;
      }
      bullQueue ??= new Queue(name, { connection: redis(), prefix: "applens" });
      await bullQueue.add(name, data, { attempts: 1, removeOnComplete: 200, removeOnFail: 200 });
    },
    startWorker() {
      if (!useRedis() || worker || !runsJobs()) return;
      worker = new Worker(name, async (j) => handler(j.data), {
        connection: redis().duplicate(),
        prefix: "applens",
        concurrency,
        // A crashed worker's job is not retried: the run is marked failed by the stale-run check.
        maxStalledCount: 0,
        lockDuration: 120_000,
      });
      worker.on("failed", (j, err) => console.error(`[jobs:${name}] job ${j?.id} failed:`, err?.message));
      worker.on("error", (err) => console.error(`[jobs:${name}]`, err.message));
    },
  };
  registry.set(name, job);
  return job;
}

/** True for exactly one process per period: guards scheduler ticks across instances. */
export async function acquireLock(name, ttlMs) {
  if (!useRedis()) return true;
  const ok = await redis()
    .set(`applens:lock:${name}`, String(process.pid), "PX", ttlMs, "NX")
    .catch(() => null);
  return ok === "OK";
}


export function queueInfo() {
  return { mode: useRedis() ? "redis" : "memory", role: role(), storage: usePostgres() ? "postgres" : "files" };
}
