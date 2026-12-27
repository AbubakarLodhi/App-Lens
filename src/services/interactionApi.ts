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
  timedOut?: boolean;
}

/** Client wait slightly above server MAX_RUN_MS (90s) + login/close buffer. */
const INTERACTION_FETCH_TIMEOUT_MS = 130_000;

export async function runTestInteractionsApi(
  url: string,
  tests: InteractionTestSpec[],
  siteAuth?: ProjectSiteAuth | null,
  signal?: AbortSignal,
): Promise<Array<{ id: string; status: string; detail: string }>> {
  if (tests.length === 0) return [];

  const timeoutSignal = AbortSignal.timeout(INTERACTION_FETCH_TIMEOUT_MS);
  const combined =
    signal && typeof AbortSignal.any === "function"
      ? AbortSignal.any([signal, timeoutSignal])
      : timeoutSignal;

  const res = await fetch(apiUrl("/api/run-test-interactions"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url,
      wait: 4000,
      auth: authPayload(siteAuth ?? undefined, url),
      tests,
    }),
    signal: combined,
  });

  const data = (await res.json().catch(() => ({}))) as InteractionResponse;
  if (!res.ok) {
    throw new Error(data.error || "Browser test execution failed. Start the API server (npm run start).");
  }

  return data.results ?? [];
}
