import type { ConsoleLogEntry, ProjectSiteAuth } from "../types";
import { postHeadlessApi } from "./headlessApi";
import type { PageCaptureResult } from "./pageCapture";
import { isSiteAuthEnabled } from "./siteAuth";
import { resolveTargetUrl } from "./urlUtils";

declare global {
  interface Window {
    applens?: {
      fetchPage: (url: string) => Promise<{ html: string; status: number }>;
      captureConsole: (url: string, waitMs?: number) => Promise<ConsoleLogEntry[]>;
    };
  }
}

export async function captureConsoleRemote(
  url: string,
  waitMs = 5000,
  auth?: ProjectSiteAuth | null,
): Promise<ConsoleLogEntry[]> {
  const resolved = resolveTargetUrl(url);
  if (!resolved) {
    throw new Error("Invalid target URL.");
  }

  if (window.applens?.captureConsole) {
    return window.applens.captureConsole(resolved, waitMs);
  }

  if (isSiteAuthEnabled(auth, resolved)) {
    const data = await postHeadlessApi<PageCaptureResult>("/api/capture-page", {
      url: resolved,
      wait: waitMs,
      auth,
    });
    return data.consoleEntries ?? [];
  }

  const res = await fetch(
    `/api/capture-console?url=${encodeURIComponent(resolved)}&wait=${waitMs}`,
  );
  const data = (await res.json().catch(() => ({}))) as {
    entries?: ConsoleLogEntry[];
    error?: string;
  };

  if (!res.ok) {
    throw new Error(data.error || "Console capture failed.");
  }

  return data.entries ?? [];
}
