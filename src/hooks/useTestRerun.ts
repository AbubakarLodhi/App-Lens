import { useCallback, useState } from "react";
import { useApp } from "../context/AppContext";
import { getProjectSiteAuth } from "../services/siteAuth";
import { filterTestCasesForTargetUrl } from "../services/testCaseGenerator";
import {
  applyRerunToStore,
  filterCasesForRerun,
  rerunTestCases,
  type RerunFilter,
} from "../services/testCaseRerun";
import { resolveTargetUrl } from "../services/urlUtils";
import type { TestCase } from "../types";

export function useTestRerun() {
  const {
    testCases,
    setTestCases,
    setReports,
    setScanState,
    activeProject,
    lastAnalysis,
    targetUrl,
  } = useApp();
  const [running, setRunning] = useState(false);

  const resolvedUrl = resolveTargetUrl(targetUrl);

  const urlCases = useCallback(() => {
    if (!activeProject || !resolvedUrl) return [];
    return filterTestCasesForTargetUrl(testCases, activeProject.id, resolvedUrl, {
      autoOnly: true,
    });
  }, [activeProject, resolvedUrl, testCases]);

  const runRerun = useCallback(
    async (casesToRun: TestCase[]) => {
      if (!activeProject || !resolvedUrl) {
        alert("Set a target URL and run a scan before re-running tests.");
        return;
      }

      if (casesToRun.length === 0) {
        alert("No matching test cases to re-run.");
        return;
      }

      setRunning(true);
      setScanState((prev) => ({
        ...prev,
        phase: "executing",
        progress: 50,
        message: `Re-running ${casesToRun.length} test case(s) against live site...`,
        error: null,
      }));

      try {
        const siteAuth = getProjectSiteAuth(activeProject);
        const result = await rerunTestCases({
          allProjectCases: testCases,
          casesToRun,
          url: resolvedUrl,
          previousAnalysis: lastAnalysis,
          projectId: activeProject.id,
          projectName: activeProject.name,
          siteAuth,
        });

        setTestCases(result.mergedCases);
        setReports((prev) =>
          applyRerunToStore(prev, activeProject.id, resolvedUrl, result.reports),
        );
        setScanState((prev) => ({
          ...prev,
          phase: "done",
          progress: 100,
          message: `Re-run complete — ${result.runSummary.passed} passed, ${result.runSummary.failed} failed`,
          result: result.analysis,
          error: null,
        }));
      } catch (err) {
        setScanState((prev) => ({
          ...prev,
          phase: "error",
          progress: 0,
          message: "",
          error: err instanceof Error ? err.message : "Re-run failed",
        }));
        alert(err instanceof Error ? err.message : "Re-run failed.");
      } finally {
        setRunning(false);
      }
    },
    [
      activeProject,
      resolvedUrl,
      testCases,
      lastAnalysis,
      setTestCases,
      setReports,
      setScanState,
    ],
  );

  const rerunWithFilter = useCallback(
    (filter: RerunFilter, selectedIds?: string[]) => {
      const pool = urlCases();
      const cases = filterCasesForRerun(pool, filter, selectedIds);
      return runRerun(cases);
    },
    [urlCases, runRerun],
  );

  const rerunFailed = useCallback(() => rerunWithFilter("failed"), [rerunWithFilter]);
  const rerunSkipped = useCallback(() => rerunWithFilter("skipped"), [rerunWithFilter]);
  const rerunAll = useCallback(() => rerunWithFilter("all"), [rerunWithFilter]);
  const rerunOne = useCallback(
    (id: string) => rerunWithFilter("selected", [id]),
    [rerunWithFilter],
  );

  const failedCount = urlCases().filter((tc) => tc.status === "fail").length;
  const skippedCount = urlCases().filter(
    (tc) => tc.status === "skipped" || tc.status === "not-run",
  ).length;

  return {
    running,
    rerunFailed,
    rerunSkipped,
    rerunAll,
    rerunOne,
    failedCount,
    skippedCount,
    canRerun: !!resolvedUrl && urlCases().length > 0,
  };
}
