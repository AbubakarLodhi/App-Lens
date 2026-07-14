import { existsSync } from "fs";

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

export function findChromeExecutable() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH && existsSync(process.env.PUPPETEER_EXECUTABLE_PATH)) {
    return process.env.PUPPETEER_EXECUTABLE_PATH;
  }
  return CHROME_PATHS.find((p) => existsSync(p)) ?? null;
}

export async function launchBrowser(options = {}) {
  const { headless = true, slowMo = 0 } = options;
  const executablePath = findChromeExecutable();
  if (!executablePath) {
    throw new Error(
      "Google Chrome not found. Install Chrome or set PUPPETEER_EXECUTABLE_PATH.",
    );
  }

  let puppeteer;
  try {
    puppeteer = await import("puppeteer-core");
  } catch {
    throw new Error("puppeteer-core is not installed.");
  }

  const args = ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"];
  if (!headless) {
    args.push("--start-maximized");
  }

  return puppeteer.default.launch({
    headless,
    slowMo: headless ? 0 : slowMo,
    executablePath,
    defaultViewport: headless ? { width: 1280, height: 900 } : null,
    args,
  });
}
