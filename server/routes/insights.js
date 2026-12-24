import { Router } from "express";
import { verifyToken } from "../auth.js";
import { healthSummary } from "../insights/health.js";

const router = Router();

function userIdFrom(req) {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  return token ? verifyToken(token)?.sub ?? null : null;
}

router.get("/insights/health", async (req, res) => {
  const days = Math.min(90, Math.max(7, Number(req.query.days) || 14));
  res.json(await healthSummary(userIdFrom(req), days));
});

export default router;
