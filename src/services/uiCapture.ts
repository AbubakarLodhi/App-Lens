import type { ColorSchemeEntry, ProjectSiteAuth, UIElementInfo } from "../types";
import { postHeadlessApi } from "./headlessApi";
import { isSiteAuthEnabled } from "./siteAuth";
import { resolveTargetUrl } from "./urlUtils";

export interface UiCaptureResult {
  elements: UIElementInfo[];
  colors: ColorSchemeEntry[];
}

declare global {
  interface Window {
    applens?: {
      captureUi?: (
        url: string,
        waitMs?: number,
        auth?: ProjectSiteAuth | null,
      ) => Promise<UiCaptureResult>;
    };
  }
}

export async function captureUiRemote(
  url: string,
  waitMs = 5000,
  auth?: ProjectSiteAuth | null,
): Promise<UiCaptureResult> {
  const resolved = resolveTargetUrl(url);
  if (!resolved) {
    throw new Error("Invalid target URL.");
  }

  if (window.applens?.captureUi) {
    return window.applens.captureUi(resolved, waitMs, auth ?? null);
  }

  if (isSiteAuthEnabled(auth, resolved)) {
    const data = await postHeadlessApi<UiCaptureResult>("/api/capture-ui", {
      url: resolved,
      wait: waitMs,
      auth,
    });
    return {
      elements: data.elements ?? [],
      colors: data.colors ?? [],
    };
  }

  const res = await fetch(
    `/api/capture-ui?url=${encodeURIComponent(resolved)}&wait=${waitMs}`,
  );
  const data = (await res.json().catch(() => ({}))) as UiCaptureResult & { error?: string };

  if (!res.ok) {
    if (res.status === 404) {
      throw new Error(
        "API server is outdated (missing /api/capture-ui). Restart: lsof -ti :3001 | xargs kill && npm run dev",
      );
    }
    throw new Error(data.error || "UI capture failed.");
  }

  return {
    elements: data.elements ?? [],
    colors: data.colors ?? [],
  };
}
