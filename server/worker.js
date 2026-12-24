/**
 * Background worker: runs monitor and plain-English test jobs from Redis, without serving HTTP.
 *
 *   APPLENS_ROLE=worker DATABASE_URL=... REDIS_URL=... node server/worker.js
 *
 * Pair it with web processes started with APPLENS_ROLE=web. Both share Postgres and Redis.
 */
import { assertTopology, queueInfo } from "./queue/jobs.js";
import { startScheduler } from "./monitoring/runner.js";
import { startNlTests } from "./nlTests/executor.js";
import { ensureSchema, usePostgres } from "./storage/postgres.js";

process.env.APPLENS_ROLE ||= "worker";

try {
  assertTopology();
  if (usePostgres()) await ensureSchema();
} catch (err) {
  console.error(`[worker] ${err.message}`);
  process.exit(1);
}

startScheduler();
startNlTests();
console.log(`[worker] AppLens worker started (${JSON.stringify(queueInfo())})`);

// Keep the process alive; BullMQ workers hold their own connections.
setInterval(() => {}, 1 << 30);
