import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import AccessibilityHref from "./AccessibilityHref";
import IssuesReport from "./IssuesReport";
import { useApp } from "../context/AppContext";
import { explainBrokenLink, isBrokenLink } from "../services/linkChecker";
import { filterTestCasesForTargetUrl } from "../services/testCaseGenerator";
import { exportTestCasesToExcel } from "../services/excelService";
import { continueManualLoginRemote } from "../services/liveScan";
import { useTestRerun } from "../hooks/useTestRerun";
import { rgbToHex } from "../services/uiInspector";
import { formatDisplayUrl } from "../services/urlUtils";

type DetailTab = "problems" | "tests" | "links" | "apis" | "health" | "more";

function ResultPanel({
  id,
  title,
  summary,
  badge,
  badgeTone,
  open,
  onToggle,
  children,
}: {
  id: DetailTab;
  title: string;
  summary: string;
  badge?: string;
  badgeTone?: "ok" | "warn" | "bad" | "neutral";
  open: boolean;
  onToggle: (id: DetailTab) => void;
  children: ReactNode;
}) {
  return (
    <section className={`result-panel ${open ? "is-open" : ""}`}>
      <button
        type="button"
        className="result-panel-toggle"
        aria-expanded={open}
        onClick={() => onToggle(id)}
      >
        <span className="result-panel-title">
          <span className="result-panel-chevron" aria-hidden="true">
            {open ? "▾" : "▸"}
          </span>
          {title}
        </span>
        <span className="result-panel-meta">
          <span className="result-panel-summary">{summary}</span>
          {badge && (
            <span className={`result-pill tone-${badgeTone ?? "neutral"}`}>{badge}</span>
          )}
        </span>
      </button>
      {open && <div className="result-panel-body">{children}</div>}
    </section>
  );
}

export default function ScanResults() {
  const { scanState, lastAnalysis, testCases, activeProject } = useApp();
  const { running, rerunFailed, rerunSkipped, rerunAll, rerunOne, failedCount, skippedCount, canRerun } =
    useTestRerun();
  const liveStepsRef = useRef<HTMLOListElement>(null);
  const [continueBusy, setContinueBusy] = useState(false);
  const [continueError, setContinueError] = useState<string | null>(null);
  const [openPanel, setOpenPanel] = useState<DetailTab>("problems");

  const showLivePanel =
    !!scanState.liveScan ||
    !!scanState.awaitingManualLogin ||
    (scanState.liveSteps?.length ?? 0) > 0;

  const handleContinueLogin = async () => {
    if (!scanState.activeJobId) return;
    setContinueBusy(true);
    setContinueError(null);
    try {
      await continueManualLoginRemote(scanState.activeJobId);
    } catch (err) {
      setContinueError(err instanceof Error ? err.message : "Could not continue scan.");
    } finally {
      setContinueBusy(false);
    }
  };

  useEffect(() => {
    const list = liveStepsRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
  }, [scanState.liveSteps]);

  useEffect(() => {
    if (!lastAnalysis) return;
    const critical =
      (lastAnalysis.issueSummary?.critical ?? 0) + (lastAnalysis.issueSummary?.high ?? 0);
    const failedTests = lastAnalysis.executionSummary?.failed ?? 0;
    setOpenPanel(critical > 0 || failedTests > 0 ? "problems" : "tests");
  }, [lastAnalysis?.analyzedAt]);

  if (scanState.phase === "idle" && scanState.message?.toLowerCase().includes("cancelled")) {
    return (
      <div className="scan-results scan-empty">
        <h2>Scan stopped</h2>
        <p>Nothing finished this time. Click <strong>Scan Now</strong> to try again.</p>
      </div>
    );
  }

  if (scanState.phase === "error") {
    return (
      <div className="scan-results scan-error-box">
        <h2>Scan could not finish</h2>
        <p>{scanState.error}</p>
        <p className="hint">
          Tip: try <code>/demo</code> for a local test page, or make sure the URL starts with{" "}
          <code>https://</code>.
        </p>
      </div>
    );
  }

  if (scanState.phase !== "idle" && scanState.phase !== "done" && !lastAnalysis) {
    return (
      <div className="scan-results scan-empty">
        <h2>
          {scanState.awaitingManualLogin
            ? "Waiting for you to sign in…"
            : scanState.liveScan
              ? "Scanning in Chrome…"
              : "Scanning the site…"}
        </h2>
        <p>{scanState.message}</p>
        <div className="scan-progress-track" style={{ marginTop: 16 }}>
          <div className="scan-progress-fill" style={{ width: `${scanState.progress}%` }} />
        </div>
        {showLivePanel && (
          <div className="live-scan-panel">
            <strong>{scanState.awaitingManualLogin ? "Sign in required" : "Live steps"}</strong>
            {scanState.awaitingManualLogin ? (
              <p className="hint">
                Finish login in Chrome, then click <strong>Continue scan</strong> when you see the
                dashboard.
              </p>
            ) : (
              <p className="hint">Chrome is running the scan. New steps show up here.</p>
            )}
            {scanState.awaitingManualLogin && scanState.activeJobId && (
              <div style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={continueBusy}
                  onClick={() => void handleContinueLogin()}
                >
                  {continueBusy ? "Checking login…" : "Continue scan (I'm signed in)"}
                </button>
                {continueError && (
                  <p className="hint" style={{ color: "var(--danger, #c00)" }}>
                    {continueError}
                  </p>
                )}
              </div>
            )}
            {(scanState.liveSteps?.length ?? 0) > 0 ? (
              <ol className="live-scan-steps" ref={liveStepsRef}>
                {scanState.liveSteps!.map((step, index) => (
                  <li
                    key={`${step.at}-${index}`}
                    className={index === scanState.liveSteps!.length - 1 ? "active" : ""}
                  >
                    {step.message}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="hint">Waiting for Chrome to open…</p>
            )}
          </div>
        )}
      </div>
    );
  }

  if (!lastAnalysis) {
    return (
      <div className="scan-results scan-empty">
        <h2>Ready to scan</h2>
        <p>
          Paste a website URL above and click <strong>Scan Now</strong>. AppLens will check pages,
          links, accessibility, and create tests — then show a clear summary here.
        </p>
      </div>
    );
  }

  const brokenLinks = lastAnalysis.links.filter(isBrokenLink);
  const okLinks = lastAnalysis.links.length - brokenLinks.length;
  const apiTotal = lastAnalysis.apiTestSummary?.total ?? lastAnalysis.apiTests?.length ?? 0;
  const apiFailed =
    lastAnalysis.apiTestSummary?.failed ??
    lastAnalysis.apiTests?.filter((a) => !a.passed).length ??
    0;
  const apiPassed =
    lastAnalysis.apiTestSummary?.passed ??
    lastAnalysis.apiTests?.filter((a) => a.passed).length ??
    0;

  const autoCases = activeProject
    ? filterTestCasesForTargetUrl(testCases, activeProject.id, lastAnalysis.url, { autoOnly: true })
    : [];

  const execution =
    lastAnalysis.executionSummary ??
    (autoCases.length > 0
      ? {
          total: autoCases.length,
          passed: autoCases.filter((tc) => tc.status === "pass").length,
          failed: autoCases.filter((tc) => tc.status === "fail").length,
          skipped: autoCases.filter((tc) => tc.status === "skipped").length,
          blocked: autoCases.filter((tc) => tc.status === "blocked").length,
          notRun: autoCases.filter((tc) => tc.status === "not-run").length,
          passRate:
            autoCases.filter((tc) => tc.status === "pass" || tc.status === "fail").length > 0
              ? Math.round(
                  (autoCases.filter((tc) => tc.status === "pass").length /
                    autoCases.filter((tc) => tc.status === "pass" || tc.status === "fail").length) *
                    100,
                )
              : 0,
          executedAt: lastAnalysis.analyzedAt,
        }
      : null);

  const issueTotal = lastAnalysis.issueSummary?.total ?? lastAnalysis.issues?.length ?? 0;
  const criticalCount =
    (lastAnalysis.issueSummary?.critical ?? 0) + (lastAnalysis.issueSummary?.high ?? 0);
  const failedTests = execution?.failed ?? 0;
  const needsAttention = issueTotal > 0 || failedTests > 0 || brokenLinks.length > 0 || apiFailed > 0;

  const togglePanel = (id: DetailTab) => {
    setOpenPanel(id);
  };

  const seoFails = [
    !lastAnalysis.seo.hasTitle,
    !lastAnalysis.seo.hasDescription,
    !lastAnalysis.seo.hasH1,
    lastAnalysis.seo.imageAltMissing > 0,
  ].filter(Boolean).length;

  return (
    <div className="scan-results">
      <div className={`scan-verdict ${needsAttention ? "needs-attention" : "all-clear"}`}>
        <div className="scan-verdict-main">
          <p className="scan-verdict-eyebrow">Scan complete</p>
          <h2>
            {needsAttention
              ? criticalCount > 0
                ? `${criticalCount} important problem${criticalCount === 1 ? "" : "s"} found`
                : "A few things need a closer look"
              : "Looking good — no major problems"}
          </h2>
          <p className="scan-verdict-url" title={lastAnalysis.url}>
            {formatDisplayUrl(lastAnalysis.url, 64)}
          </p>
          <p className="scan-verdict-meta">
            {lastAnalysis.pages.length} page{lastAnalysis.pages.length === 1 ? "" : "s"} checked ·{" "}
            {new Date(lastAnalysis.analyzedAt).toLocaleString()}
          </p>
        </div>
        <div className="scan-verdict-score" aria-hidden="true">
          {needsAttention ? "!" : "✓"}
        </div>
      </div>

      {lastAnalysis.warnings.length > 0 && (
        <div className="alert alert-warning scan-warning-compact">
          <strong>Notes from this scan</strong>
          <ul>
            {lastAnalysis.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="scan-glance">
        <button
          type="button"
          className={`glance-card ${issueTotal > 0 ? "tone-bad" : "tone-ok"}`}
          onClick={() => setOpenPanel("problems")}
        >
          <span className="glance-value">{issueTotal}</span>
          <span className="glance-label">Problems</span>
          <span className="glance-hint">
            {issueTotal === 0 ? "None found" : criticalCount > 0 ? `${criticalCount} urgent` : "Review list"}
          </span>
        </button>
        <button
          type="button"
          className={`glance-card ${(execution?.failed ?? 0) > 0 ? "tone-bad" : "tone-ok"}`}
          onClick={() => setOpenPanel("tests")}
        >
          <span className="glance-value">{execution ? `${execution.passRate}%` : "—"}</span>
          <span className="glance-label">Tests passed</span>
          <span className="glance-hint">
            {execution
              ? `${execution.passed} ok · ${execution.failed} failed`
              : "No tests yet"}
          </span>
        </button>
        <button
          type="button"
          className={`glance-card ${brokenLinks.length > 0 ? "tone-bad" : "tone-ok"}`}
          onClick={() => setOpenPanel("links")}
        >
          <span className="glance-value">{brokenLinks.length}</span>
          <span className="glance-label">Broken links</span>
          <span className="glance-hint">
            {brokenLinks.length === 0
              ? `${okLinks} working`
              : `${okLinks} working · ${brokenLinks.length} broken`}
          </span>
        </button>
        <button
          type="button"
          className={`glance-card ${apiFailed > 0 ? "tone-bad" : apiTotal > 0 ? "tone-ok" : "tone-neutral"}`}
          onClick={() => setOpenPanel("apis")}
        >
          <span className="glance-value">{apiTotal}</span>
          <span className="glance-label">API calls</span>
          <span className="glance-hint">
            {apiTotal === 0 ? "None seen" : `${apiPassed} ok · ${apiFailed} failed`}
          </span>
        </button>
      </div>

      <div className="result-panels">
        <ResultPanel
          id="problems"
          title="Problems found"
          summary={
            issueTotal === 0
              ? "Nothing serious turned up"
              : `${issueTotal} item${issueTotal === 1 ? "" : "s"} to review`
          }
          badge={issueTotal === 0 ? "Clear" : `${issueTotal}`}
          badgeTone={issueTotal === 0 ? "ok" : criticalCount > 0 ? "bad" : "warn"}
          open={openPanel === "problems"}
          onToggle={togglePanel}
        >
          <IssuesReport analysis={lastAnalysis} />
        </ResultPanel>

        <ResultPanel
          id="tests"
          title="Automated tests"
          summary={
            execution
              ? `${execution.passed} passed, ${execution.failed} failed`
              : "No tests were run"
          }
          badge={execution ? `${execution.passRate}%` : "—"}
          badgeTone={
            !execution ? "neutral" : execution.failed > 0 ? "bad" : "ok"
          }
          open={openPanel === "tests"}
          onToggle={togglePanel}
        >
          {execution ? (
            <>
              <div className="scan-mini-stats">
                <div className="scan-mini-stat pass">
                  <strong>{execution.passed}</strong>
                  <span>Passed</span>
                </div>
                <div className="scan-mini-stat fail">
                  <strong>{execution.failed}</strong>
                  <span>Failed</span>
                </div>
                <div className="scan-mini-stat">
                  <strong>{execution.skipped}</strong>
                  <span>Skipped</span>
                </div>
                <div className="scan-mini-stat">
                  <strong>{execution.passRate}%</strong>
                  <span>Pass rate</span>
                </div>
              </div>
              <div className="result-actions">
                {canRerun && failedCount > 0 && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={running}
                    onClick={() => void rerunFailed()}
                  >
                    {running ? "Re-running…" : `Re-run failed (${failedCount})`}
                  </button>
                )}
                {canRerun && skippedCount > 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={running}
                    onClick={() => void rerunSkipped()}
                  >
                    Re-run skipped ({skippedCount})
                  </button>
                )}
                {canRerun && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={running}
                    onClick={() => void rerunAll()}
                  >
                    Re-run all
                  </button>
                )}
                <Link to="/reports" className="btn btn-secondary">
                  Full report
                </Link>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    void exportTestCasesToExcel(
                      autoCases,
                      `${activeProject?.name ?? "scan"}-test-cases.xlsx`,
                      lastAnalysis.url,
                    ).catch((err) =>
                      alert(err instanceof Error ? err.message : "Excel export failed."),
                    );
                  }}
                >
                  Export Excel
                </button>
                <Link to="/test-cases" className="btn btn-secondary">
                  All test cases
                </Link>
              </div>
              {autoCases.length > 0 && (
                <div className="simple-test-list">
                  <div className="section-head" style={{ marginTop: 8 }}>
                    <h4 style={{ margin: 0, fontSize: 14 }}>
                      {failedTests > 0 ? "Failed tests first" : "Test results"}
                    </h4>
                    <Link to="/test-cases">See full details →</Link>
                  </div>
                  <div className="table-wrap">
                    <table className="data-table result-simple-table">
                      <thead>
                        <tr>
                          <th>Result</th>
                          <th>What was checked</th>
                          <th>Area</th>
                          {canRerun && <th />}
                        </tr>
                      </thead>
                      <tbody>
                        {[
                          ...autoCases.filter((tc) => tc.status === "fail"),
                          ...autoCases.filter((tc) => tc.status === "skipped"),
                          ...autoCases.filter((tc) => tc.status === "pass"),
                          ...autoCases.filter(
                            (tc) =>
                              tc.status !== "fail" &&
                              tc.status !== "skipped" &&
                              tc.status !== "pass",
                          ),
                        ]
                          .slice(0, 12)
                          .map((tc) => (
                            <tr
                              key={tc.id}
                              className={tc.status === "fail" ? "row-broken" : undefined}
                            >
                              <td>
                                <span
                                  className={`result-pill tone-${
                                    tc.status === "pass"
                                      ? "ok"
                                      : tc.status === "fail"
                                        ? "bad"
                                        : tc.status === "skipped"
                                          ? "warn"
                                          : "neutral"
                                  }`}
                                >
                                  {tc.status === "pass"
                                    ? "Pass"
                                    : tc.status === "fail"
                                      ? "Fail"
                                      : tc.status === "skipped"
                                        ? "Skipped"
                                        : tc.status}
                                </span>
                              </td>
                              <td>
                                <strong className="simple-test-title">{tc.title}</strong>
                                {tc.status === "fail" && tc.notes && (
                                  <div className="link-reason-fail">{tc.notes}</div>
                                )}
                              </td>
                              <td>{tc.module || tc.suite}</td>
                              {canRerun && (
                                <td>
                                  {(tc.status === "fail" || tc.status === "skipped") && (
                                    <button
                                      type="button"
                                      className="btn btn-secondary btn-sm"
                                      disabled={running}
                                      onClick={() => void rerunOne(tc.id)}
                                    >
                                      Re-run
                                    </button>
                                  )}
                                </td>
                              )}
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                  {autoCases.length > 12 && (
                    <p className="section-hint">
                      Showing 12 of {autoCases.length}. Open Test Cases or Full report for everything.
                    </p>
                  )}
                </div>
              )}
            </>
          ) : (
            <p className="section-hint">No automated tests were generated for this scan.</p>
          )}
        </ResultPanel>

        <ResultPanel
          id="links"
          title="Links"
          summary={
            brokenLinks.length === 0
              ? `${okLinks} links look fine`
              : `${brokenLinks.length} broken · ${okLinks} working`
          }
          badge={brokenLinks.length === 0 ? "OK" : `${brokenLinks.length} broken`}
          badgeTone={brokenLinks.length === 0 ? "ok" : "bad"}
          open={openPanel === "links"}
          onToggle={togglePanel}
        >
          <div className="section-head">
            <p className="section-hint" style={{ margin: 0 }}>
              {brokenLinks.length > 0
                ? "Start with the broken ones below. Working links are listed after."
                : "All checked links responded normally."}
            </p>
            <Link to="/links">Open link checker →</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table result-simple-table">
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Link text</th>
                  <th>Where it goes</th>
                  <th>Why</th>
                </tr>
              </thead>
              <tbody>
                {[...brokenLinks, ...lastAnalysis.links.filter((l) => !isBrokenLink(l))]
                  .slice(0, 12)
                  .map((link, i) => {
                    const broken = isBrokenLink(link);
                    return (
                      <tr key={`${link.url}-${i}`} className={broken ? "row-broken" : undefined}>
                        <td>
                          <span
                            className={
                              broken
                                ? "result-pill tone-bad"
                                : link.status === "skipped" || link.status === "unverified"
                                  ? "result-pill tone-warn"
                                  : "result-pill tone-ok"
                            }
                          >
                            {broken
                              ? "Broken"
                              : link.status === "skipped"
                                ? "Skipped"
                                : link.status === "unverified"
                                  ? "Unverified"
                                  : "OK"}
                          </span>
                        </td>
                        <td>{link.text || "—"}</td>
                        <td className="url-cell" title={link.url}>
                          {formatDisplayUrl(link.url)}
                        </td>
                        <td className={broken ? "link-reason-fail" : "link-reason"}>
                          {broken
                            ? link.reason ?? explainBrokenLink(link)
                            : link.reason ?? "Responded normally"}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </ResultPanel>

        <ResultPanel
          id="apis"
          title="API calls during scan"
          summary={
            apiTotal === 0
              ? "No network APIs were observed"
              : `${apiPassed} passed · ${apiFailed} failed`
          }
          badge={apiTotal === 0 ? "None" : apiFailed > 0 ? `${apiFailed} failed` : "OK"}
          badgeTone={apiTotal === 0 ? "neutral" : apiFailed > 0 ? "bad" : "ok"}
          open={openPanel === "apis"}
          onToggle={togglePanel}
        >
          {(lastAnalysis.apiTests?.length ?? 0) > 0 ? (
            <>
              <p className="section-hint">
                These are requests the site made while AppLens browsed it. Pass means a normal
                success response (HTTP 200–399).
              </p>
              <div className="table-wrap">
                <table className="data-table result-simple-table">
                  <thead>
                    <tr>
                      <th>Result</th>
                      <th>What it does</th>
                      <th>Got</th>
                      <th>Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lastAnalysis.apiTests!.slice(0, 12).map((api) => (
                      <tr key={api.id} className={api.passed ? undefined : "row-broken"}>
                        <td>
                          <span className={`result-pill tone-${api.passed ? "ok" : "bad"}`}>
                            {api.passed ? "Pass" : "Fail"}
                          </span>
                          <div className="api-row-meta">
                            <span className={`api-method method-${api.method.toLowerCase()}`}>
                              {api.method}
                            </span>
                            <span className="url-cell" title={api.url}>
                              {api.name || formatDisplayUrl(api.url, 40)}
                            </span>
                          </div>
                        </td>
                        <td>{api.purpose || "Background API call"}</td>
                        <td className={api.passed ? "status-pass" : "status-fail"}>
                          {api.actualStatus ?? "—"}
                        </td>
                        <td>{api.responseTimeMs != null ? `${api.responseTimeMs} ms` : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Link to="/api-tests" className="inline-more-link">
                Open API Testing →
              </Link>
            </>
          ) : (
            <p className="section-hint">
              This page did not make XHR/fetch API calls during the scan. That can be normal for
              simple pages.
            </p>
          )}
        </ResultPanel>

        <ResultPanel
          id="health"
          title="Page health"
          summary={
            seoFails === 0 && lastAnalysis.accessibility.length === 0
              ? "SEO & accessibility basics look fine"
              : `${seoFails} SEO check${seoFails === 1 ? "" : "s"} · ${lastAnalysis.accessibility.length} accessibility note${lastAnalysis.accessibility.length === 1 ? "" : "s"}`
          }
          badge={
            seoFails === 0 && lastAnalysis.accessibility.length === 0 ? "OK" : "Review"
          }
          badgeTone={
            seoFails === 0 && lastAnalysis.accessibility.length === 0 ? "ok" : "warn"
          }
          open={openPanel === "health"}
          onToggle={togglePanel}
        >
          <div className="health-grid">
            <div>
              <h4>Search / SEO basics</h4>
              <div className="check-list">
                <div className={lastAnalysis.seo.hasTitle ? "check-pass" : "check-fail"}>
                  {lastAnalysis.seo.hasTitle ? "✓" : "✗"} Page has a title
                </div>
                <div className={lastAnalysis.seo.hasDescription ? "check-pass" : "check-fail"}>
                  {lastAnalysis.seo.hasDescription ? "✓" : "✗"} Page has a description
                </div>
                <div className={lastAnalysis.seo.hasH1 ? "check-pass" : "check-fail"}>
                  {lastAnalysis.seo.hasH1 ? "✓" : "✗"} Main heading (H1) present
                </div>
                <div className={lastAnalysis.seo.imageAltMissing === 0 ? "check-pass" : "check-fail"}>
                  {lastAnalysis.seo.imageAltMissing === 0 ? "✓" : "✗"}{" "}
                  Images with alt text:{" "}
                  {lastAnalysis.seo.totalImages - lastAnalysis.seo.imageAltMissing}/
                  {lastAnalysis.seo.totalImages}
                </div>
              </div>
            </div>
            <div>
              <h4>Accessibility</h4>
              {lastAnalysis.accessibility.length === 0 ? (
                <p className="section-hint">No accessibility issues flagged on this pass.</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table result-simple-table">
                    <thead>
                      <tr>
                        <th>Type</th>
                        <th>What needs fixing</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lastAnalysis.accessibility.slice(0, 8).map((issue, i) => (
                        <tr key={i}>
                          <td>{issue.type}</td>
                          <td>
                            {issue.type === "Empty Link" ? (
                              <AccessibilityHref href={issue.element} baseUrl={lastAnalysis.url} />
                            ) : (
                              issue.message
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
          {lastAnalysis.chatbotProbe?.detected && (
            <div
              className={`chatbot-result chatbot-${lastAnalysis.chatbotProbe.status}`}
              style={{ marginTop: 16 }}
            >
              <strong>
                Chatbot:{" "}
                {lastAnalysis.chatbotProbe.status === "pass"
                  ? "Responded OK"
                  : lastAnalysis.chatbotProbe.status === "skipped"
                    ? "Not tested"
                    : "Needs review"}
              </strong>
              <p>{lastAnalysis.chatbotProbe.detail}</p>
            </div>
          )}
        </ResultPanel>

        <ResultPanel
          id="more"
          title="More details"
          summary={`${lastAnalysis.stats.totalComponents} components · ${lastAnalysis.pages.length} pages · ${lastAnalysis.buttonClicks?.length ?? 0} button clicks`}
          badge="Optional"
          badgeTone="neutral"
          open={openPanel === "more"}
          onToggle={togglePanel}
        >
          <div className="scan-mini-stats">
            <div className="scan-mini-stat">
              <strong>{lastAnalysis.pages.length}</strong>
              <span>Pages</span>
            </div>
            <div className="scan-mini-stat">
              <strong>{lastAnalysis.stats.totalComponents}</strong>
              <span>Components</span>
            </div>
            <div className="scan-mini-stat">
              <strong>{lastAnalysis.stats.buttons}</strong>
              <span>Buttons</span>
            </div>
            <div className="scan-mini-stat">
              <strong>{lastAnalysis.stats.forms}</strong>
              <span>Forms</span>
            </div>
          </div>

          {lastAnalysis.pages.length > 1 && (
            <div className="more-block">
              <h4>Pages visited</h4>
              <div className="table-wrap">
                <table className="data-table result-simple-table">
                  <thead>
                    <tr>
                      <th>Page</th>
                      <th>Title</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lastAnalysis.pages.slice(0, 10).map((page) => (
                      <tr key={page.url}>
                        <td className="url-cell" title={page.url}>
                          {formatDisplayUrl(page.url)}
                        </td>
                        <td>{page.title || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {(lastAnalysis.buttonClicks?.length ?? 0) > 0 && (
            <div className="more-block">
              <h4>Buttons clicked ({lastAnalysis.buttonClicks!.length})</h4>
              <div className="table-wrap">
                <table className="data-table result-simple-table">
                  <thead>
                    <tr>
                      <th>Button</th>
                      <th>Result</th>
                      <th>Went to</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lastAnalysis.buttonClicks!.slice(0, 10).map((click, i) => (
                      <tr key={`${click.selector}-${i}`}>
                        <td>{click.label}</td>
                        <td>
                          <span
                            className={
                              click.status === "pass"
                                ? "result-pill tone-ok"
                                : click.status === "fail"
                                  ? "result-pill tone-bad"
                                  : "result-pill tone-neutral"
                            }
                          >
                            {click.outcome}
                          </span>
                        </td>
                        <td className="url-cell" title={click.destinationUrl ?? undefined}>
                          {formatDisplayUrl(click.destinationUrl)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="more-block">
            <div className="section-head">
              <h4>UI components (sample)</h4>
              <Link to="/inspector">Open UI Inspector →</Link>
            </div>
            <div className="table-wrap">
              <table className="data-table result-simple-table">
                <thead>
                  <tr>
                    <th>Element</th>
                    <th>Text</th>
                    <th>Size</th>
                  </tr>
                </thead>
                <tbody>
                  {lastAnalysis.elements.slice(0, 8).map((el, i) => (
                    <tr key={`${el.selector}-${i}`}>
                      <td>
                        <code>{el.tag}</code>
                      </td>
                      <td>{el.text || "—"}</td>
                      <td>{el.width && el.height ? `${el.width}×${el.height}` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {lastAnalysis.colors.length > 0 && (
            <div className="more-block">
              <div className="section-head">
                <h4>Colors used</h4>
                <Link to="/inspector">View all →</Link>
              </div>
              <div className="color-chips">
                {lastAnalysis.colors.slice(0, 10).map((c) => (
                  <div className="color-chip" key={c.color}>
                    <span className="color-swatch large" style={{ background: c.color }} />
                    <code>{rgbToHex(c.color)}</code>
                    <small>{c.count} uses</small>
                  </div>
                ))}
              </div>
            </div>
          )}
        </ResultPanel>
      </div>
    </div>
  );
}
