import type { LinkCheckResult, ProjectSiteAuth } from "../types";
import { apiUrl } from "./apiBase";
import { authPayload } from "./siteAuth";

export function extractLinksFromDocument(doc: Document, baseUrl: string): { url: string; text: string }[] {
  const anchors = doc.querySelectorAll("a[href]");
  const links: { url: string; text: string }[] = [];
  const seen = new Set<string>();

  anchors.forEach((a) => {
    const href = a.getAttribute("href");
    if (!href || href.startsWith("#") || href.startsWith("javascript:")) return;

    try {
      const url = new URL(href, baseUrl).href;
      if (seen.has(url)) return;
      seen.add(url);
      links.push({ url, text: (a.textContent ?? "").trim() || url });
    } catch {
      // skip invalid URLs
    }
  });

  return links;
}

export function isUnverifiedLink(result: LinkCheckResult): boolean {
  return result.status === "unverified";
}

export function isBrokenLink(result: LinkCheckResult): boolean {
  if (
    result.status === "skipped" ||
    result.status === "pending" ||
    result.status === "unverified"
  ) {
    return false;
  }
  return result.status === "error" || (typeof result.status === "number" && result.status >= 400);
}

export function explainBrokenLink(result: LinkCheckResult): string {
  if (result.reason) return result.reason;
  if (!isBrokenLink(result)) return "";

  if (result.error) {
    if (result.error.includes("abort") || result.error.includes("timeout")) {
      return "Request timed out — server did not respond within 10 seconds";
    }
    if (result.error.includes("Failed to fetch")) {
      try {
        const proto = new URL(result.url).protocol;
        if (proto === "mailto:") {
          return "Email link (mailto:) — not a web page; HTTP check not applicable";
        }
        if (proto === "tel:") {
          return "Phone link (tel:) — not a web page; HTTP check not applicable";
        }
      } catch {
        // ignore
      }
      return "Failed to fetch — blocked by browser CORS, DNS failure, or network error";
    }
    return result.error;
  }

  if (typeof result.status === "number") {
    if (result.status === 0) {
      return "Could not read status code — browser blocked cross-origin response (try auto-scan with API server running)";
    }
    const reasons: Record<number, string> = {
      400: "HTTP 400 Bad Request — malformed or invalid request",
      401: "HTTP 401 Unauthorized — authentication required",
      403: "HTTP 403 Forbidden — server denied access",
      404: "HTTP 404 Not Found — page or file does not exist at this URL",
      405: "HTTP 405 Method Not Allowed",
      408: "HTTP 408 Request Timeout",
      410: "HTTP 410 Gone — resource permanently removed",
      429: "HTTP 429 Too Many Requests — rate limited",
      500: "HTTP 500 Internal Server Error — server crashed or misconfigured",
      502: "HTTP 502 Bad Gateway — upstream server error",
      503: "HTTP 503 Service Unavailable — server temporarily down",
      504: "HTTP 504 Gateway Timeout",
    };
    if (reasons[result.status]) return reasons[result.status];
    if (result.status >= 500) return `HTTP ${result.status} Server Error — destination failed`;
    if (result.status >= 400) return `HTTP ${result.status} Client Error — link returned an error`;
  }

  if (result.status === "error") {
    return "Request failed — could not verify this link";
  }

  return "Link marked as broken";
}

function reasonForStatus(status: number): string | undefined {
  const broken = explainBrokenLink({
    url: "",
    text: "",
    status,
    responseTime: null,
  });
  return broken || undefined;
}

async function checkLinkRemote(
  url: string,
): Promise<{ status: number | "error" | "skipped" | "unverified"; error?: string; reason?: string } | null> {
  if (window.applens?.checkLink) {
    try {
      return await window.applens.checkLink(url);
    } catch {
      // fall through
    }
  }

  try {
    const res = await fetch(apiUrl(`/api/check-link?url=${encodeURIComponent(url)}`));
    const data = (await res.json()) as {
      status?: number | "error" | "skipped" | "unverified";
      error?: string;
      reason?: string;
      ok?: boolean;
    };
    if (data.status === "skipped") {
      return { status: "skipped", reason: data.reason };
    }
    if (data.status === "unverified") {
      return { status: "unverified", reason: data.reason };
    }
    if (data.status === "error") {
      return { status: "error", error: data.error, reason: data.reason };
    }
    if (typeof data.status === "number") {
      return {
        status: data.status,
        reason: data.status >= 400 ? reasonForStatus(data.status) : undefined,
      };
    }
  } catch {
    // fall through to browser fetch
  }

  return null;
}

export async function checkLink(url: string, text: string): Promise<LinkCheckResult> {
  const start = performance.now();

  let protocol = "";
  try {
    protocol = new URL(url).protocol;
  } catch {
    return {
      url,
      text,
      status: "error",
      responseTime: null,
      error: "Invalid URL",
      reason: "Invalid URL format — could not parse link address",
    };
  }

  if (protocol === "mailto:") {
    return {
      url,
      text,
      status: "skipped",
      responseTime: null,
      reason: "Email link (mailto:) — not a web page; HTTP check skipped",
    };
  }

  if (protocol === "tel:") {
    return {
      url,
      text,
      status: "skipped",
      responseTime: null,
      reason: "Phone link (tel:) — not a web page; HTTP check skipped",
    };
  }

  if (!["http:", "https:"].includes(protocol)) {
    return {
      url,
      text,
      status: "skipped",
      responseTime: null,
      reason: `Non-HTTP link (${protocol}) — verification skipped`,
    };
  }

  const remote = await checkLinkRemote(url);
  if (remote) {
    const responseTime = Math.round(performance.now() - start);

    if (typeof remote.status === "number" && remote.status === 999) {
      return {
        url,
        text,
        status: "unverified",
        responseTime,
        reason:
          remote.reason ??
          "Site blocks automated link checks (HTTP 999) — opens correctly in a browser",
      };
    }

    const reason =
      remote.reason ??
      (remote.status === "error"
        ? explainBrokenLink({ url, text, status: "error", responseTime, error: remote.error })
        : typeof remote.status === "number" && remote.status >= 400
          ? reasonForStatus(remote.status)
          : undefined);

    return {
      url,
      text,
      status: remote.status,
      responseTime,
      error: remote.error,
      reason,
    };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);

    const response = await fetch(url, {
      method: "HEAD",
      mode: "no-cors",
      signal: controller.signal,
    }).catch(async () => {
      return fetch(url, { method: "GET", mode: "no-cors", signal: controller.signal });
    });

    clearTimeout(timeout);
    const responseTime = Math.round(performance.now() - start);
    const status = response.type === "opaque" ? 0 : response.status;

    const result: LinkCheckResult = { url, text, status, responseTime };
    if (status === 0) {
      result.status = "unverified";
      result.reason =
        "Browser blocked cross-origin status — could not verify automatically; link may still work in a browser";
    } else if (isBrokenLink(result)) {
      result.reason = explainBrokenLink(result);
    }
    return result;
  } catch (err) {
    const error = err instanceof Error ? err.message : "Request failed";
    const result: LinkCheckResult = {
      url,
      text,
      status: "error",
      responseTime: null,
      error,
    };
    result.reason = explainBrokenLink(result);
    return result;
  }
}

export async function checkAllLinks(
  links: { url: string; text: string }[],
  onProgress?: (completed: number, total: number) => void,
): Promise<LinkCheckResult[]> {
  const CONCURRENCY = 10;
  const MAX_LINKS = 60;
  const sorted = [...links].sort((a, b) => a.url.localeCompare(b.url)).slice(0, MAX_LINKS);
  const results: LinkCheckResult[] = new Array(sorted.length);
  let nextIndex = 0;
  let completed = 0;

  async function worker() {
    while (nextIndex < sorted.length) {
      const index = nextIndex;
      nextIndex += 1;
      const link = sorted[index];
      results[index] = {
        url: link.url,
        text: link.text,
        status: "pending",
        responseTime: null,
      };
      results[index] = await checkLink(link.url, link.text);
      completed += 1;
      onProgress?.(completed, sorted.length);
    }
  }

  const pool = Math.max(1, Math.min(CONCURRENCY, sorted.length || 1));
  await Promise.all(Array.from({ length: pool }, () => worker()));
  return results;
}

export async function checkAllLinksAuthenticated(
  links: { url: string; text: string }[],
  auth: ProjectSiteAuth,
  onProgress?: (completed: number, total: number) => void,
  scanUrl?: string,
  cookieHeader?: string,
): Promise<LinkCheckResult[]> {
  const res = await fetch(apiUrl("/api/check-links"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      links: links.slice(0, 60),
      auth: authPayload(auth, scanUrl),
      cookieHeader: cookieHeader || "",
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    results?: Array<{
      url: string;
      text: string;
      status: LinkCheckResult["status"];
      reason?: string;
      error?: string;
    }>;
    error?: string;
  };

  if (!res.ok) {
    throw new Error(data.error || "Authenticated link check failed.");
  }

  const results = (data.results ?? []).map((row) => ({
    url: row.url,
    text: row.text,
    status: row.status,
    responseTime: null,
    reason: row.reason,
    error: row.error,
  }));

  onProgress?.(results.length, Math.min(links.length, 60));
  return results;
}
