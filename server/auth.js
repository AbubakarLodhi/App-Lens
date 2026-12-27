import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

const JWT_SECRET = process.env.JWT_SECRET || "applens-dev-secret-change-in-production";
const JWT_EXPIRES = "7d";

export function hashPassword(password) {
  return bcrypt.hashSync(password, 10);
}

export function verifyPassword(password, hash) {
  if (!hash) return false;
  return bcrypt.compareSync(password, hash);
}

export function signToken(userId) {
  return jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}

export function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

export function decodeGoogleDevToken(credential) {
  if (!credential.endsWith(".dev")) return null;
  try {
    const payload = credential.split(".")[1];
    const padded = payload + "=".repeat((4 - (payload.length % 4)) % 4);
    const decoded = JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
    if (!decoded.email) return null;
    return {
      providerId: decoded.sub,
      email: decoded.email,
      name: decoded.name || decoded.email.split("@")[0],
      avatar: decoded.picture || null,
    };
  } catch {
    return null;
  }
}

function decodeJwtPayload(credential) {
  try {
    const parts = credential.split(".");
    if (parts.length < 2) return null;
    const padded = parts[1] + "=".repeat((4 - (parts[1].length % 4)) % 4);
    const json = Buffer.from(padded.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString(
      "utf8",
    );
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export async function verifyGoogleToken(credential) {
  const devProfile = decodeGoogleDevToken(credential);
  if (devProfile) return devProfile;

  const claims = decodeJwtPayload(credential);

  const res = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`,
  );
  if (!res.ok) return null;
  const data = await res.json();
  const email = data.email || claims?.email;
  if (!email) return null;

  const expectedAudience = (
    process.env.GOOGLE_CLIENT_ID ||
    process.env.VITE_GOOGLE_CLIENT_ID ||
    ""
  ).trim();
  if (
    expectedAudience.endsWith(".apps.googleusercontent.com") &&
    data.aud &&
    data.aud !== expectedAudience
  ) {
    return null;
  }

  const name =
    data.name ||
    claims?.name ||
    [claims?.given_name, claims?.family_name].filter(Boolean).join(" ").trim() ||
    email.split("@")[0];

  return {
    providerId: data.sub || claims?.sub,
    email,
    name,
    avatar: data.picture || claims?.picture || null,
  };
}

export function decodeAppleToken(idToken) {
  try {
    const payload = idToken.split(".")[1];
    const padded = payload + "=".repeat((4 - (payload.length % 4)) % 4);
    const decoded = JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
    return {
      providerId: decoded.sub,
      email: decoded.email || `apple_${decoded.sub}@privaterelay.appleid.com`,
      name: decoded.email?.split("@")[0] || "Apple User",
      avatar: null,
    };
  } catch {
    return null;
  }
}
