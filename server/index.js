import cors from "cors";
import express from "express";
import authRoutes from "./routes/auth.js";
import consoleRoutes from "./routes/console.js";
import linkRoutes from "./routes/links.js";
import colorRoutes from "./routes/colors.js";
import uiRoutes from "./routes/ui.js";
import screenshotRoutes from "./routes/screenshot.js";
import headlessRoutes from "./routes/headless.js";
import interactionRoutes from "./routes/interactions.js";
import mobileRoutes from "./routes/mobile.js";
import apiTestRoutes from "./routes/apiTests.js";
import monitorRoutes from "./routes/monitor.js";
import { startScheduler } from "./monitoring/runner.js";
import nlTestRoutes from "./routes/nlTests.js";
import { startNlTests } from "./nlTests/executor.js";
import insightRoutes from "./routes/insights.js";
import shareRoutes from "./routes/shares.js";
import ciRoutes from "./routes/ci.js";
import statusRoutes from "./routes/status.js";
import scanReviewRoutes from "./routes/scanReview.js";
import exploreRoutes from "./routes/explore.js";
import "./db.js";

const PORT = process.env.PORT || 3001;
const app = express();

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "2mb" }));

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "AppLens API",
    capabilities: [
      "capture-page",
      "capture-ui",
      "capture-colors",
      "capture-console",
      "capture-screenshot",
      "check-link",
      "check-links",
      "run-test-interactions",
      "mobile-apk",
      "mobile-ios",
      "api-tests",
      "visual-monitoring",
      "plain-english-tests",
    ],
  });
});

app.use("/api/auth", authRoutes);
app.use("/api", consoleRoutes);
app.use("/api", linkRoutes);
app.use("/api", colorRoutes);
app.use("/api", uiRoutes);
app.use("/api", screenshotRoutes);
app.use("/api", headlessRoutes);
app.use("/api", interactionRoutes);
app.use("/api", mobileRoutes);
app.use("/api", apiTestRoutes);
app.use("/api", monitorRoutes);
app.use("/api", nlTestRoutes);
app.use("/api", insightRoutes);
app.use("/api", shareRoutes);
app.use("/api", ciRoutes);
app.use("/api", statusRoutes);
app.use("/api", scanReviewRoutes);
app.use("/api", exploreRoutes);

app.get("/", (_req, res) => {
  res.type("html").send(`<!DOCTYPE html>
<html>
<head><title>AppLens API</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 520px; margin: 60px auto; padding: 0 20px; color: #111; }
  h1 { color: #2563eb; }
  a { color: #2563eb; }
  code { background: #f3f4f6; padding: 2px 6px; border-radius: 4px; }
</style>
</head>
<body>
  <h1>AppLens API Server</h1>
  <p>This is the <strong>backend API</strong> (port ${PORT}). It does not serve the app UI.</p>
  <p>Open the AppLens app here instead:</p>
  <p><a href="http://localhost:5173">http://localhost:5173</a></p>
  <p>API status: <a href="/api/health">/api/health</a></p>
</body>
</html>`);
});

app.use((_req, res) => {
  res.status(404).json({
    error: "Not found",
    hint: "Use http://localhost:5173 for the AppLens app. API routes start with /api/",
  });
});

const server = app.listen(PORT, () => {
  console.log(`AppLens API running on http://localhost:${PORT}`);
  console.log(`Open the app at http://localhost:5173`);
  startScheduler();
  startNlTests();
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(
      `Port ${PORT} is already in use. Free it and restart:\n` +
        `  lsof -ti :${PORT} | xargs kill -9\n` +
        `  npm run dev`,
    );
    // Exit so Vite proxy errors are obvious; user should restart npm run dev.
    process.exit(1);
  }
  throw err;
});

// Keep process alive clearly if listen somehow closes unexpectedly under --watch.
server.on("close", () => {
  console.error("AppLens API server closed.");
});

// Always exit on SIGTERM/SIGINT. Playwright adds its own SIGTERM handler while a browser is open,
// which stops Node's default exit, so `node --watch` restarts hung on "Waiting for graceful termination".
let shuttingDown = false;
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.close();
    server.closeAllConnections?.();
    // Give Playwright a moment to close its browsers, then exit.
    setTimeout(() => process.exit(0), 1500).unref();
  });
}
