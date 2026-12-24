import HealthScoreCard from "../components/HealthScoreCard";
import { Link } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import ScanResults from "../components/ScanResults";
import { useApp } from "../context/AppContext";
import { countIssuesByCategory } from "../services/issueDetector";
import { filterTestCasesForTargetUrl } from "../services/testCaseGenerator";
import { resolveTargetUrl } from "../services/urlUtils";
import type { IssueCategory } from "../types";

const TOOLS: {
  to: string;
  title: string;
  description: string;
  color: string;
  issueCategory?: IssueCategory;
}[] = [
  { to: "/inspector", title: "UI Inspector", description: "Dimensions, colors, spacing, and component analysis.", color: "#2563eb", issueCategory: "ui-inspector" },
  { to: "/links", title: "Broken Link Checker", description: "Find broken links, status codes, and response times.", color: "#dc2626", issueCategory: "broken-links" },
  { to: "/console", title: "Console Logs", description: "Capture errors, warnings, info, and debug messages.", color: "#7c3aed", issueCategory: "console" },
  { to: "/screenshots", title: "Screenshots", description: "Capture and manage testing screenshots.", color: "#059669" },
  { to: "/recording", title: "Video Recording", description: "Record testing sessions for reports.", color: "#d97706" },
  { to: "/test-cases", title: "Test Cases", description: "Smoke, sanity, regression, positive, and negative tests.", color: "#0891b2" },
  { to: "/reports", title: "Reports", description: "Export testing results as Excel reports.", color: "#4f46e5" },
  { to: "/projects", title: "Projects", description: "Create and manage testing projects.", color: "#64748b" },
];

export default function Dashboard() {
  const { testCases, screenshots, videos, consoleLogs, activeProject, lastAnalysis, targetUrl } = useApp();

  const issueCounts = lastAnalysis ? countIssuesByCategory(lastAnalysis.issues) : null;

  const visibleTestCases =
    activeProject && (lastAnalysis?.url ?? resolveTargetUrl(targetUrl))
      ? filterTestCasesForTargetUrl(
          testCases,
          activeProject.id,
          lastAnalysis?.url ?? resolveTargetUrl(targetUrl),
          { autoOnly: true },
        )
      : [];

  const stats = [
    { label: "Test Cases", value: visibleTestCases.length },
    { label: "Screenshots", value: screenshots.length },
    { label: "Videos", value: videos.length },
    { label: "Console Logs", value: consoleLogs.length },
  ];

  const suiteCounts = {
    smoke: visibleTestCases.filter((tc) => tc.suite === "smoke").length,
    sanity: visibleTestCases.filter((tc) => tc.suite === "sanity").length,
    regression: visibleTestCases.filter((tc) => tc.suite === "regression").length,
  };

  return (
    <div>
      <PageHeader
        title="AppLens Dashboard"
        description={`Paste a link, click Scan Now to automate the site & generate test cases — ${activeProject?.name ?? "No project"}`}
      />

      <HealthScoreCard />

      <ScanResults />

      <h2 className="section-title">Testing Tools</h2>
      <p className="section-hint">
        {lastAnalysis
          ? "Cards show issue status from the latest scan. Red = problems found, green = OK."
          : "Paste a URL above to see issue status on each tool."}
      </p>

      <div className="dashboard-grid">
        {TOOLS.map((tool) => {
          const count = tool.issueCategory && issueCounts ? issueCounts[tool.issueCategory] : 0;
          const hasScan = !!lastAnalysis;
          const status = !hasScan ? "idle" : count > 0 ? "fail" : tool.issueCategory ? "pass" : "idle";

          return (
            <Link
              to={tool.to}
              className={`dashboard-card status-${status}`}
              key={tool.to}
              style={{ borderTopColor: tool.color }}
            >
              <div className="card-top">
                <h3>{tool.title}</h3>
                {hasScan && tool.issueCategory && (
                  <span className={`card-status status-${status}`}>
                    {count > 0 ? `${count} issue${count !== 1 ? "s" : ""}` : "OK"}
                  </span>
                )}
              </div>
              <p>{tool.description}</p>
              <span className="card-link">Open Tool →</span>
            </Link>
          );
        })}
      </div>

      <h2 className="section-title">Project Overview</h2>

      <div className="stats-grid">
        {stats.map((stat) => (
          <div className="stat-card" key={stat.label}>
            <span className="stat-value">{stat.value}</span>
            <span className="stat-label">{stat.label}</span>
          </div>
        ))}
      </div>

      <div className="suite-summary">
        <div className="suite-chip smoke">Smoke: {suiteCounts.smoke}</div>
        <div className="suite-chip sanity">Sanity: {suiteCounts.sanity}</div>
        <div className="suite-chip regression">Regression: {suiteCounts.regression}</div>
      </div>
    </div>
  );
}
