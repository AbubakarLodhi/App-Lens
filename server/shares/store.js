/**
 * Public share links for monitoring runs and plain-English test runs.
 */
import fs from "fs";
import path from "path";
import { randomBytes } from "crypto";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "..", "data");
const DB_PATH = path.join(DATA_DIR, "shares.json");

fs.mkdirSync(DATA_DIR, { recursive: true });

function readDb() {
  if (!fs.existsSync(DB_PATH)) return { shares: [] };
  try {
    return { shares: JSON.parse(fs.readFileSync(DB_PATH, "utf8")).shares ?? [] };
  } catch {
    return { shares: [] };
  }
}

function writeDb(data) {
  const tmp = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, DB_PATH);
}

export const SHARE_TYPES = ["monitor-run", "test-run"];

export function createShare({ type, runId, userId = null, expiresInDays = null }) {
  const db = readDb();
  const share = {
    token: randomBytes(18).toString("base64url"),
    type,
    runId,
    userId,
    createdAt: new Date().toISOString(),
    expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * 86_400_000).toISOString() : null,
    views: 0,
  };
  db.shares.push(share);
  writeDb(db);
  return share;
}

export function listShares({ type, runId }) {
  return readDb().shares.filter((s) => s.type === type && s.runId === runId);
}

export function getShare(token) {
  const share = readDb().shares.find((s) => s.token === token) ?? null;
  if (!share) return null;
  if (share.expiresAt && new Date(share.expiresAt).getTime() < Date.now()) return null;
  return share;
}

export function countView(token) {
  const db = readDb();
  const share = db.shares.find((s) => s.token === token);
  if (share) {
    share.views = (share.views ?? 0) + 1;
    share.lastViewedAt = new Date().toISOString();
    writeDb(db);
  }
}

export function deleteShare(token) {
  const db = readDb();
  const before = db.shares.length;
  db.shares = db.shares.filter((s) => s.token !== token);
  writeDb(db);
  return db.shares.length < before;
}
