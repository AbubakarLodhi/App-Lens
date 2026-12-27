import { Router } from "express";
import { randomUUID } from "crypto";
import {
  createUser,
  findUserByEmail,
  findUserById,
  findUserByProvider,
  toPublicUser,
  updateLastLogin,
  updateUserProfile,
  listUsers,
} from "../db.js";
import {
  decodeAppleToken,
  hashPassword,
  signToken,
  verifyGoogleToken,
  verifyPassword,
  verifyToken,
} from "../auth.js";

const router = Router();

function authResponse(user) {
  updateLastLogin(user.id);
  return {
    token: signToken(user.id),
    user: toPublicUser(findUserById(user.id)),
  };
}

router.post("/signup", (req, res) => {
  const { email, password, name } = req.body ?? {};

  if (!email?.trim() || !password || !name?.trim()) {
    return res.status(400).json({ error: "Name, email, and password are required." });
  }

  if (password.length < 6) {
    return res.status(400).json({ error: "Password must be at least 6 characters." });
  }

  if (findUserByEmail(email)) {
    return res.status(409).json({ error: "An account with this email already exists." });
  }

  const user = createUser({
    id: randomUUID(),
    email: email.trim(),
    name: name.trim(),
    passwordHash: hashPassword(password),
    provider: "email",
  });

  res.status(201).json(authResponse(user));
});

router.post("/login", (req, res) => {
  const { email, password } = req.body ?? {};

  if (!email?.trim() || !password) {
    return res.status(400).json({ error: "Email and password are required." });
  }

  const user = findUserByEmail(email);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: "Invalid email or password." });
  }

  res.json(authResponse(user));
});

router.post("/google", async (req, res) => {
  const { credential } = req.body ?? {};
  if (!credential) {
    return res.status(400).json({ error: "Google credential is required." });
  }

  const profile = await verifyGoogleToken(credential);
  if (!profile) {
    return res.status(401).json({ error: "Invalid Google token." });
  }

  let user =
    findUserByProvider("google", profile.providerId) ||
    findUserByEmail(profile.email);

  if (!user) {
    user = createUser({
      id: randomUUID(),
      email: profile.email,
      name: profile.name,
      provider: "google",
      providerId: profile.providerId,
      avatar: profile.avatar,
    });
  } else {
    // Always refresh Google name + photo on login (fixes old email-prefix / null avatar).
    user = updateUserProfile(user.id, {
      name: profile.name,
      avatar: profile.avatar,
      provider: "google",
      providerId: profile.providerId,
    });
  }

  res.json(authResponse(user));
});

router.post("/apple", (req, res) => {
  const { idToken, email, name } = req.body ?? {};

  if (!idToken) {
    return res.status(400).json({ error: "Apple identity token is required." });
  }

  const profile = decodeAppleToken(idToken);
  if (!profile) {
    return res.status(401).json({ error: "Invalid Apple token." });
  }

  const resolvedEmail = email || profile.email;
  const resolvedName = name || profile.name;

  let user = findUserByProvider("apple", profile.providerId);

  if (!user) {
    const existing = findUserByEmail(resolvedEmail);
    if (existing) {
      user = existing;
    } else {
      user = createUser({
        id: randomUUID(),
        email: resolvedEmail,
        name: resolvedName,
        provider: "apple",
        providerId: profile.providerId,
      });
    }
  }

  res.json(authResponse(user));
});

router.get("/me", (req, res) => {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Not authenticated." });

  const payload = verifyToken(token);
  if (!payload?.sub) return res.status(401).json({ error: "Invalid token." });

  const user = findUserById(payload.sub);
  if (!user) return res.status(401).json({ error: "User not found." });

  res.json({ user: toPublicUser(user) });
});

router.get("/users", (_req, res) => {
  res.json({ users: listUsers() });
});

export default router;
