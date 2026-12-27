import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, "..", "data");

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, "users.json");

function readDb() {
  if (!fs.existsSync(dbPath)) {
    return { users: [] };
  }
  try {
    return JSON.parse(fs.readFileSync(dbPath, "utf8"));
  } catch {
    return { users: [] };
  }
}

function writeDb(data) {
  fs.writeFileSync(dbPath, JSON.stringify(data, null, 2), "utf8");
}

export function findUserByEmail(email) {
  const db = readDb();
  return db.users.find((u) => u.email === email.toLowerCase()) ?? null;
}

export function findUserById(id) {
  const db = readDb();
  return db.users.find((u) => u.id === id) ?? null;
}

export function findUserByProvider(provider, providerId) {
  const db = readDb();
  return db.users.find((u) => u.provider === provider && u.provider_id === providerId) ?? null;
}

export function createUser({ id, email, name, passwordHash, provider, providerId, avatar }) {
  const db = readDb();
  const now = new Date().toISOString();
  const user = {
    id,
    email: email.toLowerCase(),
    name,
    password_hash: passwordHash ?? null,
    provider,
    provider_id: providerId ?? null,
    avatar: avatar ?? null,
    created_at: now,
    last_login_at: now,
  };
  db.users.push(user);
  writeDb(db);
  return user;
}

export function updateLastLogin(id) {
  const db = readDb();
  const user = db.users.find((u) => u.id === id);
  if (user) {
    user.last_login_at = new Date().toISOString();
    writeDb(db);
  }
}

/** Refresh display name / avatar / provider link (used on Google/Apple sign-in). */
export function updateUserProfile(id, { name, avatar, provider, providerId } = {}) {
  const db = readDb();
  const user = db.users.find((u) => u.id === id);
  if (!user) return null;

  if (typeof name === "string" && name.trim()) {
    user.name = name.trim();
  }
  if (avatar !== undefined) {
    user.avatar = avatar || null;
  }
  if (provider) {
    user.provider = provider;
  }
  if (providerId) {
    user.provider_id = providerId;
  }
  user.last_login_at = new Date().toISOString();
  writeDb(db);
  return user;
}

export function listUsers() {
  const db = readDb();
  return db.users.map((u) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    provider: u.provider,
    avatar: u.avatar,
    created_at: u.created_at,
    last_login_at: u.last_login_at,
  }));
}

export function toPublicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    provider: row.provider,
    avatar: row.avatar,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}
