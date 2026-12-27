import { messageForApiStatus } from "./apiStatusMessages.js";

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const MAX_RESPONSE_CHARS = 8_000;
const DEFAULT_TIMEOUT_MS = 20_000;

/**
 * @param {unknown} value
 */
function normalizeHeaders(value) {
  if (!value) return {};
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return normalizeHeaders(parsed);
    } catch {
      return {};
    }
  }
  if (typeof value !== "object" || Array.isArray(value)) return {};

  /** @type {Record<string, string>} */
  const headers = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!key || raw == null) continue;
    headers[String(key)] = String(raw);
  }
  return headers;
}

/**
 * @param {string} url
 */
function assertSafeUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Invalid URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are allowed.");
  }
  return parsed.href;
}

/**
 * @param {{
 *   id?: string,
 *   name?: string,
 *   method?: string,
 *   url?: string,
 *   headers?: unknown,
 *   body?: string | null,
 *   expectedStatus?: number | null,
 *   expectedBodyContains?: string | null,
 *   timeoutMs?: number,
 * }} test
 */
export async function runApiTest(test) {
  const id = typeof test.id === "string" ? test.id : crypto.randomUUID();
  const name = typeof test.name === "string" && test.name.trim() ? test.name.trim() : "Untitled";
  const method = String(test.method || "GET").toUpperCase();
  const startedAt = Date.now();

  if (!ALLOWED_METHODS.has(method)) {
    return {
      id,
      name,
      method,
      url: String(test.url || ""),
      passed: false,
      status: "fail",
      actualStatus: null,
      expectedStatus: test.expectedStatus ?? 200,
      responseTimeMs: 0,
      error: `Unsupported method: ${method}`,
      responsePreview: "",
      responseHeaders: {},
    };
  }

  let url;
  try {
    url = assertSafeUrl(String(test.url || "").trim());
  } catch (err) {
    return {
      id,
      name,
      method,
      url: String(test.url || ""),
      passed: false,
      status: "fail",
      actualStatus: null,
      expectedStatus: test.expectedStatus ?? 200,
      responseTimeMs: 0,
      error: err instanceof Error ? err.message : "Invalid URL.",
      responsePreview: "",
      responseHeaders: {},
    };
  }

  const expectedStatus =
    typeof test.expectedStatus === "number" && Number.isFinite(test.expectedStatus)
      ? test.expectedStatus
      : 200;
  const expectedBodyContains =
    typeof test.expectedBodyContains === "string" ? test.expectedBodyContains : "";
  const headers = normalizeHeaders(test.headers);
  const timeoutMs = Math.min(
    60_000,
    Math.max(1_000, Number(test.timeoutMs) || DEFAULT_TIMEOUT_MS),
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const init = {
      method,
      headers,
      redirect: "follow",
      signal: controller.signal,
    };

    if (test.body != null && test.body !== "" && method !== "GET" && method !== "HEAD") {
      init.body = typeof test.body === "string" ? test.body : JSON.stringify(test.body);
      if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) {
        init.headers = { ...headers, "Content-Type": "application/json" };
      }
    }

    const res = await fetch(url, init);
    const responseTimeMs = Date.now() - startedAt;
    const text = await res.text();
    const preview =
      text.length > MAX_RESPONSE_CHARS ? `${text.slice(0, MAX_RESPONSE_CHARS)}\n…[truncated]` : text;

    /** @type {Record<string, string>} */
    const responseHeaders = {};
    res.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });

    const reasons = [];
    if (res.status !== expectedStatus) {
      reasons.push(messageForApiStatus(res.status, { expectedStatus, context: "test" }));
    }
    if (expectedBodyContains && !text.includes(expectedBodyContains)) {
      reasons.push(`Response body does not contain: "${expectedBodyContains}"`);
    }

    const passed = reasons.length === 0;
    return {
      id,
      name,
      method,
      url,
      passed,
      status: passed ? "pass" : "fail",
      actualStatus: res.status,
      expectedStatus,
      responseTimeMs,
      error: passed ? null : reasons.join("; "),
      responsePreview: preview,
      responseHeaders,
    };
  } catch (err) {
    const responseTimeMs = Date.now() - startedAt;
    const message =
      err instanceof Error
        ? err.name === "AbortError"
          ? `Timed out after ${timeoutMs}ms`
          : err.message
        : "Request failed";
    return {
      id,
      name,
      method,
      url,
      passed: false,
      status: "fail",
      actualStatus: null,
      expectedStatus,
      responseTimeMs,
      error: message,
      responsePreview: "",
      responseHeaders: {},
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {unknown[]} tests
 */
export async function runApiTests(tests) {
  const list = Array.isArray(tests) ? tests : [];
  const results = [];
  for (const test of list) {
    results.push(await runApiTest(test && typeof test === "object" ? test : {}));
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;
  return {
    results,
    summary: {
      total: results.length,
      passed,
      failed,
      passRate: results.length ? Math.round((passed / results.length) * 100) : 0,
    },
  };
}
