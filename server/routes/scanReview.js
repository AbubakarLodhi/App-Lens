import { Router } from "express";
import { verifyToken } from "../auth.js";
import { aiModel, aiProvider } from "../ai/claude.js";
import { reviewScan } from "../scanReview/review.js";

const router = Router();
/** One review at a time per user: the CLI is slow and shares one subscription. */
const busy = new Set();

function userIdFrom(req) {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  return token ? verifyToken(token)?.sub ?? null : null;
}

router.get("/scan-review/meta", (_req, res) => {
  const provider = aiProvider();
  res.json({ aiProvider: provider, model: provider === "off" ? null : aiModel(provider) });
});

router.post("/scan-review", async (req, res) => {
  const userId = userIdFrom(req);
  if (!userId) return res.status(401).json({ error: "Sign in to use Claude reviews." });
  if (busy.has(userId)) return res.status(429).json({ error: "A Claude review is already running. Wait for it to finish." });
  busy.add(userId);
  try {
    const review = await reviewScan(req.body ?? {});
    res.json({ review });
  } catch (error) {
    const msg = String(error?.message ?? error);
    const status = error?.status ?? (/not logged in|login/i.test(msg) ? 503 : 500);
    res.status(status).json({
      error: /not logged in|login/i.test(msg)
        ? "Claude CLI is not signed in on this machine. Run `claude` in a terminal and use /login."
        : msg,
    });
  } finally {
    busy.delete(userId);
  }
});

export default router;
