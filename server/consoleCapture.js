import { capturePageFromUrl, SCAN_RENDER_WAIT_MS } from "./uiCapture.js";

export async function captureConsoleFromUrl(url, waitMs = SCAN_RENDER_WAIT_MS) {
  const { consoleEntries } = await capturePageFromUrl(url, waitMs);
  return consoleEntries;
}
