import { apiUrl } from "./apiBase";

export type StepAction =
  | "goto" | "click" | "fill" | "select" | "check" | "uncheck" | "press" | "hover" | "scroll" | "wait"
  | "waitForText" | "assertText" | "assertNotText" | "assertVisible" | "assertUrl" | "assertTitle";

export interface NlStep {
  action: StepAction;
  target: string;
  value: string;
  description: string;
  remembered?: boolean;
}

export interface NlTestInput {
  name: string;
  startUrl: string;
  instructions: string;
  variables: Record<string, string>;
  viewport: string;
  aiHealing: boolean;
  schedule: "manual" | "15m" | "hourly" | "6h" | "daily";
  webhookUrl: string;
}

export interface NlMeta {
  aiProvider: "cli" | "api" | "off";
  actions: StepAction[];
  viewports: { id: string; label: string; width: number; height: number }[];
  schedules: NlTestInput["schedule"][];
}

export type RunStatus = "running" | "passed" | "failed" | "error";

export interface NlRunSummary {
  id: string;
  testId: string;
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
  message: string;
  stepCount: number;
  passedCount: number;
  planner: "ai" | "rules" | "manual" | null;
  planWarning: string | null;
  error: string | null;
}

export interface NlStepResult {
  index: number;
  action: StepAction;
  target: string;
  value: string;
  description: string;
  status: "pending" | "running" | "pass" | "fail" | "skipped";
  error: string | null;
  durationMs: number;
  screenshot: string | null;
  via: "selector" | "cache" | "match" | "ai" | null;
  matched: { tag: string; text: string } | null;
  healReason: string | null;
  url: string | null;
}

export interface NlFailureAnalysis {
  verdict?: "app_bug" | "test_issue" | "flaky" | "unknown";
  explanation?: string;
  suggestedFix?: string;
  rewrittenStep?: string;
  error?: string;
}

export interface NlRun extends Omit<NlRunSummary, "stepCount" | "passedCount"> {
  steps: NlStepResult[];
  consoleErrors: string[];
  analysis: NlFailureAnalysis | null;
}

export interface NlTest extends NlTestInput {
  id: string;
  steps: NlStep[];
  stepsStale: boolean;
  planner: "ai" | "rules" | "manual" | null;
  planNotes: string;
  busy: boolean;
  createdAt: string;
  updatedAt: string;
  lastRunAt: string | null;
  nextRunAt: string | null;
  deployHookUrl: string | null;
  lastRun?: NlRunSummary | null;
}

/** Placeholder the server sends instead of stored secret values. */
export const SECRET_SET = "__SECRET_SET__";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem("applens-auth-token");
  let res: Response;
  try {
    res = await fetch(apiUrl(`/api/nl-tests${path}`), {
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

export interface DiscoveredJourney {
  kind: string;
  name: string;
  startUrl: string;
  instructions: string;
  variables: string[];
  why: string;
}

export const nlTestApi = {
  discover: (url: string) =>
    request<{ journeys: DiscoveredJourney[]; source: "ai" | "rules"; warning?: string; pages: number }>("/discover", {
      method: "POST",
      body: JSON.stringify({ url }),
    }),
  meta: () => request<NlMeta>("/meta"),
  testAlert: (id: string) => request<{ ok: boolean }>(`/${id}/test-alert`, { method: "POST" }),
  list: () => request<{ tests: NlTest[] }>("").then((d) => d.tests),
  create: (input: NlTestInput) =>
    request<{ test: NlTest }>("", { method: "POST", body: JSON.stringify(input) }).then((d) => d.test),
  update: (id: string, input: Partial<NlTestInput>) =>
    request<{ test: NlTest }>(`/${id}`, { method: "PATCH", body: JSON.stringify(input) }).then((d) => d.test),
  remove: (id: string) => request<{ ok: boolean }>(`/${id}`, { method: "DELETE" }),
  plan: (id: string, useAi = true) =>
    request<{ test: NlTest; warning: string | null; notes: string }>(`/${id}/plan`, {
      method: "POST",
      body: JSON.stringify({ useAi }),
    }),
  saveSteps: (id: string, steps: NlStep[]) =>
    request<{ test: NlTest }>(`/${id}/steps`, { method: "PUT", body: JSON.stringify({ steps }) }).then((d) => d.test),
  run: (id: string) => request<{ run: NlRunSummary }>(`/${id}/run`, { method: "POST" }).then((d) => d.run),
  runs: (id: string) => request<{ runs: NlRunSummary[] }>(`/${id}/runs`).then((d) => d.runs),
  getRun: (runId: string) => request<{ run: NlRun }>(`/runs/${runId}`).then((d) => d.run),
};

export function nlImageUrl(testId: string, file: string | null): string | null {
  return file ? apiUrl(`/api/nl-tests/images/${testId}/${file}`) : null;
}
