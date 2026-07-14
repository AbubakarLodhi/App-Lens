import type { ProjectSiteAuth } from "../types";
import { postHeadlessApi } from "./headlessApi";
import { authPayload, isSiteAuthEnabled } from "./siteAuth";
import { resolveTargetUrl } from "./urlUtils";

export interface ScreenshotCaptureResult {
  previewDataUrl: string;
  fullDataUrl: string;
  width: number;
  height: number;
}

declare global {
  interface Window {
    applens?: {
      captureScreenshot?: (
        url: string,
        waitMs?: number,
        auth?: ProjectSiteAuth | null,
      ) => Promise<ScreenshotCaptureResult>;
    };
  }
}

export async function captureScreenshotRemote(
  url: string,
  waitMs = 5000,
  auth?: ProjectSiteAuth | null,
): Promise<ScreenshotCaptureResult> {
  const resolved = resolveTargetUrl(url);
  if (!resolved) {
    throw new Error("Invalid target URL.");
  }

  if (window.applens?.captureScreenshot) {
    return window.applens.captureScreenshot(
      resolved,
      waitMs,
      authPayload(auth ?? undefined, resolved),
    );
  }

  if (isSiteAuthEnabled(auth, resolved)) {
    return postHeadlessApi<ScreenshotCaptureResult>("/api/capture-screenshot", {
      url: resolved,
      wait: waitMs,
      auth,
    });
  }

  const params = new URLSearchParams({
    url: resolved,
    wait: String(waitMs),
  });

  const res = await fetch(`/api/capture-screenshot?${params}`);
  const data = (await res.json().catch(() => ({}))) as ScreenshotCaptureResult & { error?: string };

  if (!res.ok) {
    throw new Error(data.error || "Screenshot capture failed.");
  }

  return {
    previewDataUrl: data.previewDataUrl,
    fullDataUrl: data.fullDataUrl,
    width: data.width,
    height: data.height,
  };
}
