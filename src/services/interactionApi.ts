import type { ProjectSiteAuth } from "../types";
import { apiUrl } from "./apiBase";
import { authPayload } from "./siteAuth";

export type InteractionKind =
  | "click"
  | "form-positive"
  | "form-negative"
  | "input-positive"
  | "input-negative"
  | "image-load"
  | "link-navigate";

export interface InteractionTestSpec {
  id: string;
  kind: InteractionKind;
  selector?: string;
}

interface InteractionResponse {
  results: Array<{ id: string; status: string; detail: string }>;
  error?: string;
}

export async function runTestInteractionsApi(
  url: string,
  tests: InteractionTestSpec[],
  siteAuth?: ProjectSiteAuth | null,
): Promise<Array<{ id: string; status: string; detail: string }>> {
  if (tests.length === 0) return [];

  const res = await fetch(apiUrl("/api/run-test-interactions"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url,
      wait: 5000,
      auth: authPayload(siteAuth ?? undefined, url),
      tests,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as InteractionResponse;
  if (!res.ok) {
    throw new Error(data.error || "Browser test execution failed. Start the API server (npm run start).");
  }

  return data.results ?? [];
}
