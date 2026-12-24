import { apiUrl } from "./apiBase";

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
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // plain text (workflow YAML)
  }
  if (!res.ok) throw new Error((data as { error?: string })?.error || `Request failed (${res.status})`);
  return data as T;
}

export interface CiToken {
  id: string;
  name: string;
  preview: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface StatusPage {
  id: string;
  slug: string;
  title: string;
  description: string;
  monitorIds: string[];
  testIds: string[];
  createdAt: string;
}

export type StatusState = "up" | "degraded" | "down";

export interface PublicStatus {
  title: string;
  description: string;
  overall: StatusState | null;
  generatedAt: string;
  components: {
    name: string;
    kind: "monitor" | "test";
    state: StatusState | null;
    lastCheckedAt: string | null;
    uptime30: number | null;
    uptime90: number | null;
    daily: { date: string; state: StatusState | null; checks: number; down: number }[];
  }[];
}

export const integrationsApi = {
  tokens: () => request<{ tokens: CiToken[] }>("/ci/tokens").then((d) => d.tokens),
  createToken: (name: string) =>
    request<{ token: CiToken; secret: string }>("/ci/tokens", { method: "POST", body: JSON.stringify({ name }) }),
  deleteToken: (id: string) => request<{ ok: boolean }>(`/ci/tokens/${id}`, { method: "DELETE" }),
  workflow: () => request<string>("/ci/workflow"),
  statusPages: () => request<{ pages: StatusPage[] }>("/status-pages").then((d) => d.pages),
  createStatusPage: (input: Partial<StatusPage>) =>
    request<{ page: StatusPage }>("/status-pages", { method: "POST", body: JSON.stringify(input) }).then((d) => d.page),
  updateStatusPage: (id: string, input: Partial<StatusPage>) =>
    request<{ page: StatusPage }>(`/status-pages/${id}`, { method: "PATCH", body: JSON.stringify(input) }).then(
      (d) => d.page,
    ),
  deleteStatusPage: (id: string) => request<{ ok: boolean }>(`/status-pages/${id}`, { method: "DELETE" }),
  publicStatus: (slug: string) => request<PublicStatus>(`/public/status/${encodeURIComponent(slug)}`),
};

/** Where the API is reachable from CI (the Railway URL in production). */
export function apiOriginForCi() {
  const base = apiUrl("/");
  return base.startsWith("http") ? base.replace(/\/$/, "") : window.location.origin;
}
