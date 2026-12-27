import { spawn } from "child_process";
import { existsSync, mkdtempSync } from "fs";
import { createServer } from "net";
import { tmpdir } from "os";
import { join } from "path";
import puppeteerCore from "puppeteer-core";

const CHROME_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
];

const DEFAULT_CLOSE_TIMEOUT_MS = 8000;

export function findChromeExecutable() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH && existsSync(process.env.PUPPETEER_EXECUTABLE_PATH)) {
    return process.env.PUPPETEER_EXECUTABLE_PATH;
  }
  return CHROME_PATHS.find((p) => existsSync(p)) ?? null;
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitForDebugPort(port, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return true;
    } catch {
      // Chrome still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error("Chrome did not start in time.");
}

function withTimeout(promise, timeoutMs, label = "operation") {
  let timer;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    }),
  ]);
}

/** Attach debug-port / PID so we can force-kill if close hangs. */
export function tagChromeProcess(browser, { port, child } = {}) {
  if (!browser) return browser;
  if (port != null) browser._applensDebugPort = port;
  if (child?.pid) browser._applensChromePid = child.pid;
  return browser;
}

function resolveChromePid(browser) {
  if (!browser) return null;
  if (browser._applensChromePid) return browser._applensChromePid;
  try {
    const proc = typeof browser.process === "function" ? browser.process() : null;
    return proc?.pid ?? null;
  } catch {
    return null;
  }
}

function forceKillChrome(browser) {
  const pid = resolveChromePid(browser);
  if (pid) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // already gone
    }
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already gone
    }
    return;
  }

  const port = browser?._applensDebugPort;
  if (!port || process.platform === "win32") return;

  try {
    spawn("sh", ["-c", `lsof -ti tcp:${port} 2>/dev/null | xargs kill -9 2>/dev/null`], {
      detached: true,
      stdio: "ignore",
    }).unref();
  } catch {
    // best effort
  }
}

/**
 * Close Chrome reliably. Large sites can hang forever on browser.close();
 * after timeout we disconnect and force-kill the process.
 */
export async function closeBrowserSafely(browser, options = {}) {
  if (!browser) return;
  const { timeoutMs = DEFAULT_CLOSE_TIMEOUT_MS, log } = options;

  try {
    const pages = await withTimeout(browser.pages(), 2000, "list pages").catch(() => []);
    await Promise.all(
      (pages || []).map((page) =>
        withTimeout(page.close({ runBeforeUnload: false }), 1500, "close page").catch(() => {}),
      ),
    );
  } catch {
    // continue to browser close
  }

  try {
    await withTimeout(browser.close(), timeoutMs, "browser.close");
    return;
  } catch (err) {
    log?.(
      `Chrome did not close cleanly (${err instanceof Error ? err.message : "timeout"}) — forcing shutdown.`,
    );
  }

  try {
    await browser.disconnect();
  } catch {
    // ignore
  }

  forceKillChrome(browser);
  await new Promise((resolve) => setTimeout(resolve, 300));
}

/** List open tabs via Chrome DevTools — no Puppeteer attach (Cloudflare-safe while waiting). */
export async function listChromeDebugTabs(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`);
  if (!res.ok) throw new Error("Could not read Chrome tabs.");
  return res.json();
}

export async function connectToChrome(port) {
  const browser = await puppeteerCore.connect({
    browserURL: `http://127.0.0.1:${port}`,
    defaultViewport: null,
  });
  return tagChromeProcess(browser, { port });
}

/**
 * Open real Chrome without Puppeteer attached — Cloudflare sees a normal browser.
 * Returns { port, userDataDir, child } after Chrome is ready.
 */
export async function launchDetachedChrome(startUrl, options = {}) {
  const executablePath = findChromeExecutable();
  if (!executablePath) {
    throw new Error("Google Chrome not found. Install Chrome or set PUPPETEER_EXECUTABLE_PATH.");
  }

  const port = options.port ?? (await getFreePort());
  const userDataDir =
    options.userDataDir ?? mkdtempSync(join(tmpdir(), "applens-chrome-"));

  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--start-maximized",
    "--disable-blink-features=AutomationControlled",
  ];
  if (startUrl) args.push(startUrl);

  const child = spawn(executablePath, args, {
    detached: true,
    stdio: "ignore",
  });
  child.unref();

  await waitForDebugPort(port);
  return { port, userDataDir, child };
}

export async function newPreparedPage(browser, options = {}) {
  const { skipPatches = false } = options;
  const pages = await browser.pages();
  const page = pages[0] ?? (await browser.newPage());
  if (!skipPatches) {
    await preparePage(page);
  }
  return page;
}

/**
 * Minimal page setup — avoid heavy stealth patches that can trigger Turnstile errors.
 */
export async function preparePage(page) {
  await page.setExtraHTTPHeaders({
    "Accept-Language": "en-US,en;q=0.9",
  });
}

export async function launchBrowser(options = {}) {
  const { headless = true, slowMo = 0 } = options;
  const executablePath = findChromeExecutable();
  if (!executablePath) {
    throw new Error(
      "Google Chrome not found. Install Chrome or set PUPPETEER_EXECUTABLE_PATH.",
    );
  }

  const args = [
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--disable-dev-shm-usage",
    "--window-size=1280,900",
    "--disable-blink-features=AutomationControlled",
  ];
  if (!headless) {
    args.push("--start-maximized");
  }

  return puppeteerCore.launch({
    headless,
    slowMo: headless ? 0 : slowMo,
    executablePath,
    ignoreDefaultArgs: ["--enable-automation"],
    defaultViewport: headless ? { width: 1280, height: 900 } : null,
    args,
  });
}
