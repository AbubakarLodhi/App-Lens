import { Router } from "express";
import { runTestInteractions } from "../testInteraction.js";

const router = Router();

function parseWait(value) {
  return Math.min(15000, Math.max(1000, parseInt(String(value ?? "5000"), 10) || 5000));
}

router.post("/run-test-interactions", async (req, res) => {
  const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
  const wait = parseWait(req.body?.wait);
  const auth = req.body?.auth ?? null;
  const tests = Array.isArray(req.body?.tests) ? req.body.tests : [];

  if (!url) {
    return res.status(400).json({ error: "Missing url parameter." });
  }

  try {
    new URL(url);
  } catch {
    return res.status(400).json({ error: "Invalid URL." });
  }

  if (tests.length === 0) {
    return res.status(400).json({ error: "No tests provided." });
  }

  try {
    const result = await runTestInteractions({ url, auth, wait, tests });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Test interaction run failed.",
    });
  }
});

export default router;
