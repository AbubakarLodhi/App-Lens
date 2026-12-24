/**
 * Public share links for monitoring runs and plain-English test runs.
 */
import { randomBytes } from "crypto";
import { collection } from "../storage/collection.js";

const shares = collection("shares", {
  file: "shares.json",
  key: "shares",
  idField: "token",
  parentField: "runId",
  userField: "userId",
  sortField: "createdAt",
});

export const SHARE_TYPES = ["monitor-run", "test-run"];

export async function createShare({ type, runId, userId = null, expiresInDays = null }) {
  const share = {
    token: randomBytes(18).toString("base64url"),
    type,
    runId,
    userId,
    createdAt: new Date().toISOString(),
    expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * 86_400_000).toISOString() : null,
    views: 0,
  };
  return shares.insert(share);
}

export async function listShares({ type, runId }) {
  return (await shares.list({ parentId: runId, order: "asc" })).filter((s) => s.type === type);
}

/** The share, or null when it doesn't exist or has expired. */
export async function getShare(token) {
  if (typeof token !== "string" || !/^[\w-]{10,64}$/.test(token)) return null;
  const share = await shares.get(token);
  if (!share) return null;
  if (share.expiresAt && new Date(share.expiresAt).getTime() < Date.now()) return null;
  return share;
}

export async function countView(token) {
  await shares.update(token, (s) => ({ views: (s.views ?? 0) + 1, lastViewedAt: new Date().toISOString() }));
}

export async function deleteShare(token) {
  return shares.remove(token);
}

export { shares as shareCollection };
