/**
 * CI access tokens and CI batches (a set of monitor/test runs started by one CI job).
 */
import fs from "fs";
import path from "path";
import { createHash, randomBytes, randomUUID } from "crypto";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "..", "data");
const DB_PATH = path.join(DATA_DIR, "ci.json");
const MAX_BATCHES = 200;

fs.mkdirSync(DATA_DIR, { recursive: true });

function readDb() {
  if (!fs.existsSync(DB_PATH)) return { tokens: [], batches: [] };
  try {
    const d = JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
    return { tokens: d.tokens ?? [], batches: d.batches ?? [] };
  } catch {
    return { tokens: [], batches: [] };
  }
}

function writeDb(data) {
  const tmp = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, DB_PATH);
}

const hash = (t) => createHash("sha256").update(t).digest("hex");

export function createToken(name, userId) {
  const db = readDb();
  const plain = `alci_${randomBytes(24).toString("base64url")}`;
  const token = {
    id: randomUUID(),
    name: String(name || "GitHub Actions").slice(0, 80),
    userId,
    hash: hash(plain),
    preview: `${plain.slice(0, 9)}…${plain.slice(-4)}`,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
  };
  db.tokens.push(token);
  writeDb(db);
  return { token, plain };
}

export function listTokens(userId) {
  return readDb()
    .tokens.filter((t) => !userId || !t.userId || t.userId === userId)
    .map(({ hash: _h, ...t }) => t);
}

export function deleteToken(id, userId) {
  const db = readDb();
  const before = db.tokens.length;
  db.tokens = db.tokens.filter((t) => !(t.id === id && (!userId || !t.userId || t.userId === userId)));
  writeDb(db);
  return db.tokens.length < before;
}

/** Returns the token record for a plaintext CI token, or null. */
export function verifyCiToken(plain) {
  if (!plain || !plain.startsWith("alci_")) return null;
  const db = readDb();
  const h = hash(plain);
  const token = db.tokens.find((t) => t.hash === h);
  if (!token) return null;
  token.lastUsedAt = new Date().toISOString();
  writeDb(db);
  return token;
}

export function createBatch(data) {
  const db = readDb();
  const batch = { id: randomUUID(), createdAt: new Date().toISOString(), ...data };
  db.batches.push(batch);
  if (db.batches.length > MAX_BATCHES) db.batches = db.batches.slice(-MAX_BATCHES);
  writeDb(db);
  return batch;
}

export function getBatch(id) {
  return readDb().batches.find((b) => b.id === id) ?? null;
}

export function updateBatch(id, patch) {
  const db = readDb();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) return null;
  Object.assign(batch, patch);
  writeDb(db);
  return batch;
}
