import { useMemo, useState } from "react";
import PageHeader from "../components/PageHeader";
import TestCasesReportTable from "../components/TestCasesReportTable";
import { useApp } from "../context/AppContext";
import { useTestRerun } from "../hooks/useTestRerun";
import { exportTestCasesToExcel } from "../services/excelService";
import { toReportTestCase } from "../services/testCaseExecutor";
import { filterTestCasesForTargetUrl } from "../services/testCaseGenerator";
import { resolveTargetUrl } from "../services/urlUtils";
import type { TestReport, TestSuite } from "../types";
import { TEST_SUITE_LABELS } from "../types";

export default function Reports() {
  const { testCases, reports, setReports, activeProject, screenshots, consoleLogs, targetUrl } = useApp();
  const resolvedUrl = resolveTargetUrl(targetUrl);
  const [selectedReportId, setSelectedReportId] = useState<string | "current">("current");
  const { running, rerunFailed, rerunSkipped, rerunAll, rerunOne, failedCount, skippedCount, canRerun } =
    useTestRerun();

  const projectReports = useMemo(
    () => reports.filter((report) => report.projectId === activeProject?.id),
    [reports, activeProject?.id],
  );

  const autoCases = useMemo(
    () =>
      activeProject
        ? filterTestCasesForTargetUrl(testCases, activeProject.id, resolvedUrl, { autoOnly: true })
        : [],
    [testCases, activeProject, resolvedUrl],
  );

  const projectCases = useMemo(
    () =>
      activeProject
        ? filterTestCasesForTargetUrl(testCases, activeProject.id, resolvedUrl)
        : [],
    [testCases, activeProject, resolvedUrl],
  );

  const stats = useMemo(() => {
    const total = projectCases.length;
    const passed = projectCases.filter((tc) => tc.status === "pass").length;
    const failed = projectCases.filter((tc) => tc.status === "fail").length;
    const blocked = projectCases.filter((tc) => tc.status === "blocked").length;
    const skipped = projectCases.filter((tc) => tc.status === "skipped").length;
    const notRun = projectCases.filter((tc) => tc.status === "not-run").length;
    const passRate = total > 0 ? Math.round((passed / total) * 100) : 0;

    return { total, passed, failed, blocked, skipped, notRun, passRate };
  }, [projectCases]);

  const suiteStats = (suite: TestSuite) => {
    const cases = projectCases.filter((tc) => tc.suite === suite);
    return {
      total: cases.length,
      passed: cases.filter((tc) => tc.status === "pass").length,
      failed: cases.filter((tc) => tc.status === "fail").length,
    };
  };

  const generateReport = (suite: TestSuite | "all") => {
    if (!activeProject) return;

    const cases = suite === "all" ? projectCases : projectCases.filter((tc) => tc.suite === suite);
    const passed = cases.filter((tc) => tc.status === "pass").length;
    const failed = cases.filter((tc) => tc.status === "fail").length;
    const executed = passed + failed;
    const report: TestReport = {
      id: crypto.randomUUID(),
      projectId: activeProject.id,
      name: `${activeProject.name} — ${suite === "all" ? "Full" : TEST_SUITE_LABELS[suite]} Report`,
      suite,
      total: cases.length,
      passed,
      failed,
      blocked: cases.filter((tc) => tc.status === "blocked").length,
      skipped: cases.filter((tc) => tc.status === "skipped").length,
      notRun: cases.filter((tc) => tc.status === "not-run").length,
      passRate: executed > 0 ? Math.round((passed / executed) * 100) : 0,
      scanUrl: resolvedUrl ?? undefined,
      testCases: cases.map(toReportTestCase),
      createdAt: new Date().toISOString(),
    };

    setReports((prev) => [report, ...prev]);
  };

  const exportReport = (suite: TestSuite | "all") => {
    const base = autoCases.length > 0 ? autoCases : projectCases;
    const cases = suite === "all" ? base : base.filter((tc) => tc.suite === suite);
    const name = `${activeProject?.name ?? "report"}-${suite}.xlsx`;
    void exportTestCasesToExcel(
      cases,
      name,
      selectedReport?.scanUrl ?? resolvedUrl ?? undefined,
    ).catch((err) =>
      alert(err instanceof Error ? err.message : "Excel export failed."),
    );
  };

  const selectedReport = useMemo(() => {
    if (selectedReportId === "current") return null;
    return projectReports.find((report) => report.id === selectedReportId) ?? null;
  }, [selectedReportId, projectReports]);

  const displayedCases = useMemo(() => {
    if (selectedReport?.testCases?.length) {
      return selectedReport.testCases;
    }
    return autoCases.length > 0 ? autoCases : projectCases;
  }, [selectedReport, autoCases, projectCases]);

  return (
    <div>
      <PageHeader
        title="Reports"
        description="View test execution summary and export results to Excel for regression tracking."
      />

      <div className="stats-grid">
        <div className="stat-card">
          <span className="stat-value">{stats.total}</span>
          <span className="stat-label">Total Tests</span>
        </div>
        <div className="stat-card pass">
          <span className="stat-value">{stats.passed}</span>
          <span className="stat-label">Passed</span>
        </div>
        <div className="stat-card fail">
          <span className="stat-value">{stats.failed}</span>
          <span className="stat-label">Failed</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{stats.passRate}%</span>
          <span className="stat-label">Pass Rate</span>
        </div>
      </div>

      <div className="report-actions">
        {selectedReportId === "current" && canRerun && failedCount > 0 && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={running}
            onClick={() => void rerunFailed()}
          >
            {running ? "Re-running..." : `Re-run Failed (${failedCount})`}
          </button>
        )}
        {selectedReportId === "current" && canRerun && skippedCount > 0 && (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={running}
            onClick={() => void rerunSkipped()}
          >
            Re-run Skipped ({skippedCount})
          </button>
        )}
        {selectedReportId === "current" && canRerun && autoCases.length > 0 && (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={running}
            onClick={() => void rerunAll()}
          >
            Re-run All
          </button>
        )}
        <button type="button" className="btn btn-primary" onClick={() => generateReport("all")}>
          Generate Full Report
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => exportReport("all")}>
          Export All to Excel
        </button>
      </div>

      <div className="suite-reports">
        {(["smoke", "sanity", "regression"] as TestSuite[]).map((suite) => {
          const s = suiteStats(suite);
          return (
            <div className="report-card" key={suite}>
              <h3>{TEST_SUITE_LABELS[suite]} Tests</h3>
              <div className="report-stats">
                <span>Total: {s.total}</span>
                <span className="status-pass">Pass: {s.passed}</span>
                <span className="status-fail">Fail: {s.failed}</span>
              </div>
              <div className="report-card-actions">
                <button type="button" onClick={() => generateReport(suite)}>Save Report</button>
                <button type="button" onClick={() => exportReport(suite)}>Export Excel</button>
              </div>
            </div>
          );
        })}
      </div>

      <h2 className="section-title">Test Cases In Report</h2>
      {projectReports.length > 0 && (
        <div className="report-selector">
          <label>
            Show test cases from
            <select
              value={selectedReportId}
              onChange={(e) => setSelectedReportId(e.target.value)}
            >
              <option value="current">Latest scan (current URL)</option>
              {projectReports.map((report) => (
                <option key={report.id} value={report.id}>
                  {report.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <TestCasesReportTable
        cases={displayedCases}
        title={selectedReport ? selectedReport.name : "Latest Executed Test Cases"}
        emptyMessage="Run a scan to generate and execute test cases for this URL."
        onRerun={
          selectedReportId === "current" && canRerun ? (id) => void rerunOne(id) : undefined
        }
        rerunDisabled={running}
      />

      <h2 className="section-title">Saved Reports</h2>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Report Name</th>
              <th>Suite</th>
              <th>Total</th>
              <th>Passed</th>
              <th>Failed</th>
              <th>Blocked</th>
              <th>Skipped</th>
              <th>Pass Rate</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {projectReports.length === 0 ? (
              <tr>
                <td colSpan={9} className="empty-state">No saved reports yet. Run a scan to auto-generate execution reports.</td>
              </tr>
            ) : (
              projectReports.map((r) => (
                  <tr
                    key={r.id}
                    className={selectedReportId === r.id ? "selected-report-row" : ""}
                    onClick={() => setSelectedReportId(r.id)}
                  >
                    <td>{r.name}</td>
                    <td>{r.suite === "all" ? "All" : TEST_SUITE_LABELS[r.suite]}</td>
                    <td>{r.total}</td>
                    <td className="status-pass">{r.passed}</td>
                    <td className="status-fail">{r.failed}</td>
                    <td>{r.blocked}</td>
                    <td>{r.skipped}</td>
                    <td>{r.passRate ?? 0}%</td>
                    <td>
                      {new Date(r.createdAt).toLocaleString()}
                      {r.autoGenerated && <span className="auto-report-badge"> Auto</span>}
                    </td>
                  </tr>
                ))
            )}
          </tbody>
        </table>
      </div>

      <h2 className="section-title">Evidence Summary</h2>
      <div className="stats-grid">
        <div className="stat-card">
          <span className="stat-value">{screenshots.length}</span>
          <span className="stat-label">Screenshots</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{consoleLogs.filter((l) => l.level === "error").length}</span>
          <span className="stat-label">Console Errors</span>
        </div>
      </div>
    </div>
  );
}
