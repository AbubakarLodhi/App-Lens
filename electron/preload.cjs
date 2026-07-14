const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("applens", {
  fetchPage: (url) => ipcRenderer.invoke("fetch-page", url),
  captureConsole: (url, waitMs) => ipcRenderer.invoke("capture-console", url, waitMs),
  capturePage: (url, waitMs, auth) => ipcRenderer.invoke("capture-page", url, waitMs, auth),
  crawlSite: (url, options) => ipcRenderer.invoke("crawl-site", url, options),
  captureScreenshot: (url, waitMs, auth) =>
    ipcRenderer.invoke("capture-screenshot", url, waitMs, auth),
  checkLink: (url) => ipcRenderer.invoke("check-link", url),
  focusApp: () => ipcRenderer.invoke("focus-app"),
});
