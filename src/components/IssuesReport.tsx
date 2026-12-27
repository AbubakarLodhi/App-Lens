import { Link } from "react-router-dom";
import type { IssueCategory, PageAnalysis, ScanIssue } from "../types";
import { ISSUE_CATEGORY_LABELS } from "../types";

const CATEGORY_ORDER: IssueCategory[] = [
  "general",
  "broken-links",
  "api-tests",
  "console",
  "ui-inspector",
  "accessibility",
  "seo",
  "forms",
  "performance",
];

interface IssuesReportProps {
  analysis: PageAnalysis;
}

function SeverityBadge({ severity }: { severity: ScanIssue["severity"] }) {
  return <span className={`severity-badge severity-${severity}`}>{severity}</span>;
}

export default function IssuesReport({ analysis }: IssuesReportProps) {
  const { issues, issueSummary } = analysis;
  const hasIssues = issues.length > 0;

  const grouped = CATEGORY_ORDER.map((cat) => ({
    category: cat,
    items: issues.filter((i) => i.category === cat),
  })).filter((g) => g.items.length > 0);

  const checksTotal = 12;
  const checksPassed = Math.max(0, checksTotal - issues.filter((i) => i.severity === "critical" || i.severity === "high").length);

  return (
    <section className="issues-report">
      <div className="issues-header">
        <div>
          <h3>Problems to fix</h3>
          <p className="issues-subtitle">
            {hasIssues
              ? `${issueSummary.total} problem${issueSummary.total === 1 ? "" : "s"} found — start with Critical and High`
              : "No major problems detected on this page"}
          </p>
        </div>
        <div className="issues-score">
          {hasIssues ? (
            <>
              <span className="score-fail">{issueSummary.total}</span>
              <small>issues</small>
            </>
          ) : (
            <>
              <span className="score-pass">✓</span>
              <small>healthy</small>
            </>
          )}
        </div>
      </div>

      <div className="severity-summary">
        {issueSummary.critical > 0 && (
          <span className="severity-pill critical">{issueSummary.critical} Critical</span>
        )}
        {issueSummary.high > 0 && (
          <span className="severity-pill high">{issueSummary.high} High</span>
        )}
        {issueSummary.medium > 0 && (
          <span className="severity-pill medium">{issueSummary.medium} Medium</span>
        )}
        {issueSummary.low > 0 && (
          <span className="severity-pill low">{issueSummary.low} Low</span>
        )}
        {!hasIssues && <span className="severity-pill pass">All checks passed</span>}
      </div>

      {hasIssues && (
        <div className="issues-scroll-body">
          <div className="issues-groups">
          {grouped.map(({ category, items }) => (
            <div className="issue-group" key={category}>
              <div className="issue-group-head">
                <h4>{ISSUE_CATEGORY_LABELS[category]}</h4>
                <span className="issue-count">{items.length} issue{items.length !== 1 ? "s" : ""}</span>
                <Link to={items[0].tool} className="issue-tool-link">
                  Open tool →
                </Link>
              </div>
              <ul className="issue-list">
                {items.map((issue) => (
                  <li key={issue.id} className={`issue-item severity-border-${issue.severity}`}>
                    <div className="issue-item-head">
                      <SeverityBadge severity={issue.severity} />
                      <strong>{issue.title}</strong>
                    </div>
                    <p>{issue.description}</p>
                    {issue.element &&
                      (issue.linkHref ? (
                        <a
                          href={issue.linkHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="a11y-href-link"
                          title={issue.element}
                        >
                          {issue.element.length > 60
                            ? `${issue.element.slice(0, 59)}…`
                            : issue.element}
                        </a>
                      ) : (
                        <code title={issue.element}>
                          {issue.element.length > 60
                            ? `${issue.element.slice(0, 59)}…`
                            : issue.element}
                        </code>
                      ))}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          </div>
        </div>
      )}

      {!hasIssues && (
        <div className="all-clear">
          <p>✓ Links working · ✓ SEO basics OK · ✓ No console errors · ✓ Components detected</p>
          <p>Approximately {checksPassed}/{checksTotal} automated checks passed.</p>
        </div>
      )}
    </section>
  );
}
