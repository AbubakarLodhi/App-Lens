import type { LiveScanStep } from "../types";
import { apiUrl } from "./apiBase";
import { ScanCancelledError } from "./scanCancel";

export interface ScanJobSnapshot {
  id: string;
  status: "running" | "complete" | "error" | "cancelled";
  steps: LiveScanStep[];
  result?: unknown;
  error?: string | null;
  awaitingManualLogin?: boolean;
}

export async function continueManualLoginRemote(jobId: string): Promise<void> {
  const res = await fetch(apiUrl(`/api/continue-manual-login/${encodeURIComponent(jobId)}`), {
    method: "POST",
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || "Could not continue scan.");
  }
}

export async function fetchScanJob(jobId: string, signal?: AbortSignal): Promise<ScanJobSnapshot> {
  const res = await fetch(apiUrl(`/api/scan-job/${encodeURIComponent(jobId)}`), { signal });
  const data = (await res.json().catch(() => ({}))) as ScanJobSnapshot & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || "Could not load scan job status.");
  }
  return data;
}

export async function cancelScanJobRemote(jobId: string): Promise<void> {
  await fetch(apiUrl(`/api/cancel-scan-job/${encodeURIComponent(jobId)}`), {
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
  let closingSince: number | null = null;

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

    const lastMessage = job.steps[job.steps.length - 1]?.message ?? "";
    const isClosing = /closing chrome|forcing shutdown/i.test(lastMessage);
    if (isClosing) {
      if (closingSince == null) closingSince = Date.now();
      // Server force-kills after ~8s; allow a little buffer before failing the poll.
      if (Date.now() - closingSince > 45000) {
        throw new Error(
          "Scan finished capturing pages but Chrome did not close in time. Try Scan Now again.",
        );
      }
    } else {
      closingSince = null;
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
