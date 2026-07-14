import { Fragment, useMemo, useState } from "react";
import type { ReportTestCase, TestCase, TestSuite, TestStatus } from "../types";
import {
  PRIORITY_LABELS,
  TEST_STATUS_LABELS,
  TEST_SUITE_LABELS,
  TEST_TYPE_LABELS,
} from "../types";

type RowCase = TestCase | ReportTestCase;

interface TestCasesReportTableProps {
  cases: RowCase[];
  title?: string;
  emptyMessage?: string;
  onRerun?: (id: string) => void;
  rerunDisabled?: boolean;
}

function statusClass(status: TestStatus): string {
  if (status === "pass") return "status-pass";
  if (status === "fail") return "status-fail";
  if (status === "skipped") return "status-skipped";
  return "";
}

export default function TestCasesReportTable({
  cases,
  title = "Executed Test Cases",
  emptyMessage = "No test cases in this report.",
  onRerun,
  rerunDisabled = false,
}: TestCasesReportTableProps) {
  const [suiteFilter, setSuiteFilter] = useState<TestSuite | "all">("all");
  const [statusFilter, setStatusFilter] = useState<TestStatus | "all">("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    return cases.filter((tc) => {
      if (suiteFilter !== "all" && tc.suite !== suiteFilter) return false;
      if (statusFilter !== "all" && tc.status !== statusFilter) return false;
      return true;
    });
  }, [cases, suiteFilter, statusFilter]);

  return (
    <div className="test-cases-report">
      <div className="test-cases-report-header">
        <h3>{title}</h3>
        <span className="test-cases-count">{filtered.length} of {cases.length}</span>
      </div>

      <div className="filters-bar">
        <select value={suiteFilter} onChange={(e) => setSuiteFilter(e.target.value as TestSuite | "all")}>
          <option value="all">All Suites</option>
          <option value="smoke">Smoke</option>
          <option value="sanity">Sanity</option>
          <option value="regression">Regression</option>
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as TestStatus | "all")}>
          <option value="all">All Statuses</option>
          {Object.entries(TEST_STATUS_LABELS).map(([key, label]) => (
            <option key={key} value={key}>{label}</option>
          ))}
        </select>
      </div>

      <div className="table-wrap">
        <table className="data-table report-cases-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Suite</th>
              <th>Type</th>
              <th>Title</th>
              <th>Module</th>
              <th>Priority</th>
              <th>Status</th>
              <th>Details</th>
              {onRerun && <th>Re-run</th>}
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={onRerun ? 9 : 8} className="empty-state">{emptyMessage}</td>
              </tr>
            ) : (
              filtered.map((tc) => (
                <Fragment key={tc.id}>
                  <tr>
                    <td><code>{tc.testId}</code></td>
                    <td><span className={`badge badge-${tc.suite}`}>{TEST_SUITE_LABELS[tc.suite]}</span></td>
                    <td>{TEST_TYPE_LABELS[tc.type]}</td>
                    <td>{tc.title}</td>
                    <td>{tc.module}</td>
                    <td>{PRIORITY_LABELS[tc.priority]}</td>
                    <td className={statusClass(tc.status)}>{TEST_STATUS_LABELS[tc.status]}</td>
                    <td>
                      <button
                        type="button"
                        className="btn-link"
                        onClick={() => setExpandedId(expandedId === tc.id ? null : tc.id)}
                      >
                        {expandedId === tc.id ? "Hide" : "View"}
                      </button>
                    </td>
                    {onRerun && (
                      <td>
                        <button
                          type="button"
                          className="btn-link"
                          disabled={rerunDisabled}
                          onClick={() => onRerun(tc.id)}
                        >
                          Re-run
                        </button>
                      </td>
                    )}
                  </tr>
                  {expandedId === tc.id && (
                    <tr className="report-case-details-row">
                      <td colSpan={onRerun ? 9 : 8}>
                        <div className="report-case-details">
                          <p><strong>Description:</strong> {tc.description || "—"}</p>
                          <p><strong>Steps:</strong></p>
                          <pre>{tc.steps || "—"}</pre>
                          <p><strong>Expected Result:</strong> {tc.expectedResult || "—"}</p>
                          {tc.notes && <p><strong>Notes:</strong> {tc.notes}</p>}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
