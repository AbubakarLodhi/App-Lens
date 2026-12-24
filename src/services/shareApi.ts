import { apiUrl } from "./apiBase";

export type ShareType = "monitor-run" | "test-run";

export interface Share {
  token: string;
  type: ShareType;
  runId: string;
  createdAt: string;
  expiresAt: string | null;
  views: number;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem("applens-auth-token");
  const res = await fetch(apiUrl(`/api${path}`), {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const shareApi = {
  list: (type: ShareType, runId: string) =>
    request<{ shares: Share[] }>(`/shares?type=${type}&runId=${encodeURIComponent(runId)}`).then((d) => d.shares),
  create: (type: ShareType, runId: string, expiresInDays: number | null) =>
    request<{ share: Share }>("/shares", { method: "POST", body: JSON.stringify({ type, runId, expiresInDays }) }).then(
      (d) => d.share,
    ),
  revoke: (token: string) => request<{ ok: boolean }>(`/shares/${token}`, { method: "DELETE" }),
};

export function shareLink(token: string) {
  return `${window.location.origin}/share/${token}`;
}

export interface PublicReport {
  type: ShareType;
  title: string;
  status: "passed" | "failed" | "error" | "running";
  startedAt: string;
  finishedAt: string | null;
  trigger: string;
  startUrl?: string;
  summary?: Record<string, number> | null;
  ai?: { verdict?: string; headline?: string; summary?: string; findings?: { severity: string; title: string; explanation: string; suggestedFix?: string; likelyIntentional: boolean }[] } | null;
  analysis?: { verdict?: string; explanation?: string; suggestedFix?: string } | null;
  consoleErrors?: string[];
  results?: {
    key: string;
    url: string;
    viewport: string;
    status: string;
    review: string | null;
    mismatchPercent: number | null;
    error: string | null;
    newConsoleErrors: string[];
    brokenLinks: { url: string; status: number; text: string }[];
    current: string | null;
    baseline: string | null;
    diff: string | null;
  }[];
  steps?: {
    index: number;
    action: string;
    target: string;
    value: string;
    description: string;
    status: string;
    error: string | null;
    durationMs: number;
    screenshot: string | null;
  }[];
}

export async function fetchPublicReport(token: string) {
  const res = await fetch(apiUrl(`/api/public/shares/${encodeURIComponent(token)}`));
  const data = (await res.json().catch(() => ({}))) as {
    report?: PublicReport;
    sharedAt?: string;
    expiresAt?: string | null;
    error?: string;
  };
  if (!res.ok || !data.report) throw new Error(data.error || "This link has expired or was removed.");
  return data as { report: PublicReport; sharedAt: string; expiresAt: string | null };
}

export function publicImage(path: string | null) {
  return path ? apiUrl(path) : null;
}
