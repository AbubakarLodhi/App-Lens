import type { ProjectSiteAuth } from "../types";
import { apiUrl } from "./apiBase";
import { authPayload } from "./siteAuth";

export interface HeadlessRequestBody {
  url: string;
  wait?: number;
  auth?: ProjectSiteAuth | null;
}

export async function postHeadlessApi<T>(
  path: string,
  body: HeadlessRequestBody,
): Promise<T> {
  const payload = {
    url: body.url,
    wait: body.wait,
    auth: authPayload(body.auth ?? undefined, body.url),
  };

  const res = await fetch(apiUrl(path), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || "Headless request failed.");
  }
  return data;
}
