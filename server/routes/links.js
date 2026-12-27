import { Router } from "express";
import { checkAllLinksAuthenticated, checkLinkHttp } from "../linkCheck.js";

const router = Router();

router.get("/check-link", async (req, res) => {
  const url = typeof req.query.url === "string" ? req.query.url.trim() : "";

  if (!url) {
    return res.status(400).json({ error: "Missing url parameter." });
  }

  const result = await checkLinkHttp(url);
  res.json(result);
});

router.post("/check-links", async (req, res) => {
  const links = Array.isArray(req.body?.links) ? req.body.links : [];
  const auth = req.body?.auth ?? null;
  const cookieHeader = typeof req.body?.cookieHeader === "string" ? req.body.cookieHeader : "";

  if (links.length === 0) {
    return res.status(400).json({ error: "Missing links array." });
  }

  try {
    const results = await checkAllLinksAuthenticated(links, auth, { cookieHeader });
    res.json({ results });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Authenticated link check failed.",
    });
  }
});

export default router;
