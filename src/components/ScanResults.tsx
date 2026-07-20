import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import AccessibilityHref from "./AccessibilityHref";
import IssuesReport from "./IssuesReport";
import TestCasesReportTable from "./TestCasesReportTable";
import TestCasesFlowTable from "./TestCasesFlowTable";
import { useApp } from "../context/AppContext";
import { explainBrokenLink, isBrokenLink } from "../services/linkChecker";
import { filterTestCasesForTargetUrl } from "../services/testCaseGenerator";
import { exportTestCasesToExcel } from "../services/excelService";
import { continueManualLoginRemote } from "../services/liveScan";
import { useTestRerun } from "../hooks/useTestRerun";
import { rgbToHex } from "../services/uiInspector";

export default function ScanResults() {
  const { scanState, lastAnalysis, testCases, activeProject } = useApp();
  const { running, rerunFailed, rerunSkipped, rerunAll, rerunOne, failedCount, skippedCount, canRerun } =
    useTestRerun();
  const liveStepsRef = useRef<HTMLOListElement>(null);
  const [continueBusy, setContinueBusy] = useState(false);
  const [continueError, setContinueError] = useState<string | null>(null);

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

  if (scanState.phase === "idle" && scanState.message?.toLowerCase().includes("cancelled")) {
    return (
      <div className="scan-results scan-empty">
        <h2>Scan Cancelled</h2>
        <p>The scan was stopped before it finished. Click <strong>Scan Now</strong> to run again.</p>
      </div>
    );
  }

  if (scanState.phase === "error") {
    return (
      <div className="scan-results scan-error-box">
        <h2>Automation Failed</h2>
        <p>{scanState.error}</p>
        <p className="hint">
          Try: <code>/demo</code> or <code>{window.location.origin}/demo</code> for local testing.
          For external sites use <code>npm run start</code> (Electron) or include <code>https://</code> in the URL.
        </p>
      </div>
    );
  }

  if (scanState.phase !== "idle" && scanState.phase !== "done" && !lastAnalysis) {
    return (
      <div className="scan-results scan-empty">
        <h2>
          {scanState.awaitingManualLogin
            ? "Sign in via Chrome..."
            : scanState.liveScan
              ? "Live Automation in Chrome..."
              : "Automating Website..."}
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
                Sign in in Chrome first (Turnstile → email → password → Sign in). Click{" "}
                <strong>Continue scan</strong> only after you see the dashboard — not before.
              </p>
            ) : (
              <p className="hint">A Chrome window is running the scan. Steps appear here in real time.</p>
            )}
            {scanState.awaitingManualLogin && scanState.activeJobId && (
              <div style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={continueBusy}
                  onClick={() => void handleContinueLogin()}
                >
                  {continueBusy ? "Checking login..." : "Continue scan (I'm signed in)"}
                </button>
                {continueError && (
                  <p className="hint" style={{ color: "var(--danger, #c00)" }}>{continueError}</p>
                )}
              </div>
            )}
            {(scanState.liveSteps?.length ?? 0) > 0 ? (
              <ol className="live-scan-steps" ref={liveStepsRef}>
                {scanState.liveSteps!.map((step, index) => (
                  <li key={`${step.at}-${index}`} className={index === scanState.liveSteps!.length - 1 ? "active" : ""}>
                    {step.message}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="hint">Waiting for Chrome to open...</p>
            )}
          </div>
        )}
      </div>
    );
  }

  if (!lastAnalysis) {
    return (
      <div className="scan-results scan-empty">
        <h2>Full Website Automation</h2>
        <p>
          Paste any link above. AppLens will crawl the site, analyze every component, check all links,
          run accessibility &amp; SEO checks, and auto-create smoke, sanity, and regression test cases.
        </p>
      </div>
    );
  }

  const brokenLinks = lastAnalysis.links.filter(isBrokenLink);
  const okLinks = lastAnalysis.links.length - brokenLinks.length;

  const autoCases = activeProject
    ? filterTestCasesForTargetUrl(testCases, activeProject.id, lastAnalysis.url, { autoOnly: true })
    : [];

  const suiteCounts = {
    smoke: autoCases.filter((tc) => tc.suite === "smoke").length,
    sanity: autoCases.filter((tc) => tc.suite === "sanity").length,
    regression: autoCases.filter((tc) => tc.suite === "regression").length,
  };

  const typeCounts = {
    positive: autoCases.filter((tc) => tc.type === "positive").length,
    negative: autoCases.filter((tc) => tc.type === "negative").length,
    "ui-ux": autoCases.filter((tc) => tc.type === "ui-ux").length,
    functional: autoCases.filter((tc) => tc.type === "functional").length,
    general: autoCases.filter((tc) => tc.type === "general").length,
  };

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

  return (
    <div className="scan-results">
      <div className="scan-results-header">
        <div>
          <h2>{lastAnalysis.title}</h2>
          <p className="scan-url">{lastAnalysis.url}</p>
          {lastAnalysis.description && <p className="scan-desc">{lastAnalysis.description}</p>}
        </div>
        <div className="scan-meta">
          <span className={`mode-badge mode-${lastAnalysis.mode}`}>
            {lastAnalysis.mode === "full" ? "Full Scan" : lastAnalysis.mode === "html" ? "Standard Scan" : "Basic Scan"}
          </span>
          <small>
            {lastAnalysis.pages.length} page(s) · {lastAnalysis.generatedTestCaseCount} test cases ·{" "}
            {new Date(lastAnalysis.analyzedAt).toLocaleString()}
          </small>
        </div>
      </div>

      {lastAnalysis.warnings.length > 0 && (
        <div className="alert alert-warning">
          {lastAnalysis.warnings.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>
      )}

      <IssuesReport analysis={lastAnalysis} />

      {execution && (
        <div className="execution-report">
          <div className="execution-report-header">
            <div>
              <strong>Automated Test Execution Report</strong>
              <p>
                {execution.passed} passed · {execution.failed} failed · {execution.skipped} skipped
                {execution.notRun > 0 ? ` · ${execution.notRun} not run` : ""}
                &nbsp;|&nbsp; Pass rate: {execution.passRate}%
              </p>
              <small>Executed {new Date(execution.executedAt).toLocaleString()}</small>
            </div>
            <div className="automation-actions">
              {canRerun && failedCount > 0 && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={running}
                  onClick={() => void rerunFailed()}
                >
                  {running ? "Re-running..." : `Re-run Failed (${failedCount})`}
                </button>
              )}
              {canRerun && skippedCount > 0 && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={running}
                  onClick={() => void rerunSkipped()}
                >
                  Re-run Skipped ({skippedCount})
                </button>
              )}
              {canRerun && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={running}
                  onClick={() => void rerunAll()}
                >
                  Re-run All
                </button>
              )}
              <Link to="/reports" className="btn btn-primary">View Full Report</Link>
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
                Export Test Cases
              </button>
            </div>
          </div>
          <div className="stats-grid">
            <div className="stat-card pass">
              <span className="stat-value">{execution.passed}</span>
              <span className="stat-label">Passed</span>
            </div>
            <div className="stat-card fail">
              <span className="stat-value">{execution.failed}</span>
              <span className="stat-label">Failed</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{execution.skipped}</span>
              <span className="stat-label">Skipped</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{execution.passRate}%</span>
              <span className="stat-label">Pass Rate</span>
            </div>
          </div>
          {autoCases.length > 0 && (
            <TestCasesReportTable
              cases={autoCases}
              title="Automated Test Cases"
              emptyMessage="No test cases from this scan."
              onRerun={canRerun ? (id) => void rerunOne(id) : undefined}
              rerunDisabled={running}
            />
          )}
        </div>
      )}

      <div className="automation-banner">
        <div>
          <strong>{lastAnalysis.generatedTestCaseCount} test cases auto-created &amp; executed</strong>
          <p>
            Smoke: {suiteCounts.smoke} · Sanity: {suiteCounts.sanity} · Regression: {suiteCounts.regression}
            &nbsp;|&nbsp;
            Positive: {typeCounts.positive} · Negative: {typeCounts.negative} · UI/UX: {typeCounts["ui-ux"]}
          </p>
        </div>
        <div className="automation-actions">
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
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <span className="stat-value">{lastAnalysis.pages.length}</span>
          <span className="stat-label">Pages Scanned</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{lastAnalysis.stats.totalComponents}</span>
          <span className="stat-label">Components</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{lastAnalysis.stats.buttons}</span>
          <span className="stat-label">Buttons</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{lastAnalysis.stats.inputs}</span>
          <span className="stat-label">Inputs</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{lastAnalysis.stats.forms}</span>
          <span className="stat-label">Forms</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{lastAnalysis.stats.images}</span>
          <span className="stat-label">Images</span>
        </div>
        <div className="stat-card pass">
          <span className="stat-value">{okLinks}</span>
          <span className="stat-label">Links OK</span>
        </div>
        <div className="stat-card fail">
          <span className="stat-value">{brokenLinks.length}</span>
          <span className="stat-label">Broken Links</span>
        </div>
      </div>

      {/* SEO & Accessibility */}
      <div className="scan-sections">
        <section className="scan-section">
          <h3>SEO Report</h3>
          <div className="check-list">
            <div className={lastAnalysis.seo.hasTitle ? "check-pass" : "check-fail"}>
              {lastAnalysis.seo.hasTitle ? "✓" : "✗"} Page title present
            </div>
            <div className={lastAnalysis.seo.hasDescription ? "check-pass" : "check-fail"}>
              {lastAnalysis.seo.hasDescription ? "✓" : "✗"} Meta description present
            </div>
            <div className={lastAnalysis.seo.hasH1 ? "check-pass" : "check-fail"}>
              {lastAnalysis.seo.hasH1 ? "✓" : "✗"} H1 heading present ({lastAnalysis.seo.h1Count})
            </div>
            <div className={lastAnalysis.seo.imageAltMissing === 0 ? "check-pass" : "check-fail"}>
              {lastAnalysis.seo.imageAltMissing === 0 ? "✓" : "✗"}{" "}
              Images missing alt: {lastAnalysis.seo.imageAltMissing}/{lastAnalysis.seo.totalImages}
            </div>
          </div>
        </section>

        {lastAnalysis.accessibility.length > 0 && (
          <section className="scan-section">
            <h3>Accessibility Issues ({lastAnalysis.accessibility.length})</h3>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Type</th><th>Link / Element</th><th>Issue</th></tr>
                </thead>
                <tbody>
                  {lastAnalysis.accessibility.slice(0, 10).map((issue, i) => (
                    <tr key={i}>
                      <td>{issue.type}</td>
                      <td>
                        {issue.type === "Empty Link" ? (
                          <AccessibilityHref href={issue.element} baseUrl={lastAnalysis.url} />
                        ) : (
                          <code>{issue.element}</code>
                        )}
                      </td>
                      <td>{issue.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {lastAnalysis.chatbotProbe?.detected && (
          <section className="scan-section">
            <h3>Chatbot Check</h3>
            <div className={`chatbot-result chatbot-${lastAnalysis.chatbotProbe.status}`}>
              <p>
                <strong>{lastAnalysis.chatbotProbe.status === "pass" ? "Pass" : "Error"}</strong>
                {" — "}
                {lastAnalysis.chatbotProbe.detail}
              </p>
              <div className="check-list">
                <div className="check-pass">Test message: {lastAnalysis.chatbotProbe.testMessage}</div>
                {lastAnalysis.chatbotProbe.botResponse && (
                  <div className={lastAnalysis.chatbotProbe.related ? "check-pass" : "check-fail"}>
                    {lastAnalysis.chatbotProbe.related ? "✓" : "✗"} Bot response:{" "}
                    {lastAnalysis.chatbotProbe.botResponse}
                  </div>
                )}
                {lastAnalysis.chatbotProbe.relevanceScore != null && (
                  <div className={lastAnalysis.chatbotProbe.related ? "check-pass" : "check-fail"}>
                    Relevance score: {lastAnalysis.chatbotProbe.relevanceScore}%
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {(lastAnalysis.buttonClicks?.length ?? 0) > 0 && (
          <section className="scan-section">
            <h3>Button Exploration ({lastAnalysis.buttonClicks!.length})</h3>
            <p className="hint">
              Each visited page was automated: scroll → click all buttons → record where they led → next page.
            </p>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Page</th>
                    <th>Button</th>
                    <th>Outcome</th>
                    <th>Destination</th>
                    <th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {lastAnalysis.buttonClicks!.map((click, i) => (
                    <tr key={`${click.selector}-${click.pageUrl}-${i}`}>
                      <td className="url-cell">{click.pageUrl}</td>
                      <td>{click.label}</td>
                      <td>
                        <span className={click.status === "pass" ? "status-pass" : click.status === "fail" ? "status-fail" : ""}>
                          {click.outcome}
                        </span>
                      </td>
                      <td className="url-cell">{click.destinationUrl ?? "—"}</td>
                      <td>{click.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {lastAnalysis.pages.length > 1 && (
          <section className="scan-section">
            <h3>Crawled Pages ({lastAnalysis.pages.length})</h3>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Page</th><th>Title</th><th>Components</th><th>Links</th></tr>
                </thead>
                <tbody>
                  {lastAnalysis.pages.map((page) => (
                    <tr key={page.url}>
                      <td className="url-cell">{page.url}</td>
                      <td>{page.title}</td>
                      <td>{page.stats.totalComponents}</td>
                      <td>{page.stats.links}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <section className="scan-section">
          <div className="section-head">
            <h3>UI Components ({lastAnalysis.elements.length})</h3>
            <Link to="/inspector">View all →</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Selector</th><th>Tag</th><th>Text</th><th>Size</th></tr>
              </thead>
              <tbody>
                {lastAnalysis.elements.slice(0, 10).map((el, i) => (
                  <tr key={`${el.selector}-${i}`}>
                    <td><code>{el.selector}</code></td>
                    <td>{el.tag}</td>
                    <td>{el.text}</td>
                    <td>{el.width && el.height ? `${el.width}×${el.height}` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {lastAnalysis.colors.length > 0 && (
          <section className="scan-section">
            <div className="section-head">
              <h3>Color Scheme ({lastAnalysis.colors.length})</h3>
              <Link to="/inspector">View all →</Link>
            </div>
            <div className="color-chips">
              {lastAnalysis.colors.slice(0, 12).map((c) => (
                <div className="color-chip" key={c.color}>
                  <span className="color-swatch large" style={{ background: c.color }} />
                  <code>{rgbToHex(c.color)}</code>
                  <small>{c.count} uses</small>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="scan-section">
          <div className="section-head">
            <h3>Links ({lastAnalysis.links.length})</h3>
            <Link to="/links">View all →</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Text</th><th>URL</th><th>Status</th><th>Time</th><th>Reason</th></tr>
              </thead>
              <tbody>
                {lastAnalysis.links.slice(0, 10).map((link, i) => {
                  const broken = isBrokenLink(link);
                  return (
                  <tr key={i} className={broken ? "row-broken" : undefined}>
                    <td>{link.text}</td>
                    <td className="url-cell">{link.url}</td>
                    <td
                      className={
                        broken
                          ? "status-fail"
                          : link.status === "skipped" || link.status === "unverified"
                            ? "status-warn"
                            : "status-pass"
                      }
                    >
                      {link.status === "pending"
                        ? "—"
                        : link.status === "skipped"
                          ? "Skipped"
                          : link.status === "unverified"
                            ? "Unverified"
                            : link.status}
                    </td>
                    <td>{link.responseTime != null ? `${link.responseTime}ms` : "—"}</td>
                    <td className={broken ? "link-reason-fail" : "link-reason"}>
                      {link.status === "skipped"
                        ? (link.reason ?? "Non-HTTP link")
                        : link.status === "unverified"
                          ? (link.reason ?? "Could not verify automatically")
                          : broken
                            ? (link.reason ?? explainBrokenLink(link))
                            : "—"}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="scan-section">
          <div className="section-head">
            <h3>Auto-Generated Test Cases ({autoCases.length})</h3>
            <Link to="/test-cases">View all →</Link>
          </div>
          <TestCasesFlowTable cases={autoCases.slice(0, 15)} emptyMessage="No test cases yet." />
        </section>
      </div>
    </div>
  );
}
