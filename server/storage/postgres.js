/**
 * Postgres connection + schema for AppLens feature data (monitoring, plain-English tests,
 * shares, CI, status pages, Claude explorations) and stored images. Enabled when DATABASE_URL is set.
 */
import pg from "pg";

export const usePostgres = () => Boolean(process.env.DATABASE_URL);

/** Every document table has the same shape: id, owner/parent columns for lookups, a sort time and the JSON document. */
export const TABLES = [
  "monitors",
  "monitor_runs",
  "nl_tests",
  "nl_test_runs",
  "shares",
  "ci_tokens",
  "ci_batches",
  "status_pages",
  "status_checks",
  "explore_runs",
];

let pool = null;
let ready = null;

function sslOption(url) {
  if (process.env.PGSSL === "0") return false;
  if (process.env.PGSSL === "1" || /sslmode=(require|verify)/.test(url)) return { rejectUnauthorized: false };
  return false;
}

export function getPool() {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    pool = new pg.Pool({
      connectionString: url,
      ssl: sslOption(url),
      max: Number(process.env.PG_POOL_MAX) || 10,
      idleTimeoutMillis: 30_000,
    });
    pool.on("error", (err) => console.error("[postgres] idle client error:", err.message));
  }
  return pool;
}

const SCHEMA = [
  ...TABLES.map(
    (t) => `CREATE TABLE IF NOT EXISTS ${t} (
      id text PRIMARY KEY,
      parent_id text,
      user_id text,
      sort_at timestamptz NOT NULL DEFAULT now(),
      data jsonb NOT NULL
    )`,
  ),
  ...TABLES.flatMap((t) => [
    `CREATE INDEX IF NOT EXISTS ${t}_parent_sort ON ${t} (parent_id, sort_at DESC)`,
    `CREATE INDEX IF NOT EXISTS ${t}_user ON ${t} (user_id)`,
  ]),
  "CREATE UNIQUE INDEX IF NOT EXISTS status_pages_slug ON status_pages ((data->>'slug'))",
  "CREATE UNIQUE INDEX IF NOT EXISTS ci_tokens_hash ON ci_tokens ((data->>'hash'))",
  `CREATE TABLE IF NOT EXISTS blobs (
    key text PRIMARY KEY,
    content_type text NOT NULL,
    size integer NOT NULL,
    data bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
];

/** Create tables once per process (idempotent). */
export function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      const client = await getPool().connect();
      try {
        // Serialize schema creation across processes starting at the same time.
        await client.query("SELECT pg_advisory_lock(727001)");
        for (const sql of SCHEMA) await client.query(sql);
      } finally {
        await client.query("SELECT pg_advisory_unlock(727001)").catch(() => {});
        client.release();
      }
    })().catch((err) => {
      ready = null;
      throw new Error(`Could not prepare the Postgres database: ${err.message}`);
    });
  }
  return ready;
}

export async function query(sql, params = []) {
  await ensureSchema();
  return getPool().query(sql, params);
}

/** Run fn(client) inside a transaction. */
export async function transaction(fn) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function closePostgres() {
  if (pool) await pool.end().catch(() => {});
  pool = null;
  ready = null;
}
