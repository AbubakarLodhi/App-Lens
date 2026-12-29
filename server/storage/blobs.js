/**
 * Image storage. Keys look like "monitoring/<monitorId>/<file>.png" or "nl-tests/<testId>/<file>.jpg".
 *  - File mode: data/<key> (the layout AppLens used before).
 *  - Postgres mode: the blobs table, so screenshots survive redeploys on hosts with ephemeral disks.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { DATA_DIR } from "./collection.js";
import { query, usePostgres } from "./postgres.js";

const KEY_RE = /^(monitoring|nl-tests|explore)\/[\w-]+\/[\w.-]+\.(png|jpg)$/;
const CACHE_DIR = path.join(os.tmpdir(), "applens-blobs");

export function isValidKey(key) {
  return typeof key === "string" && KEY_RE.test(key) && !key.includes("..");
}

export function contentTypeFor(key) {
  return key.endsWith(".jpg") ? "image/jpeg" : "image/png";
}

function check(key) {
  if (!isValidKey(key)) throw new Error(`Invalid image key: ${key}`);
}

export async function putBlob(key, buffer) {
  check(key);
  if (usePostgres()) {
    await query(
      `INSERT INTO blobs (key, content_type, size, data) VALUES ($1, $2, $3, $4)
       ON CONFLICT (key) DO UPDATE SET content_type = EXCLUDED.content_type, size = EXCLUDED.size, data = EXCLUDED.data`,
      [key, contentTypeFor(key), buffer.length, buffer],
    );
  } else {
    const p = path.join(DATA_DIR, key);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, buffer);
  }
  return key;
}

export async function getBlob(key) {
  if (!isValidKey(key)) return null;
  if (usePostgres()) {
    const { rows } = await query("SELECT data FROM blobs WHERE key = $1", [key]);
    return rows[0]?.data ?? null;
  }
  const p = path.join(DATA_DIR, key);
  return fs.existsSync(p) ? fs.readFileSync(p) : null;
}

export async function removeBlobs(keys) {
  const valid = keys.filter(isValidKey);
  if (!valid.length) return;
  if (usePostgres()) {
    await query("DELETE FROM blobs WHERE key = ANY($1)", [valid]);
    return;
  }
  for (const k of valid) fs.rmSync(path.join(DATA_DIR, k), { force: true });
}

/** Remove every blob under "monitoring/<id>/" or "nl-tests/<id>/". */
export async function removeBlobFolder(prefix) {
  if (!/^(monitoring|nl-tests|explore)\/[\w-]+$/.test(prefix)) throw new Error(`Invalid folder: ${prefix}`);
  if (usePostgres()) {
    await query("DELETE FROM blobs WHERE key LIKE $1", [`${prefix}/%`]);
    return;
  }
  fs.rmSync(path.join(DATA_DIR, prefix), { recursive: true, force: true });
}

/**
 * A real file path for a blob (the Claude CLI reads images from disk).
 * File mode returns the stored file; Postgres mode writes a temp copy.
 */
export async function blobToLocalFile(key) {
  if (!isValidKey(key)) return null;
  if (!usePostgres()) {
    const p = path.join(DATA_DIR, key);
    return fs.existsSync(p) ? p : null;
  }
  const data = await getBlob(key);
  if (!data) return null;
  const p = path.join(CACHE_DIR, key);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
  return p;
}

/** Send a blob as an HTTP response (404 when missing). */
export async function sendBlob(res, key, cacheControl = "private, max-age=86400") {
  const data = await getBlob(key).catch(() => null);
  if (!data) return res.status(404).json({ error: "Image not found." });
  res.set("Cache-Control", cacheControl);
  res.type(contentTypeFor(key)).send(data);
}
