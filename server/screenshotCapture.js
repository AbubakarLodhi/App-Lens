import { SCAN_RENDER_WAIT_MS } from "./uiCapture.js";
import { autoScrollPage } from "./pageScroll.js";
import { launchBrowser } from "./puppeteerUtils.js";
import { isAuthEnabled, performLogin } from "./siteAuth.js";

const VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 900;

async function preparePageForScreenshot(page) {
  await page.evaluate(() => {
    if (document.getElementById("applens-screenshot-fix")) return;

    const style = document.createElement("style");
    style.id = "applens-screenshot-fix";
    style.textContent = `
      html, body {
        overflow-x: hidden !important;
        max-width: 100vw !important;
        width: 100% !important;
      }
      .skills-track,
      [class*="marquee"],
      [class*="track"] {
        max-width: 100vw !important;
        overflow: hidden !important;
      }
      header,
      nav,
      [class*="header"],
      [class*="nav"],
      [class*="navbar"] {
        position: relative !important;
        top: auto !important;
      }
      * {
        animation-play-state: paused !important;
        transition: none !important;
      }
    `;
    document.head.appendChild(style);
  });
}

async function measureContentBounds(page) {
  return page.evaluate(() => {
    const width = Math.min(
      document.documentElement.clientWidth || window.innerWidth,
      window.innerWidth,
    );

    let maxBottom = 0;
    const selectors = "section, footer, header, nav, main, article";

    document.querySelectorAll(selectors).forEach((el) => {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
        return;
      }

      const rect = el.getBoundingClientRect();
      if (rect.height < 4) return;

      const bottom = rect.bottom + window.scrollY;
      if (bottom > maxBottom && bottom < 50000) {
        maxBottom = bottom;
      }
    });

    if (!maxBottom) {
      maxBottom = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
    }

    return {
      width: Math.round(width),
      height: Math.ceil(maxBottom + 8),
    };
  });
}

async function loadPageForScreenshot(page, url, waitMs) {
  await page.setViewport({
    width: VIEWPORT_WIDTH,
    height: VIEWPORT_HEIGHT,
    deviceScaleFactor: 1,
  });

  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  } catch {
    await page.goto(url, { waitUntil: "load", timeout: 30000 }).catch(() => {});
  }

  await page
    .waitForFunction(() => document.body?.innerText?.trim().length > 20, { timeout: 15000 })
    .catch(() => {});

  await page.waitForSelector("h1, main, section", { timeout: 10000 }).catch(() => {});

  await new Promise((resolve) => setTimeout(resolve, waitMs));
  await page.waitForNetworkIdle({ idleTime: 500, timeout: 5000 }).catch(() => {});

    await autoScrollPage(page);
    await preparePageForScreenshot(page);
    await revealAllSections(page);
    await new Promise((resolve) => setTimeout(resolve, 800));
}

async function revealAllSections(page) {
  const sectionIds = ["#portfolio", "#experience", "#skills", "#works", "#contact", "footer"];
  for (const selector of sectionIds) {
    await page
      .evaluate((sel) => {
        document.querySelector(sel)?.scrollIntoView({ behavior: "instant", block: "start" });
      }, selector)
      .catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await new Promise((resolve) => setTimeout(resolve, 300));
}

async function captureViewportChunks(page, totalHeight) {
  const chunks = [];

  for (let scrollY = 0; scrollY < totalHeight; scrollY += VIEWPORT_HEIGHT) {
    const clipHeight = Math.min(VIEWPORT_HEIGHT, totalHeight - scrollY);

    await page.evaluate((y) => window.scrollTo(0, y), scrollY);
    await new Promise((resolve) => setTimeout(resolve, 400));

    // clip.y must be page-relative; use scrollY so each chunk captures the correct region
    const base64 = await page.screenshot({
      type: "png",
      encoding: "base64",
      clip: { x: 0, y: scrollY, width: VIEWPORT_WIDTH, height: clipHeight },
    });

    chunks.push({ y: scrollY, height: clipHeight, base64 });
  }

  return chunks;
}

async function stitchChunks(browser, width, totalHeight, chunks) {
  const stitchPage = await browser.newPage();
  await stitchPage.setViewport({ width: 1, height: 1 });
  await stitchPage.setContent(
    "<!DOCTYPE html><html><body><canvas id='c'></canvas></body></html>",
    { waitUntil: "domcontentloaded" },
  );

  await stitchPage.evaluate(
    (w, h) => {
      const canvas = document.getElementById("c");
      canvas.width = w;
      canvas.height = h;
    },
    width,
    totalHeight,
  );

  for (const chunk of chunks) {
    await stitchPage.evaluate(
      (b64, y) =>
        new Promise((resolve, reject) => {
          const canvas = document.getElementById("c");
          const ctx = canvas.getContext("2d");
          const img = new Image();
          img.onload = () => {
            ctx.drawImage(img, 0, y);
            resolve();
          };
          img.onerror = reject;
          img.src = `data:image/png;base64,${b64}`;
        }),
      chunk.base64,
      chunk.y,
    );
  }

  const fullDataUrl = await stitchPage.evaluate(() => {
    const canvas = document.getElementById("c");
    return canvas.toDataURL("image/png");
  });

  await stitchPage.close();
  return fullDataUrl;
}

export async function captureScreenshotFromUrl(url, waitMs = SCAN_RENDER_WAIT_MS, auth = null) {
  const browser = await launchBrowser();

  try {
    const page = await browser.newPage();
    if (isAuthEnabled(auth)) {
      await performLogin(page, { ...auth, targetUrl: url }, { navigateToTarget: true });
      await page
        .waitForFunction(() => document.body?.innerText?.trim().length > 20, { timeout: 15000 })
        .catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    } else {
      await loadPageForScreenshot(page, url, waitMs);
    }

    const bounds = await measureContentBounds(page);
    const chunks = await captureViewportChunks(page, bounds.height);
    const fullDataUrl = await stitchChunks(browser, bounds.width, bounds.height, chunks);

    await page.evaluate((y) => window.scrollTo(0, y), 0);
    await new Promise((resolve) => setTimeout(resolve, 200));

    const previewBase64 = await page.screenshot({
      type: "png",
      encoding: "base64",
      fullPage: false,
    });

    return {
      previewDataUrl: `data:image/png;base64,${previewBase64}`,
      fullDataUrl,
      width: bounds.width,
      height: bounds.height,
    };
  } finally {
    await browser.close();
  }
}
