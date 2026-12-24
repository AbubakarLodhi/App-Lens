import { apiUrl } from "./apiBase";

export interface HealthComponent {
  score: number;
  detail: string;
}

export interface HealthSummary {
  score: number | null;
  weights: Record<string, number>;
  components: Record<string, HealthComponent>;
  history: { date: string; score: number | null }[];
  counts: { monitors: number; tests: number };
  attention: {
    failingTests: { id: string; name: string; runId: string }[];
    changedMonitors: { id: string; name: string; runId: string }[];
  };
}

export async function fetchHealth(days = 14): Promise<HealthSummary> {
  const token = localStorage.getItem("applens-auth-token");
  const res = await fetch(apiUrl(`/api/insights/health?days=${days}`), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const data = (await res.json().catch(() => ({}))) as HealthSummary & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
