import { useEffect, useMemo, useState } from "react";
import PageHeader from "../components/PageHeader";
import {
  createEmptyApiTest,
  loadStoredApiTests,
  runApiTestsRemote,
  saveStoredApiTests,
  type ApiTestCase,
  type ApiTestResult,
  type HttpMethod,
} from "../services/apiTestApi";

const METHODS: HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

const STARTER_TESTS: ApiTestCase[] = [
  createEmptyApiTest({
    name: "AppLens health",
    method: "GET",
    url: "http://localhost:3001/api/health",
    expectedStatus: 200,
    expectedBodyContains: '"ok":true',
  }),
  createEmptyApiTest({
    name: "Auth me without token",
    method: "GET",
    url: "http://localhost:3001/api/auth/me",
    expectedStatus: 401,
    expectedBodyContains: "Not authenticated",
  }),
];

export default function ApiTests() {
  const [tests, setTests] = useState<ApiTestCase[]>(() => {
    const stored = loadStoredApiTests();
    return stored.length > 0 ? stored : STARTER_TESTS;
  });
  const [selectedId, setSelectedId] = useState<string>("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<ApiTestResult[]>([]);
  const [summary, setSummary] = useState<{ total: number; passed: number; failed: number; passRate: number } | null>(
    null,
  );

  useEffect(() => {
    if (!selectedId && tests[0]) setSelectedId(tests[0].id);
  }, [tests, selectedId]);

  useEffect(() => {
    saveStoredApiTests(tests);
  }, [tests]);

  const selected = useMemo(
    () => tests.find((t) => t.id === selectedId) ?? null,
    [tests, selectedId],
  );

  const resultById = useMemo(() => {
    const map = new Map<string, ApiTestResult>();
    for (const r of results) map.set(r.id, r);
    return map;
  }, [results]);

  const updateSelected = (patch: Partial<ApiTestCase>) => {
    if (!selected) return;
    setTests((prev) => prev.map((t) => (t.id === selected.id ? { ...t, ...patch } : t)));
  };

  const addTest = () => {
    const next = createEmptyApiTest({ name: `API test ${tests.length + 1}` });
    setTests((prev) => [...prev, next]);
    setSelectedId(next.id);
  };

  const duplicateTest = () => {
    if (!selected) return;
    const next = createEmptyApiTest({
      ...selected,
      id: crypto.randomUUID(),
      name: `${selected.name} (copy)`,
    });
    setTests((prev) => [...prev, next]);
    setSelectedId(next.id);
  };

  const removeTest = (id: string) => {
    setTests((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (selectedId === id) setSelectedId(next[0]?.id ?? "");
      return next;
    });
    setResults((prev) => prev.filter((r) => r.id !== id));
  };

  const runSelected = async () => {
    if (!selected) return;
    await runTests([selected]);
  };

  const runAll = async () => {
    if (tests.length === 0) return;
    await runTests(tests);
  };

  const runTests = async (list: ApiTestCase[]) => {
    setRunning(true);
    setError(null);
    try {
      const out = await runApiTestsRemote(list);
      setResults((prev) => {
        const map = new Map(prev.map((r) => [r.id, r]));
        for (const r of out.results) map.set(r.id, r);
        return Array.from(map.values());
      });
      setSummary(out.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : "API test run failed.");
    } finally {
      setRunning(false);
    }
  };

  const selectedResult = selected ? resultById.get(selected.id) : undefined;

  return (
    <div>
      <PageHeader
        title="API Testing"
        description="Define HTTP requests, set expected status/body, and see Pass or Fail for each API."
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={addTest} disabled={running}>
              Add API
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void runSelected()}
              disabled={running || !selected}
            >
              Run selected
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void runAll()}
              disabled={running || tests.length === 0}
            >
              {running ? "Running…" : `Run all (${tests.length})`}
            </button>
          </>
        }
      />

      {error && <div className="alert alert-warning">{error}</div>}

      {summary && (
        <div className="summary-bar api-test-summary">
          <span>Total: {summary.total}</span>
          <span className="status-pass">Passed: {summary.passed}</span>
          <span className="status-fail">Failed: {summary.failed}</span>
          <span>Pass rate: {summary.passRate}%</span>
        </div>
      )}

      <div className="api-test-layout">
        <aside className="api-test-list mobile-panel">
          <h2>Collection</h2>
          {tests.length === 0 ? (
            <p className="section-hint">No API tests yet. Click Add API.</p>
          ) : (
            <ul>
              {tests.map((test) => {
                const result = resultById.get(test.id);
                return (
                  <li key={test.id}>
                    <button
                      type="button"
                      className={`api-test-item ${selectedId === test.id ? "active" : ""}`}
                      onClick={() => setSelectedId(test.id)}
                    >
                      <span className={`api-method method-${test.method.toLowerCase()}`}>
                        {test.method}
                      </span>
                      <span className="api-test-item-name">{test.name}</span>
                      {result && (
                        <span className={`api-result-pill status-${result.status}`}>
                          {result.passed ? "PASS" : "FAIL"}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        <section className="api-test-editor mobile-panel">
          {selected ? (
            <>
              <div className="api-editor-actions">
                <h2>Request</h2>
                <div>
                  <button type="button" className="btn btn-secondary" onClick={duplicateTest}>
                    Duplicate
                  </button>
                  <button
                    type="button"
                    className="btn-danger-text"
                    onClick={() => removeTest(selected.id)}
                  >
                    Delete
                  </button>
                </div>
              </div>

              <div className="form-grid">
                <label>
                  Name
                  <input
                    value={selected.name}
                    onChange={(e) => updateSelected({ name: e.target.value })}
                  />
                </label>
                <label>
                  Method
                  <select
                    value={selected.method}
                    onChange={(e) => updateSelected({ method: e.target.value as HttpMethod })}
                  >
                    {METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="full-width">
                  URL
                  <input
                    value={selected.url}
                    onChange={(e) => updateSelected({ url: e.target.value })}
                    placeholder="Paste the API endpoint URL"
                  />
                </label>
                <label>
                  Expected status
                  <input
                    type="number"
                    value={selected.expectedStatus}
                    onChange={(e) =>
                      updateSelected({ expectedStatus: Number(e.target.value) || 200 })
                    }
                  />
                </label>
                <label>
                  Body must contain (optional)
                  <input
                    value={selected.expectedBodyContains}
                    onChange={(e) => updateSelected({ expectedBodyContains: e.target.value })}
                    placeholder='e.g. "ok":true'
                  />
                </label>
                <label className="full-width">
                  Headers (JSON object)
                  <textarea
                    rows={5}
                    value={selected.headersText}
                    onChange={(e) => updateSelected({ headersText: e.target.value })}
                    spellCheck={false}
                  />
                </label>
                <label className="full-width">
                  Body (for POST / PUT / PATCH)
                  <textarea
                    rows={6}
                    value={selected.body}
                    onChange={(e) => updateSelected({ body: e.target.value })}
                    placeholder='{"email":"test@example.com"}'
                    spellCheck={false}
                    disabled={selected.method === "GET" || selected.method === "HEAD"}
                  />
                </label>
              </div>

              {selectedResult && (
                <div className="api-result-panel">
                  <h3>
                    Result{" "}
                    <span className={`api-result-pill status-${selectedResult.status}`}>
                      {selectedResult.passed ? "PASS" : "FAIL"}
                    </span>
                  </h3>
                  <div className="api-result-meta">
                    <span>
                      Status:{" "}
                      <strong>
                        {selectedResult.actualStatus ?? "—"} (expected{" "}
                        {selectedResult.expectedStatus})
                      </strong>
                    </span>
                    <span>
                      Time: <strong>{selectedResult.responseTimeMs} ms</strong>
                    </span>
                  </div>
                  {selectedResult.error && (
                    <div className="alert alert-error">{selectedResult.error}</div>
                  )}
                  <label className="full-width">
                    Response preview
                    <textarea
                      rows={10}
                      readOnly
                      value={selectedResult.responsePreview || "(empty)"}
                      spellCheck={false}
                    />
                  </label>
                </div>
              )}
            </>
          ) : (
            <p className="section-hint">Select or add an API test.</p>
          )}
        </section>
      </div>

      {results.length > 0 && (
        <section className="mobile-panel" style={{ marginTop: 18 }}>
          <h2>Run results</h2>
          <table className="data-table">
            <thead>
              <tr>
                <th>Result</th>
                <th>Name</th>
                <th>Method</th>
                <th>Should pass</th>
                <th>Got</th>
                <th>Time</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {results.map((r) => (
                <tr key={`${r.id}-${r.responseTimeMs}`}>
                  <td>
                    <span className={`api-result-pill status-${r.status}`}>
                      {r.passed ? "PASS" : "FAIL"}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn-danger-text"
                      style={{ color: "inherit", textDecoration: "underline" }}
                      onClick={() => setSelectedId(r.id)}
                    >
                      {r.name}
                    </button>
                  </td>
                  <td>
                    <span className={`api-method method-${r.method.toLowerCase()}`}>{r.method}</span>
                  </td>
                  <td>HTTP {r.expectedStatus}</td>
                  <td className={r.passed ? "status-pass" : "status-fail"}>
                    {r.actualStatus ?? "—"}
                  </td>
                  <td>{r.responseTimeMs} ms</td>
                  <td className={r.passed ? "link-reason" : "link-reason-fail"}>
                    {r.error ||
                      `Should pass with HTTP ${r.expectedStatus}; got ${r.actualStatus ?? "OK"}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
