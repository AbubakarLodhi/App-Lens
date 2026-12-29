import { apiUrl } from "./apiBase";

export type ExploreStatus = "running" | "done" | "error" | "stopped";
export type Severity = "critical" | "high" | "medium" | "low";

export interface ExploreFinding {
  title: string;
  severity: Severity;
  category: string;
  detail: string;
  step?: number;
}

export interface ExploreAction {
  type: string;
  label: string;
  value: string;
  reason: string;
  expect: string;
}

export interface ExploreStep {
  n: number;
  at: string;
  url: string;
  title: string;
  journey: string;
  observation: string;
  findings: ExploreFinding[];
  consoleErrors: string[];
  failedRequests: string[];
  action: ExploreAction;
  /** All actions run in this step (several form fills plus a click, for example). */
  actions?: ExploreAction[];
  /** Whether Claude saw a screenshot this step, or read the page as text. */
  sawScreenshot?: boolean;
  outcome: string;
  status: "ok" | "error" | "blocked";
}

export interface ExploreReport {
  verdict: "good" | "needs-work" | "critical";
  headline: string;
  summary: string;
  findings: (ExploreFinding & { steps: number[]; reproduce: string; fix: string })[];
  journeys: { name: string; result: "passed" | "failed" | "partial"; note: string; instructions: string }[];
  leads?: { lead: string; result: "confirmed" | "not-reproduced" | "explained" | "not-checked"; note: string }[];
  rechecks?: { bug: string; result: "fixed" | "still-broken" | "not-checked"; note: string }[];
}

export interface ExploreAiInfo {
  provider: "cli" | "api" | "off";
  model: string;
  note: string;
}

export interface ExploreJob {
  id: string;
  url: string;
  goal: string;
  source?: "scan" | "explore";
  scanKey?: string | null;
  leads?: string[];
  knownBugs?: { title: string; severity: Severity; reproduce: string }[];
  recheckFrom?: { id: string; finishedAt: string | null } | null;
  scanPages?: string[];
  pagesVisited?: string[];
  screenshotsSent?: number;
  viewport: string;
  maxSteps: number;
  allowSubmit: boolean;
  hasLogin: boolean;
  provider: string;
  model: string;
  status: ExploreStatus;
  message: string;
  startedAt: string;
  finishedAt: string | null;
  currentUrl: string;
  lastShot: number | null;
  steps: ExploreStep[];
  findings: ExploreFinding[];
  report: ExploreReport | null;
  error: string | null;
}

export interface ExploreJobSummary {
  id: string;
  url: string;
  goal: string;
  status: ExploreStatus;
  startedAt: string;
  finishedAt: string | null;
  stepCount: number;
  verdict: ExploreReport["verdict"] | null;
  findingCount?: number;
  source?: "scan" | "explore";
  scanKey?: string | null;
}

const authHeaders = (): Record<string, string> => {
  const token = localStorage.getItem("applens-auth-token");
  return token ? { Authorization: `Bearer ${token}` } : {};
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(apiUrl(`/api/explore${path}`), {
      ...init,
      headers: { "Content-Type": "application/json", ...authHeaders(), ...init?.headers },
    });
  } catch {
    throw new Error("Cannot reach the AppLens API. Run `npm run dev` (API on port 3001).");
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { data });
  return data;
}

export const exploreApi = {
  defaults: (url: string) => request<{ allowSubmit: boolean; ai: ExploreAiInfo }>(`/defaults?url=${encodeURIComponent(url)}`),
  list: () => request<{ jobs: ExploreJobSummary[] }>("").then((d) => d.jobs),
  start: (input: {
    url: string;
    goal: string;
    maxSteps: number;
    viewport: string;
    allowSubmit?: boolean;
    email?: string;
    password?: string;
    scan?: unknown;
    source?: "scan" | "explore";
  }) => request<{ job: ExploreJob }>("", { method: "POST", body: JSON.stringify(input) }).then((d) => d.job),
  get: (id: string) => request<{ job: ExploreJob }>(`/${id}`).then((d) => d.job),
  stop: (id: string) => request<{ job: ExploreJob }>(`/${id}/stop`, { method: "POST" }).then((d) => d.job),
  /** Screenshot as a blob URL (the endpoint needs the auth header). */
  shot: async (id: string, n: number) => {
    const res = await fetch(apiUrl(`/api/explore/${id}/shot/${n}`), { headers: authHeaders() });
    if (!res.ok) throw new Error("No screenshot");
    return URL.createObjectURL(await res.blob());
  },
};
