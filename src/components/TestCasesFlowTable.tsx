import type { ReportTestCase, TestCase, TestStatus } from "../types";
import {
  PRIORITY_LABELS,
  sortTestCasesByFlow,
  TEST_STATUS_LABELS,
  TEST_SUITE_LABELS,
} from "../types";

type FlowCase = TestCase | ReportTestCase;

function cellText(value: string | null | undefined): string {
  return value?.trim() ? value : "—";
}

function hasCreatedAt(tc: FlowCase): tc is TestCase {
  return "createdAt" in tc && typeof tc.createdAt === "string";
}

interface TestCasesFlowTableProps {
  cases: FlowCase[];
  emptyMessage?: string;
  onStatusChange?: (id: string, status: TestStatus) => void;
  onEdit?: (tc: TestCase) => void;
  onDelete?: (id: string) => void;
  onRerun?: (id: string) => void;
  rerunDisabled?: boolean;
  showActions?: boolean;
  canRerun?: (tc: FlowCase) => boolean;
}

export default function TestCasesFlowTable({
  cases,
  emptyMessage = "No test cases.",
  onStatusChange,
  onEdit,
  onDelete,
  onRerun,
  rerunDisabled = false,
  showActions = false,
  canRerun,
}: TestCasesFlowTableProps) {
  const ordered = cases.some(hasCreatedAt) ? sortTestCasesByFlow(cases as TestCase[]) : cases;
  const colSpan = showActions ? 11 : 10;

  return (
    <div className="table-wrap test-cases-table-wrap">
      <table className="data-table test-cases-table">
        <thead>
          <tr>
            <th className="col-id">Test ID</th>
            <th className="col-suite">Suite</th>
            <th className="col-module">Module</th>
            <th className="col-title">Title</th>
            <th className="col-description">Description</th>
            <th className="col-priority">Priority</th>
            <th className="col-preconditions">Preconditions</th>
            <th className="col-steps">Test Steps</th>
            <th className="col-expected">Expected Result</th>
            <th className="col-status">Status</th>
            {showActions && <th className="col-actions">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {ordered.length === 0 ? (
            <tr>
              <td colSpan={colSpan} className="empty-state">{emptyMessage}</td>
            </tr>
          ) : (
            ordered.map((tc) => (
                <tr key={tc.id}>
                  <td className="col-id"><code>{tc.testId}</code></td>
                  <td className="col-suite">
                    <span className={`badge badge-${tc.suite}`}>
                      {TEST_SUITE_LABELS[tc.suite]}
                    </span>
                  </td>
                  <td className="col-module">{cellText(tc.module)}</td>
                  <td className="col-title cell-multiline">{cellText(tc.title)}</td>
                  <td className="col-description cell-multiline">{cellText(tc.description)}</td>
                  <td className="col-priority">
                    <span className={`priority-pill priority-${tc.priority}`}>
                      {PRIORITY_LABELS[tc.priority]}
                    </span>
                  </td>
                  <td className="col-preconditions cell-multiline">{cellText(tc.preconditions)}</td>
                  <td className="col-steps cell-multiline">{cellText(tc.steps)}</td>
                  <td className="col-expected cell-multiline">{cellText(tc.expectedResult)}</td>
                  <td className="col-status">
                    {onStatusChange ? (
                      <select
                        className={`status-select status-${tc.status}`}
                        value={tc.status}
                        onChange={(e) => onStatusChange(tc.id, e.target.value as TestStatus)}
                      >
                        {Object.entries(TEST_STATUS_LABELS).map(([key, label]) => (
                          <option key={key} value={key}>{label}</option>
                        ))}
                      </select>
                    ) : (
                      <span className={`status-label status-${tc.status}`}>
                        {TEST_STATUS_LABELS[tc.status]}
                      </span>
                    )}
                  </td>
                  {showActions && (
                    <td className="col-actions actions-cell">
                      {onRerun && canRerun?.(tc) && (
                        <button
                          type="button"
                          disabled={rerunDisabled}
                          onClick={() => onRerun(tc.id)}
                        >
                          Re-run
                        </button>
                      )}
                      {onEdit && hasCreatedAt(tc) && (
                        <button type="button" onClick={() => onEdit(tc)}>Edit</button>
                      )}
                      {onDelete && (
                        <button
                          type="button"
                          className="btn-danger-text"
                          onClick={() => onDelete(tc.id)}
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))
          )}
        </tbody>
      </table>
    </div>
  );
}
