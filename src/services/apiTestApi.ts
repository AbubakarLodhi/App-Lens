import { apiUrl } from "./apiBase";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";

export interface ApiTestCase {
  id: string;
  name: string;
  method: HttpMethod;
  url: string;
  headersText: string;
  body: string;
  expectedStatus: number;
  expectedBodyContains: string;
}

export interface ApiTestResult {
  id: string;
  name: string;
  method: string;
  url: string;
  passed: boolean;
  status: "pass" | "fail" | string;
  actualStatus: number | null;
  expectedStatus: number;
  responseTimeMs: number;
  error: string | null;
  responsePreview: string;
  responseHeaders: Record<string, string>;
}

export interface ApiTestRunResponse {
  results: ApiTestResult[];
  summary: {
    total: number;
    passed: number;
    failed: number;
    passRate: number;
  };
}

export function createEmptyApiTest(partial?: Partial<ApiTestCase>): ApiTestCase {
  return {
    id: crypto.randomUUID(),
    name: "New API test",
    method: "GET",
    url: "http://localhost:3001/api/health",
    headersText: '{\n  "Accept": "application/json"\n}',
    body: "",
    expectedStatus: 200,
    expectedBodyContains: "",
    ...partial,
  };
}

function parseHeaders(headersText: string): Record<string, string> {
  const trimmed = headersText.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Headers must be a JSON object.");
    }
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (value == null) continue;
      out[key] = String(value);
    }
    return out;
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : "Invalid headers JSON.");
  }
}

export function toRunnableTest(test: ApiTestCase) {
  return {
    id: test.id,
    name: test.name,
    method: test.method,
    url: test.url,
    headers: parseHeaders(test.headersText),
    body: test.body.trim() ? test.body : null,
    expectedStatus: test.expectedStatus,
    expectedBodyContains: test.expectedBodyContains.trim() || null,
  };
}

export async function runApiTestsRemote(tests: ApiTestCase[]): Promise<ApiTestRunResponse> {
  const payload = {
    tests: tests.map((t) => toRunnableTest(t)),
  };

  const res = await fetch(apiUrl("/api/api-tests/run"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as ApiTestRunResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `API test run failed (${res.status})`);
  }
  return data;
}

const STORAGE_KEY = "applens-api-tests";

export function loadStoredApiTests(): ApiTestCase[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ApiTestCase[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((t) => ({
      ...createEmptyApiTest(),
      ...t,
      id: t.id || crypto.randomUUID(),
    }));
  } catch {
    return [];
  }
}

export function saveStoredApiTests(tests: ApiTestCase[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(tests));
}
