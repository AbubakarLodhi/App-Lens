import { useMemo, useState } from "react";
import type { ReportTestCase, TestCase, TestStatus } from "../types";
import { sortTestCasesByFlow } from "../types";
import TestCasesFlowTable from "./TestCasesFlowTable";

type RowCase = TestCase | ReportTestCase;

interface TestCasesReportTableProps {
  cases: RowCase[];
  title?: string;
  emptyMessage?: string;
  onRerun?: (id: string) => void;
  rerunDisabled?: boolean;
}

export default function TestCasesReportTable({
  cases,
  title = "Executed Test Cases",
  emptyMessage = "No test cases in this report.",
  onRerun,
  rerunDisabled = false,
}: TestCasesReportTableProps) {
  const [statusFilter, setStatusFilter] = useState<TestStatus | "all">("all");

  const filtered = useMemo(() => {
    const matched = cases.filter((tc) => {
      if (statusFilter !== "all" && tc.status !== statusFilter) return false;
      return true;
    });
    return "createdAt" in (matched[0] ?? {})
      ? sortTestCasesByFlow(matched as TestCase[])
      : matched;
  }, [cases, statusFilter]);

  return (
    <div className="test-cases-report">
      <div className="test-cases-report-header">
        <h3>{title}</h3>
        <span className="test-cases-count">{filtered.length} of {cases.length}</span>
      </div>

      <div className="filters-bar">
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as TestStatus | "all")}>
          <option value="all">All Statuses</option>
          <option value="pass">Pass</option>
          <option value="fail">Fail</option>
          <option value="skipped">Skipped</option>
          <option value="blocked">Blocked</option>
          <option value="not-run">Not Run</option>
        </select>
      </div>

      <TestCasesFlowTable
        cases={filtered}
        emptyMessage={emptyMessage}
        showActions={Boolean(onRerun)}
        onRerun={onRerun}
        rerunDisabled={rerunDisabled}
        canRerun={() => Boolean(onRerun)}
      />
    </div>
  );
}
