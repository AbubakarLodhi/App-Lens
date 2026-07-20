import type { LiveScanStep } from "../types";
import { ScanCancelledError } from "./scanCancel";

export interface ScanJobSnapshot {
  id: string;
  status: "running" | "complete" | "error" | "cancelled";
  steps: LiveScanStep[];
  result?: unknown;
  error?: string | null;
  awaitingManualLogin?: boolean;
}

declare global {
  interface Window {
    applens?: {
      focusApp?: () => Promise<void>;
    };
  }
}

export async function continueManualLoginRemote(jobId: string): Promise<void> {
  const res = await fetch(`/api/continue-manual-login/${encodeURIComponent(jobId)}`, {
    method: "POST",
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || "Could not continue scan.");
  }
}

export async function fetchScanJob(jobId: string, signal?: AbortSignal): Promise<ScanJobSnapshot> {
  const res = await fetch(`/api/scan-job/${encodeURIComponent(jobId)}`, { signal });
  const data = (await res.json().catch(() => ({}))) as ScanJobSnapshot & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || "Could not load scan job status.");
  }
  return data;
}

export async function cancelScanJobRemote(jobId: string): Promise<void> {
  await fetch(`/api/cancel-scan-job/${encodeURIComponent(jobId)}`, {
    method: "POST",
  }).catch(() => {});
}

export async function waitForScanJob(
  jobId: string,
  onSteps?: (steps: LiveScanStep[]) => void,
  options?: {
    signal?: AbortSignal;
    pollMs?: number;
    onJobUpdate?: (job: ScanJobSnapshot) => void;
  },
): Promise<ScanJobSnapshot> {
  const pollMs = options?.pollMs ?? 450;
  const signal = options?.signal;

  while (true) {
    throwIfAborted(signal);

    const job = await fetchScanJob(jobId, signal);
    onSteps?.(job.steps);
    options?.onJobUpdate?.(job);

    if (job.status === "complete") return job;
    if (job.status === "cancelled") {
      throw new ScanCancelledError(job.error || "Scan cancelled");
    }
    if (job.status === "error") {
      throw new Error(job.error || "Scan failed.");
    }

    await sleep(pollMs, signal);
  }
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new ScanCancelledError();
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ScanCancelledError());
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new ScanCancelledError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function focusAppWindow(): Promise<void> {
  if (window.applens?.focusApp) {
    await window.applens.focusApp();
    return;
  }
  window.focus();
}
