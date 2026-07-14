import type { ProjectSiteAuth } from "../types";
import { postHeadlessApi } from "./headlessApi";
import { authPayload, isSiteAuthEnabled } from "./siteAuth";
import { resolveTargetUrl } from "./urlUtils";
import type { ColorSchemeEntry, ConsoleLogEntry, UIElementInfo } from "../types";

export interface PageCaptureResult {
  elements: UIElementInfo[];
  colors: ColorSchemeEntry[];
  consoleEntries: ConsoleLogEntry[];
  links: { url: string; text: string }[];
  html: string;
}

declare global {
  interface Window {
    applens?: {
      capturePage?: (
        url: string,
        waitMs?: number,
        auth?: ProjectSiteAuth | null,
      ) => Promise<PageCaptureResult>;
    };
  }
}

const DEFAULT_WAIT_MS = 5000;

export async function capturePageRemote(
  url: string,
  waitMs = DEFAULT_WAIT_MS,
  auth?: ProjectSiteAuth | null,
): Promise<PageCaptureResult> {
  const resolved = resolveTargetUrl(url);
  if (!resolved) {
    throw new Error("Invalid target URL.");
  }

  if (window.applens?.capturePage) {
    return window.applens.capturePage(
      resolved,
      waitMs,
      authPayload(auth ?? undefined, resolved),
    );
  }

  if (isSiteAuthEnabled(auth, resolved)) {
    const data = await postHeadlessApi<PageCaptureResult>("/api/capture-page", {
      url: resolved,
      wait: waitMs,
      auth,
    });
    return {
      elements: data.elements ?? [],
      colors: data.colors ?? [],
      consoleEntries: data.consoleEntries ?? [],
      links: data.links ?? [],
      html: data.html ?? "",
    };
  }

  const res = await fetch(
    `/api/capture-page?url=${encodeURIComponent(resolved)}&wait=${waitMs}`,
  );
  const data = (await res.json().catch(() => ({}))) as PageCaptureResult & { error?: string };

  if (!res.ok) {
    throw new Error(data.error || "Page capture failed.");
  }

  return {
    elements: data.elements ?? [],
    colors: data.colors ?? [],
    consoleEntries: data.consoleEntries ?? [],
    links: data.links ?? [],
    html: data.html ?? "",
  };
}
