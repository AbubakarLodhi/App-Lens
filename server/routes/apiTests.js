import { Router } from "express";
import { runApiTest, runApiTests } from "../apiTestRunner.js";
import { discoverApisFromUrl } from "../networkCapture.js";

const router = Router();

router.post("/api-tests/run", async (req, res) => {
  try {
    const body = req.body ?? {};

    if (Array.isArray(body.tests)) {
      if (body.tests.length === 0) {
        return res.status(400).json({ error: "Provide at least one test." });
      }
      if (body.tests.length > 50) {
        return res.status(400).json({ error: "Maximum 50 tests per run." });
      }
      const out = await runApiTests(body.tests);
      return res.json(out);
    }

    if (body.test && typeof body.test === "object") {
      const result = await runApiTest(body.test);
      return res.json({
        results: [result],
        summary: {
          total: 1,
          passed: result.passed ? 1 : 0,
          failed: result.passed ? 0 : 1,
          passRate: result.passed ? 100 : 0,
        },
      });
    }

    return res.status(400).json({
      error: "Send { test: {...} } or { tests: [...] }.",
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "API test run failed.",
    });
  }
});

router.post("/api-tests/discover", async (req, res) => {
  try {
    const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
    if (!url) {
      return res.status(400).json({ error: "Missing url." });
    }
    try {
      // eslint-disable-next-line no-new
      new URL(url);
    } catch {
      return res.status(400).json({ error: "Invalid URL." });
    }

    const apiCalls = await discoverApisFromUrl(url, {
      auth: req.body?.auth ?? null,
      waitMs: req.body?.waitMs,
    });
    const passed = apiCalls.filter((a) => a.passed).length;
    const failed = apiCalls.length - passed;
    res.json({
      apiCalls,
      summary: {
        total: apiCalls.length,
        passed,
        failed,
        passRate: apiCalls.length ? Math.round((passed / apiCalls.length) * 100) : 0,
      },
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "API discovery failed.",
    });
  }
});

export default router;
