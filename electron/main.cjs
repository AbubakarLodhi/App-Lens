const { app, BrowserWindow, desktopCapturer, ipcMain, session } = require("electron");

const LEVEL_MAP = ["debug", "info", "warn", "error"];

const BENIGN_RESOURCE_PATTERNS = [
  /favicon\.ico/i,
  /apple-touch-icon/i,
  /manifest\.json/i,
  /site\.webmanifest/i,
];

function toEntry(url, level, message, kind) {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    level: LEVEL_MAP[level] ?? "log",
    message,
    timestamp: new Date().toISOString(),
    source: url,
    kind,
  };
}

function isBenignResource(resourceUrl) {
  return BENIGN_RESOURCE_PATTERNS.some((pattern) => pattern.test(resourceUrl));
}

async function captureConsoleInWindow(url, waitMs = 4000) {
  return new Promise((resolve, reject) => {
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
      },
    });

    const entries = [];
    let settled = false;

    const finish = (result, isError = false) => {
      if (settled) return;
      settled = true;
      if (!win.isDestroyed()) win.destroy();
      if (isError) reject(result);
      else resolve(result);
    };

    win.webContents.on("console-message", (_event, level, message) => {
      if (message.includes("Failed to load resource")) return;
      entries.push(toEntry(url, level, message, "script"));
    });

    win.webContents.on("did-fail-load", (_event, _code, errorDescription) => {
      entries.push(toEntry(url, 3, `Page load failed: ${errorDescription}`, "page"));
    });

    win.webContents.session.webRequest.onCompleted({ urls: ["<all_urls>"] }, (details) => {
      if (details.statusCode < 400 || details.resourceType === "mainFrame") return;
      const resourceUrl = details.url;
      if (isBenignResource(resourceUrl)) {
        entries.push(
          toEntry(
            url,
            2,
            `Minor sub-resource missing (HTTP ${details.statusCode}): ${resourceUrl} — page itself loaded fine`,
            "resource",
          ),
        );
      } else {
        entries.push(
          toEntry(url, details.statusCode >= 500 ? 3 : 2, `Sub-resource HTTP ${details.statusCode}: ${resourceUrl}`, "resource"),
        );
      }
    });

    win.webContents.on("did-finish-load", async () => {
      const title = win.webContents.getTitle();
      entries.unshift(
        toEntry(url, 1, `Page loaded successfully${title ? ` — ${title}` : ""}`, "page"),
      );
      setTimeout(() => finish(entries), waitMs);
    });

    setTimeout(() => finish(entries), waitMs + 20000);

    win.loadURL(url).catch((err) => finish(err, true));
  });
}

let mainWindow = null;

const createWindow = () => {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: "AppLens",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: `${__dirname}/preload.cjs`,
    },
  });

  win.loadURL("http://localhost:5173");
  mainWindow = win;
};

ipcMain.handle("fetch-page", async (_event, url) => {
  const response = await fetch(url, {
    headers: { "User-Agent": "AppLens/1.0 QA Testing Tool" },
    redirect: "follow",
  });
  const html = await response.text();
  return { html, status: response.status };
});

ipcMain.handle("capture-console", async (_event, url, waitMs = 4000) => {
  return captureConsoleInWindow(url, waitMs);
});

ipcMain.handle("check-link", async (_event, url) => {
  const { checkLinkHttp } = await import("../server/linkCheck.js");
  return checkLinkHttp(url);
});

ipcMain.handle("capture-page", async (_event, url, waitMs = 5000, auth = null) => {
  const { capturePageFromUrl } = await import("../server/uiCapture.js");
  return capturePageFromUrl(url, waitMs, auth);
});

ipcMain.handle("focus-app", async () => {
  const win = mainWindow ?? BrowserWindow.getAllWindows()[0];
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
});

ipcMain.handle("crawl-site", async (_event, url, options = {}) => {
  const { crawlSiteFromUrl } = await import("../server/siteCrawl.js");
  return crawlSiteFromUrl(url, {
    auth: options.auth ?? null,
    scope: options.scope === "full-site" ? "full-site" : "homepage",
  });
});

ipcMain.handle("capture-screenshot", async (_event, url, waitMs = 5000, auth = null) => {
  const { captureScreenshotFromUrl } = await import("../server/screenshotCapture.js");
  return captureScreenshotFromUrl(url, waitMs, auth);
});

function setupDisplayMedia() {
  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      desktopCapturer
        .getSources({ types: ["screen", "window"] })
        .then((sources) => {
          if (sources.length > 0) {
            callback({ video: sources[0], audio: "loopback" });
            return;
          }
          callback({});
        })
        .catch(() => callback({}));
    },
    { useSystemPicker: true },
  );

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (
      permission === "media" ||
      permission === "display-capture" ||
      permission === "mediaKeySystem"
    ) {
      callback(true);
      return;
    }
    callback(false);
  });
}

app.whenReady().then(() => {
  setupDisplayMedia();
  createWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
