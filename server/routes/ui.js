import { Router } from "express";
import { capturePageFromUrl, captureUiFromUrl } from "../uiCapture.js";

const router = Router();

router.get("/capture-ui", async (req, res) => {
  const url = typeof req.query.url === "string" ? req.query.url.trim() : "";
  const wait = Math.min(
    15000,
    Math.max(1000, parseInt(String(req.query.wait ?? "4000"), 10) || 4000),
  );

  if (!url) {
    return res.status(400).json({ error: "Missing url parameter." });
  }

  try {
    new URL(url);
  } catch {
    return res.status(400).json({ error: "Invalid URL." });
  }

  try {
    const result = await captureUiFromUrl(url, wait);
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "UI capture failed.",
    });
  }
});

router.get("/capture-page", async (req, res) => {
  const url = typeof req.query.url === "string" ? req.query.url.trim() : "";
  const wait = Math.min(
    15000,
    Math.max(1000, parseInt(String(req.query.wait ?? "5000"), 10) || 5000),
  );

  if (!url) {
    return res.status(400).json({ error: "Missing url parameter." });
  }

  try {
    new URL(url);
  } catch {
    return res.status(400).json({ error: "Invalid URL." });
  }

  try {
    const result = await capturePageFromUrl(url, wait);
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Page capture failed.",
    });
  }
});

export default router;
