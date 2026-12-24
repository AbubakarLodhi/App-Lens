/**
 * CI access tokens and CI batches (a set of monitor/test runs started by one CI job).
 */
import { createHash, randomBytes, randomUUID } from "crypto";
import { collection } from "../storage/collection.js";

const MAX_BATCHES_PER_TOKEN = 200;

const tokens = collection("ci_tokens", {
  file: "ci.json",
  key: "tokens",
  userField: "userId",
  sortField: "createdAt",
  lookupFields: ["hash"],
});
const batches = collection("ci_batches", {
  file: "ci.json",
  key: "batches",
  parentField: "tokenId",
  sortField: "createdAt",
});

const hash = (t) => createHash("sha256").update(t).digest("hex");
const withoutHash = ({ hash: _h, ...t }) => t;

export async function createToken(name, userId) {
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
  await tokens.insert(token);
  return { token: withoutHash(token), plain };
}

export async function listTokens(userId) {
  return (await tokens.list({ userId, order: "asc" })).map(withoutHash);
}

export async function deleteToken(id, userId) {
  const token = await tokens.get(id);
  if (!token || (userId && token.userId && token.userId !== userId)) return false;
  return tokens.remove(id);
}

/** Returns the token record for a plaintext CI token, or null. */
export async function verifyCiToken(plain) {
  if (!plain || !plain.startsWith("alci_")) return null;
  const token = await tokens.findOne("hash", hash(plain));
  if (!token) return null;
  // Record usage at most once a minute.
  if (!token.lastUsedAt || Date.now() - new Date(token.lastUsedAt).getTime() > 60_000) {
    await tokens.update(token.id, { lastUsedAt: new Date().toISOString() });
  }
  return token;
}

export async function createBatch(data) {
  const batch = { id: randomUUID(), createdAt: new Date().toISOString(), ...data };
  await batches.insert(batch);
  const old = (await batches.list({ parentId: batch.tokenId, order: "desc" })).slice(MAX_BATCHES_PER_TOKEN);
  if (old.length) await batches.removeMany({ ids: old.map((b) => b.id) });
  return batch;
}

export async function getBatch(id) {
  return batches.get(id);
}

export async function updateBatch(id, patch) {
  return batches.update(id, patch);
}

export { tokens as ciTokenCollection, batches as ciBatchCollection };
