// @ts-nocheck — Vite middleware imports untyped server/*.js modules for local API proxies.
import react from "@vitejs/plugin-react";
import type { IncomingMessage, ServerResponse } from "http";
import type { Plugin } from "vite";
import { defineConfig } from "vite";

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 2_000_000) {
        reject(new Error("Request body too large."));
      }
    });
    req.on("end", () => {
      try {
        resolve(data ? (JSON.parse(data) as Record<string, unknown>) : {});
      } catch {
        reject(new Error("Invalid JSON body."));
      }
    });
    req.on("error", reject);
  });
}

async function handleCheckLink(target: string, res: ServerResponse) {
  const { checkLinkHttp } = await import("./server/linkCheck.js");
  const result = await checkLinkHttp(target);
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(result));
}

async function handleCheckLinks(body: Record<string, unknown>, res: ServerResponse) {
  const { checkAllLinksAuthenticated } = await import("./server/linkCheck.js");
  const links = Array.isArray(body.links) ? body.links : [];
  const auth = body.auth ?? null;
  const cookieHeader = typeof body.cookieHeader === "string" ? body.cookieHeader : "";
  const results = await checkAllLinksAuthenticated(links, auth, { cookieHeader });
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ results }));
}

function parseWait(value: unknown) {
  return Math.min(15000, Math.max(1000, parseInt(String(value ?? "5000"), 10) || 5000));
}

function applensHeadlessProxy(): Plugin {
  return {
    name: "applens-headless-proxy",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = (req.url ?? "").split("?")[0];

        if (path === "/api/check-link" && req.method === "GET") {
          try {
            const reqUrl = new URL(req.url ?? "", "http://localhost");
            const target = reqUrl.searchParams.get("url");
            if (!target) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: "Missing url parameter." }));
              return;
            }
            await handleCheckLink(target, res);
          } catch (err) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : "Link check failed." }));
          }
          return;
        }

        if (path === "/api/check-links" && req.method === "POST") {
          try {
            const body = await readJsonBody(req);
            await handleCheckLinks(body, res);
          } catch (err) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : "Link check failed." }));
          }
          return;
        }

        if (path.startsWith("/api/scan-job/") && req.method === "GET") {
          try {
            const jobId = path.slice("/api/scan-job/".length);
            const { getScanJob } = await import("./server/scanJobs.js");
            const job = getScanJob(jobId);
            if (!job) {
              res.statusCode = 404;
              res.end(JSON.stringify({ error: "Scan job not found." }));
              return;
            }
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(job));
          } catch (err) {
            res.statusCode = 500;
            res.end(
              JSON.stringify({
                error: err instanceof Error ? err.message : "Scan job lookup failed.",
              }),
            );
          }
          return;
        }

        if (path.startsWith("/api/continue-manual-login/") && req.method === "POST") {
          try {
            const jobId = path.slice("/api/continue-manual-login/".length).replace(/\/$/, "");
            const { signalManualLoginComplete, getScanJob } = await import("./server/scanJobs.js");
            const job = getScanJob(jobId);
            if (!job) {
              res.statusCode = 404;
              res.end(JSON.stringify({ error: "Scan job not found." }));
              return;
            }
            if (job.status !== "running") {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: "Scan is not waiting for login." }));
              return;
            }
            signalManualLoginComplete(jobId);
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: true }));
          } catch (err) {
            res.statusCode = 500;
            res.end(
              JSON.stringify({
                error: err instanceof Error ? err.message : "Continue login failed.",
              }),
            );
          }
          return;
        }

        if (path.startsWith("/api/cancel-scan-job/") && req.method === "POST") {
          try {
            const jobId = path.slice("/api/cancel-scan-job/".length);
            const { cancelScanJob, getScanJob } = await import("./server/scanJobs.js");
            const cancelled = cancelScanJob(jobId);
            if (!cancelled) {
              const job = getScanJob(jobId);
              if (!job) {
                res.statusCode = 404;
                res.end(JSON.stringify({ error: "Scan job not found." }));
                return;
              }
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ cancelled: false, status: job.status }));
              return;
            }
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ cancelled: true, status: "cancelled" }));
          } catch (err) {
            res.statusCode = 500;
            res.end(
              JSON.stringify({
                error: err instanceof Error ? err.message : "Cancel scan failed.",
              }),
            );
          }
          return;
        }

        if (path === "/api/crawl-site" && req.method === "POST") {
          try {
            const body = await readJsonBody(req);
            const target = typeof body.url === "string" ? body.url.trim() : "";
            const scope = body.scope === "full-site" ? "full-site" : "homepage";
            const auth = body.auth ?? null;
            const liveScan = !!body.liveScan;
            const customScanUrls = Array.isArray(body.customScanUrls)
              ? body.customScanUrls.filter((u): u is string => typeof u === "string")
              : [];
            const scanOnlyCustomUrls = !!body.scanOnlyCustomUrls;

            if (!target) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: "Missing url parameter." }));
              return;
            }

            const { createScanJob, completeScanJob, failScanJob, isScanJobCancelled } =
              await import("./server/scanJobs.js");
            const { crawlSiteFromUrl } = await import("./server/siteCrawl.js");
            const jobId = createScanJob({ url: target, scope, liveScan });
            crawlSiteFromUrl(target, {
              auth,
              scope,
              liveScan,
              jobId,
              customScanUrls,
              scanOnlyCustomUrls,
            })
              .then((result) => completeScanJob(jobId, result))
              .catch((err) => {
                if (!isScanJobCancelled(jobId)) {
                  failScanJob(jobId, err);
                }
              });
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ async: true, jobId, liveScan }));
          } catch (err) {
            res.statusCode = 500;
            res.end(
              JSON.stringify({
                error: err instanceof Error ? err.message : "Site crawl failed.",
              }),
            );
          }
          return;
        }

        if (path === "/api/run-test-interactions" && req.method === "POST") {
          try {
            const body = await readJsonBody(req);
            const target = typeof body.url === "string" ? body.url.trim() : "";
            const wait = parseWait(body.wait);
            const auth = body.auth ?? null;
            const tests = Array.isArray(body.tests) ? body.tests : [];

            if (!target) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: "Missing url parameter." }));
              return;
            }

            const { runTestInteractions } = await import("./server/testInteraction.js");
            const result = await runTestInteractions({ url: target, auth, wait, tests });
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(result));
          } catch (err) {
            res.statusCode = 500;
            res.end(
              JSON.stringify({
                error: err instanceof Error ? err.message : "Test interaction run failed.",
              }),
            );
          }
          return;
        }

        const headlessPaths = [
          "/api/capture-page",
          "/api/capture-ui",
          "/api/capture-colors",
          "/api/capture-console",
          "/api/capture-screenshot",
        ];

        if (!headlessPaths.includes(path)) {
          return next();
        }

        try {
          if (req.method === "POST") {
            const body = await readJsonBody(req);
            const target = typeof body.url === "string" ? body.url.trim() : "";
            const wait = parseWait(body.wait);
            const auth = body.auth ?? null;

            if (!target) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: "Missing url parameter." }));
              return;
            }

            if (path === "/api/capture-screenshot") {
              const { captureScreenshotFromUrl } = await import("./server/screenshotCapture.js");
              const screenshot = await captureScreenshotFromUrl(target, wait, auth);
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify(screenshot));
              return;
            }

            const { capturePageFromUrl } = await import("./server/uiCapture.js");
            const result = await capturePageFromUrl(target, wait, auth);

            let responseBody: unknown = result;
            if (path === "/api/capture-colors") {
              responseBody = { colors: result.colors };
            } else if (path === "/api/capture-ui") {
              responseBody = { elements: result.elements, colors: result.colors };
            } else if (path === "/api/capture-console") {
              responseBody = { entries: result.consoleEntries };
            }

            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(responseBody));
            return;
          }

          if (req.method !== "GET") {
            return next();
          }

          const reqUrl = new URL(req.url ?? "", "http://localhost");
          const target = reqUrl.searchParams.get("url");
          const wait = parseWait(reqUrl.searchParams.get("wait"));

          if (!target) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: "Missing url parameter." }));
            return;
          }

          if (path === "/api/capture-screenshot") {
            const { captureScreenshotFromUrl } = await import("./server/screenshotCapture.js");
            const screenshot = await captureScreenshotFromUrl(target, wait);
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(screenshot));
            return;
          }

          const { capturePageFromUrl } = await import("./server/uiCapture.js");
          const result = await capturePageFromUrl(target, wait);

          let body: unknown = result;
          if (path === "/api/capture-colors") {
            body = { colors: result.colors };
          } else if (path === "/api/capture-ui") {
            body = { elements: result.elements, colors: result.colors };
          } else if (path === "/api/capture-console") {
            body = { entries: result.consoleEntries };
          }

          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(body));
        } catch (err) {
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : "Headless capture failed.",
            }),
          );
        }
      });
    },
  };
}

function applensFetchProxy(): Plugin {
  return {
    name: "applens-fetch-proxy",
    configureServer(server) {
      server.middlewares.use("/api/fetch-page", async (req, res) => {
        try {
          const reqUrl = new URL(req.url ?? "", "http://localhost");
          const target = reqUrl.searchParams.get("url");
          if (!target) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: "Missing url parameter" }));
            return;
          }

          const response = await fetch(target, {
            headers: {
              "User-Agent": "AppLens/1.0 QA Testing Tool",
              Accept: "text/html,application/xhtml+xml",
            },
            redirect: "follow",
          });

          const html = await response.text();
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ html, status: response.status }));
        } catch (err) {
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : "Fetch failed",
            }),
          );
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), applensHeadlessProxy(), applensFetchProxy()],
  server: {
    proxy: {
      "/api/auth": { target: "http://localhost:3001", changeOrigin: true },
      "/api/health": { target: "http://localhost:3001", changeOrigin: true },
      "/api/test-site-login": { target: "http://localhost:3001", changeOrigin: true },
      "/api/crawl-site": { target: "http://localhost:3001", changeOrigin: true },
      "/api/cancel-scan-job": { target: "http://localhost:3001", changeOrigin: true },
      "/api/continue-manual-login": { target: "http://localhost:3001", changeOrigin: true },
      "/api/scan-job": { target: "http://localhost:3001", changeOrigin: true },
      "/api/mobile": { target: "http://localhost:3001", changeOrigin: true },
      "/api/api-tests": { target: "http://localhost:3001", changeOrigin: true },
      "/api/monitor": { target: "http://localhost:3001", changeOrigin: true },
      "/api/nl-tests": { target: "http://localhost:3001", changeOrigin: true },
      "/api/insights": { target: "http://localhost:3001", changeOrigin: true },
      "/api/shares": { target: "http://localhost:3001", changeOrigin: true },
      "/api/ci": { target: "http://localhost:3001", changeOrigin: true },
      "/api/status-pages": { target: "http://localhost:3001", changeOrigin: true },
      "/api/public": { target: "http://localhost:3001", changeOrigin: true },
      "/api/scan-review": { target: "http://localhost:3001", changeOrigin: true },
      "/api/explore": { target: "http://localhost:3001", changeOrigin: true },
    },
  },
});
