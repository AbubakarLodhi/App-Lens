import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useApp } from "../context/AppContext";
import { countIssuesByCategory } from "../services/issueDetector";
import { monitorApi, type Monitor } from "../services/monitorApi";
import { nlTestApi, type NlTest } from "../services/nlTestApi";
import type { IssueCategory } from "../types";
import Icon from "./icons";
import "./DashboardOverview.css";

type Status = "passed" | "failed" | "error" | "running" | "never";

const STATUS_LABEL: Record<Status, { icon: string; label: string }> = {
  passed: { icon: "✓", label: "Passed" },
  failed: { icon: "✕", label: "Failed" },
  error: { icon: "!", label: "Error" },
  running: { icon: "•", label: "Running" },
  never: { icon: "–", label: "Not run" },
};

const AREAS: { category: IssueCategory; label: string; to: string }[] = [
  { category: "broken-links", label: "Broken links", to: "/links" },
  { category: "console", label: "Console errors", to: "/console" },
  { category: "accessibility", label: "Accessibility", to: "/inspector" },
  { category: "ui-inspector", label: "Layout & UI", to: "/inspector" },
  { category: "seo", label: "SEO", to: "/inspector" },
  { category: "forms", label: "Forms", to: "/test-cases" },
  { category: "performance", label: "Performance", to: "/inspector" },
  { category: "api-tests", label: "API", to: "/api-tests" },
];

function StatusLabel({ status }: { status: Status }) {
  const s = STATUS_LABEL[status];
  return (
    <span className={`ov-status ov-${status}`}>
      <span aria-hidden="true">{s.icon}</span> {s.label}
    </span>
  );
}

function timeAgo(iso: string | null | undefined) {
  if (!iso) return "never";
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.round(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

function testStatus(t: NlTest): Status {
  if (t.busy) return "running";
  return (t.lastRun?.status as Status) ?? "never";
}

function monitorStatus(m: Monitor): Status {
  if (m.busy) return "running";
  return (m.lastRun?.status as Status) ?? "never";
}

interface Activity {
  id: string;
  kind: "test" | "monitor" | "report";
  title: string;
  detail: string;
  status: Status;
  at: string;
  to: string;
}

export default function DashboardOverview() {
  const { lastAnalysis, reports, activeProject } = useApp();
  const [tests, setTests] = useState<NlTest[] | null>(null);
  const [monitors, setMonitors] = useState<Monitor[] | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.allSettled([nlTestApi.list(), monitorApi.list()]).then(([t, m]) => {
      if (!alive) return;
      setTests(t.status === "fulfilled" ? t.value : []);
      setMonitors(m.status === "fulfilled" ? m.value : []);
      setOffline(t.status === "rejected" && m.status === "rejected");
    });
    return () => {
      alive = false;
    };
  }, []);

  const areaCounts = useMemo(() => {
    if (!lastAnalysis) return null;
    const counts = countIssuesByCategory(lastAnalysis.issues);
    return AREAS.map((a) => ({ ...a, count: counts[a.category] ?? 0 }));
  }, [lastAnalysis]);
  const maxArea = Math.max(1, ...(areaCounts?.map((a) => a.count) ?? [1]));
  const totalIssues = areaCounts?.reduce((s, a) => s + a.count, 0) ?? 0;

  const activity = useMemo<Activity[]>(() => {
    const items: Activity[] = [];
    for (const t of tests ?? []) {
      if (!t.lastRun) continue;
      items.push({
        id: `t-${t.lastRun.id}`,
        kind: "test",
        title: t.name,
        detail: `${t.lastRun.passedCount}/${t.lastRun.stepCount} steps passed`,
        status: t.lastRun.status as Status,
        at: t.lastRun.startedAt,
        to: "/plain-tests",
      });
    }
    for (const m of monitors ?? []) {
      if (!m.lastRun) continue;
      const s = m.lastRun.summary;
      items.push({
        id: `m-${m.lastRun.id}`,
        kind: "monitor",
        title: m.name,
        detail: s ? `${s.changed} changed · ${s.passed} unchanged` : m.lastRun.progress.message,
        status: m.lastRun.status as Status,
        at: m.lastRun.startedAt,
        to: "/monitoring",
      });
    }
    for (const r of reports.filter((r) => !activeProject || r.projectId === activeProject.id)) {
      items.push({
        id: `r-${r.id}`,
        kind: "report",
        title: r.name,
        detail: `${r.passed}/${r.total} test cases passed`,
        status: r.failed > 0 ? "failed" : "passed",
        at: r.createdAt,
        to: "/reports",
      });
    }
    return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6);
  }, [tests, monitors, reports, activeProject]);

  const testCounts = countStatuses((tests ?? []).map(testStatus));
  const monitorCounts = countStatuses((monitors ?? []).map(monitorStatus));

  return (
    <div className="ov">
      {areaCounts && (
        <section className="ov-card ov-areas">
          <header className="ov-head">
            <div>
              <h2>Latest scan by area</h2>
              <p>
                {totalIssues === 0
                  ? "No issues found in any area."
                  : `${totalIssues} issue${totalIssues === 1 ? "" : "s"} found. Click an area to see details.`}
              </p>
            </div>
          </header>
          <ul className="ov-bars">
            {areaCounts.map((a) => (
              <li key={a.category}>
                <Link to={a.to} className="ov-bar-row" title={`${a.label}: ${a.count} issue${a.count === 1 ? "" : "s"}`}>
                  <span className="ov-bar-label">{a.label}</span>
                  <span className="ov-bar-track">
                    {a.count > 0 && (
                      <span className="ov-bar-fill" style={{ width: `${(a.count / maxArea) * 100}%` }} />
                    )}
                  </span>
                  <span className={`ov-bar-value${a.count === 0 ? " ok" : ""}`}>{a.count === 0 ? "OK" : a.count}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="ov-grid">
        <AutomationCard
          title="Plain-English tests"
          icon="plaintests"
          to="/plain-tests"
          loading={tests === null}
          empty="No tests yet. Describe a journey in everyday words and AppLens runs it."
          cta="Write a test"
          counts={testCounts}
          rows={(tests ?? []).slice(0, 4).map((t) => ({
            id: t.id,
            name: t.name,
            sub: t.schedule && t.schedule !== "manual" ? `Runs ${t.schedule} · last ${timeAgo(t.lastRunAt)}` : `Last run ${timeAgo(t.lastRunAt)}`,
            status: testStatus(t),
          }))}
          total={tests?.length ?? 0}
        />
        <AutomationCard
          title="Visual monitors"
          icon="monitoring"
          to="/monitoring"
          loading={monitors === null}
          empty="No monitors yet. Watch your pages and get told when they change."
          cta="Add a monitor"
          counts={monitorCounts}
          rows={(monitors ?? []).slice(0, 4).map((m) => ({
            id: m.id,
            name: m.name,
            sub: m.nextRunAt ? `Next check ${new Date(m.nextRunAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}` : `Last check ${timeAgo(m.lastRunAt)}`,
            status: monitorStatus(m),
          }))}
          total={monitors?.length ?? 0}
        />
      </div>

      <section className="ov-card">
        <header className="ov-head">
          <div>
            <h2>Recent activity</h2>
            <p>The latest test runs, monitor checks and reports.</p>
          </div>
        </header>
        {offline ? (
          <p className="ov-empty">Can't reach the AppLens API, so test and monitor activity isn't shown.</p>
        ) : activity.length === 0 ? (
          <p className="ov-empty">Nothing has run yet. Scan a site, run a test or check a monitor and it shows up here.</p>
        ) : (
          <ol className="ov-timeline">
            {activity.map((a) => (
              <li key={a.id}>
                <span className={`ov-dot ov-${a.status}`} aria-hidden="true" />
                <Link to={a.to} className="ov-tl-body">
                  <span className="ov-tl-top">
                    <strong>{a.title}</strong>
                    <time dateTime={a.at}>{timeAgo(a.at)}</time>
                  </span>
                  <span className="ov-tl-sub">
                    <span className="ov-kind">{a.kind === "test" ? "Test" : a.kind === "monitor" ? "Monitor" : "Report"}</span>
                    {a.detail}
                    <StatusLabel status={a.status} />
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function countStatuses(list: Status[]) {
  return {
    passed: list.filter((s) => s === "passed").length,
    failed: list.filter((s) => s === "failed" || s === "error").length,
    never: list.filter((s) => s === "never").length,
  };
}

function AutomationCard(props: {
  title: string;
  icon: "plaintests" | "monitoring";
  to: string;
  loading: boolean;
  empty: string;
  cta: string;
  counts: { passed: number; failed: number; never: number };
  rows: { id: string; name: string; sub: string; status: Status }[];
  total: number;
}) {
  const { title, icon, to, loading, empty, cta, counts, rows, total } = props;
  return (
    <section className="ov-card ov-auto">
      <header className="ov-head">
        <span className={`ov-tile ov-tile-${icon}`}>
          <Icon name={icon} size={22} />
        </span>
        <div>
          <h2>{title}</h2>
          <p>{loading ? "Loading…" : total === 0 ? "None set up" : `${total} in this account`}</p>
        </div>
        <Link to={to} className="ov-more">
          View all →
        </Link>
      </header>

      {!loading && total > 0 && (
        <div className="ov-counts">
          <span><b className="ov-n ok">{counts.passed}</b> passing</span>
          <span><b className="ov-n bad">{counts.failed}</b> failing</span>
          <span><b className="ov-n">{counts.never}</b> not run</span>
        </div>
      )}

      {loading ? (
        <div className="ov-skel" aria-hidden="true">
          <span /><span /><span />
        </div>
      ) : total === 0 ? (
        <div className="ov-empty-cta">
          <p>{empty}</p>
          <Link to={to} className="btn btn-primary btn-sm">{cta}</Link>
        </div>
      ) : (
        <ul className="ov-list">
          {rows.map((r) => (
            <li key={r.id}>
              <Link to={to} className="ov-row">
                <span className="ov-row-text">
                  <strong>{r.name}</strong>
                  <small>{r.sub}</small>
                </span>
                <StatusLabel status={r.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
