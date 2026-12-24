import { apiUrl } from "./apiBase";

export type ViewportId = "desktop" | "tablet" | "mobile";
export type ScheduleId = "manual" | "15m" | "hourly" | "6h" | "daily";
export type ResultStatus = "pass" | "changed" | "new" | "error";
export type RunStatus = "running" | "passed" | "failed" | "error";

export interface MonitorInput {
  name: string;
  urls: string[];
  viewports: ViewportId[];
  schedule: ScheduleId;
  threshold: number;
  webhookUrl: string;
  aiEnabled: boolean;
  checkLinks: boolean;
  enabled: boolean;
}

export interface RunSummaryCounts {
  total: number;
  passed: number;
  changed: number;
  newBaselines: number;
  errors: number;
  consoleErrors: number;
  newConsoleErrors: number;
  brokenLinks: number;
  newBrokenLinks: number;
  maxMismatch: number;
}

export interface AiFinding {
  key?: string;
  severity: "critical" | "high" | "medium" | "low" | "info";
  category: "visual" | "console" | "links" | "availability";
  title: string;
  explanation: string;
  likelyIntentional: boolean;
  suggestedFix?: string;
}

export interface AiReview {
  provider?: "cli" | "api";
  model?: string;
  verdict?: "pass" | "review" | "regression";
  headline?: string;
  summary?: string;
  findings?: AiFinding[];
  error?: string;
  generatedAt: string;
}

export interface BrokenLink {
  url: string;
  text: string;
  status: number;
  reason?: string;
}

export interface RunResult {
  key: string;
  url: string;
  viewport: ViewportId;
  status: ResultStatus;
  title?: string;
  httpStatus?: number | null;
  width?: number;
  height?: number;
  truncated?: boolean;
  screenshotFile?: string;
  baselineFile?: string | null;
  diffFile?: string;
  mismatchPercent?: number | null;
  sizeChanged?: boolean;
  regions?: { x: number; y: number; width: number; height: number }[];
  consoleErrors: string[];
  newConsoleErrors: string[];
  brokenLinks: BrokenLink[];
  newBrokenLinks: BrokenLink[];
  error?: string;
  review?: "approved" | "bug" | null;
  reviewNote?: string;
}

export interface MonitorRun {
  id: string;
  monitorId: string;
  trigger: "manual" | "schedule" | "deploy";
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
  progress: { done: number; total: number; message: string };
  results: RunResult[];
  summary: RunSummaryCounts | null;
  ai: AiReview | null;
  error: string | null;
  alert?: { sent: boolean; error?: string };
}

export type MonitorRunSummary = Omit<MonitorRun, "results"> & { resultCount: number };

export interface Monitor extends MonitorInput {
  id: string;
  createdAt: string;
  updatedAt: string;
  lastRunAt: string | null;
  lastRunId: string | null;
  nextRunAt: string | null;
  busy: boolean;
  baselineCount: number;
  deployHookUrl: string;
  lastRun: MonitorRunSummary | null;
}

export interface MonitorMeta {
  viewports: { id: ViewportId; width: number; height: number }[];
  schedules: ScheduleId[];
  aiProvider: "cli" | "api" | "off";
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem("applens-auth-token");
  let res: Response;
  try {
    res = await fetch(apiUrl(`/api/monitor${path}`), {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw new Error("Cannot reach the AppLens API. Run `npm run dev` (API on port 3001).");
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const monitorApi = {
  meta: () => request<MonitorMeta>("/meta"),
  list: () => request<{ monitors: Monitor[] }>("/monitors").then((d) => d.monitors),
  create: (input: MonitorInput) =>
    request<{ monitor: Monitor }>("/monitors", { method: "POST", body: JSON.stringify(input) }).then(
      (d) => d.monitor,
    ),
  update: (id: string, input: Partial<MonitorInput>) =>
    request<{ monitor: Monitor }>(`/monitors/${id}`, { method: "PATCH", body: JSON.stringify(input) }).then(
      (d) => d.monitor,
    ),
  remove: (id: string) => request<{ ok: boolean }>(`/monitors/${id}`, { method: "DELETE" }),
  run: (id: string) => request<{ run: MonitorRunSummary }>(`/monitors/${id}/run`, { method: "POST" }),
  runs: (id: string) => request<{ runs: MonitorRunSummary[] }>(`/monitors/${id}/runs`).then((d) => d.runs),
  testAlert: (id: string) => request<{ ok: boolean }>(`/monitors/${id}/test-alert`, { method: "POST" }),
  getRun: (runId: string) => request<{ run: MonitorRun }>(`/runs/${runId}`).then((d) => d.run),
  approve: (runId: string, keys?: string[]) =>
    request<{ approved: string[]; run: MonitorRun }>(`/runs/${runId}/approve`, {
      method: "POST",
      body: JSON.stringify(keys ? { keys } : {}),
    }),
  reject: (runId: string, key: string, note = "") =>
    request<{ run: MonitorRun }>(`/runs/${runId}/reject`, {
      method: "POST",
      body: JSON.stringify({ key, note }),
    }).then((d) => d.run),
  analyze: (runId: string) =>
    request<{ run: MonitorRun }>(`/runs/${runId}/analyze`, { method: "POST" }).then((d) => d.run),
};

export function monitorImageUrl(monitorId: string, file?: string | null): string | null {
  return file ? apiUrl(`/api/monitor/images/${monitorId}/${file}`) : null;
}
