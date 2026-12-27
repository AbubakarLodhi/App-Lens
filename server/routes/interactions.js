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
    const cappedTests = tests.slice(0, 40);
    const result = await runTestInteractions({ url, auth, wait, tests: cappedTests });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Test interaction run failed.";
    // Still return whatever we can so the client does not hang on empty body.
    if (/timed out/i.test(message)) {
      return res.status(504).json({ error: message, results: [] });
    }
    res.status(500).json({ error: message });
  }
});

export default router;
