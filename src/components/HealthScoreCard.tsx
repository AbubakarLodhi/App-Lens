import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useApp } from "../context/AppContext";
import { fetchHealth, type HealthComponent, type HealthSummary } from "../services/insightsApi";
import "./HealthScoreCard.css";

const LABELS: Record<string, string> = {
  tests: "Plain-English tests",
  visual: "Visual stability",
  availability: "Pages loading",
  links: "Links",
  console: "Console errors",
  scan: "Latest scan issues",
};

const SCAN_WEIGHT = 15;

function statusFor(score: number) {
  if (score >= 85) return { key: "good", icon: "✓", label: "Healthy" };
  if (score >= 60) return { key: "warning", icon: "!", label: "Needs attention" };
  return { key: "critical", icon: "✕", label: "At risk" };
}

/** Trend line: one series, 2px line, crosshair + tooltip on hover. */
function Trend({ history }: { history: HealthSummary["history"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 320;
  const H = 96;
  const PAD = { l: 28, r: 8, t: 8, b: 18 };
  const n = history.length;
  const x = (i: number) => PAD.l + (n <= 1 ? 0 : (i / (n - 1)) * (W - PAD.l - PAD.r));
  const y = (v: number) => PAD.t + (1 - v / 100) * (H - PAD.t - PAD.b);

  // Break the line where a day has no data.
  const segments: string[] = [];
  let current = "";
  history.forEach((p, i) => {
    if (p.score == null) {
      if (current) segments.push(current);
      current = "";
      return;
    }
    current += `${current ? "L" : "M"}${x(i).toFixed(1)},${y(p.score).toFixed(1)}`;
  });
  if (current) segments.push(current);

  const hovered = hover != null ? history[hover] : null;
  const lastIdx = [...history].map((p, i) => (p.score != null ? i : -1)).filter((i) => i >= 0).pop();

  return (
    <div className="hs-trend">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Health score over the last days"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - rect.left) / rect.width) * W;
          const i = Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (n - 1));
          setHover(Math.max(0, Math.min(n - 1, i)));
        }}
      >
        {[0, 50, 100].map((g) => (
          <g key={g}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(g)} y2={y(g)} className="hs-grid" />
            <text x={PAD.l - 6} y={y(g) + 3} className="hs-axis" textAnchor="end">
              {g}
            </text>
          </g>
        ))}
        <text x={PAD.l} y={H - 4} className="hs-axis">
          {history[0]?.date.slice(5)}
        </text>
        <text x={W - PAD.r} y={H - 4} className="hs-axis" textAnchor="end">
          Today
        </text>
        {segments.map((d, i) => (
          <path key={i} d={d} className="hs-line" />
        ))}
        {lastIdx != null && hover == null && (
          <circle cx={x(lastIdx)} cy={y(history[lastIdx].score ?? 0)} r={4} className="hs-dot" />
        )}
        {hovered && hover != null && (
          <>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} className="hs-crosshair" />
            {hovered.score != null && <circle cx={x(hover)} cy={y(hovered.score)} r={4} className="hs-dot" />}
          </>
        )}
      </svg>
      {hovered && hover != null && (
        <div className="hs-tooltip" style={{ left: `${Math.min(82, Math.max(18, (x(hover) / W) * 100))}%` }}>
          <span>{new Date(`${hovered.date}T00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
          <strong>{hovered.score ?? "No data"}</strong>
        </div>
      )}
    </div>
  );
}

export default function HealthScoreCard() {
  const { lastAnalysis } = useApp();
  const [data, setData] = useState<HealthSummary | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetchHealth(14).then(setData).catch((err) => setError(err instanceof Error ? err.message : "Could not load health."));
  }, []);

  // Blend in the latest client-side scan (issues found by Scan Now).
  const { score, components } = useMemo(() => {
    const comps: Record<string, HealthComponent> = { ...(data?.components ?? {}) };
    const weights: Record<string, number> = { ...(data?.weights ?? {}), scan: SCAN_WEIGHT };
    const summary = lastAnalysis?.issueSummary;
    if (summary) {
      const weighted = summary.critical * 4 + summary.high * 2 + summary.medium + summary.low * 0.5;
      comps.scan = {
        score: 1 / (1 + weighted / 10),
        detail: summary.total ? `${summary.total} issue${summary.total === 1 ? "" : "s"} in the last scan` : "No issues in the last scan",
      };
    }
    let total = 0;
    let weight = 0;
    for (const [k, c] of Object.entries(comps)) {
      const w = weights[k] ?? 0;
      total += c.score * w;
      weight += w;
    }
    return { score: weight ? Math.round((total / weight) * 100) : null, components: comps };
  }, [data, lastAnalysis]);

  if (error) return null;
  if (!data) return <div className="hs-card hs-loading">Loading health score…</div>;

  const entries = Object.entries(components);
  if (score == null) {
    return (
      <div className="hs-card hs-empty">
        <div>
          <h2>Project health</h2>
          <p>
            Run a scan, set up <Link to="/monitoring">Visual Monitoring</Link> or add{" "}
            <Link to="/plain-tests">Plain-English Tests</Link> to get a 0–100 health score with a daily trend.
          </p>
        </div>
      </div>
    );
  }

  const status = statusFor(score);
  const attention = [
    ...data.attention.failingTests.map((t) => ({ key: t.id, text: `Test failing: ${t.name}`, to: `/plain-tests?test=${t.id}&run=${t.runId}` })),
    ...data.attention.changedMonitors.map((m) => ({ key: m.id, text: `Monitor needs review: ${m.name}`, to: `/monitoring?monitor=${m.id}&run=${m.runId}` })),
  ];

  return (
    <section className="hs-card" aria-label="Project health score">
      <div className="hs-hero">
        <span className="hs-eyebrow">Project health</span>
        <div className="hs-score">
          {score}
          <small>/100</small>
        </div>
        <span className={`hs-status hs-status-${status.key}`}>
          <span className="hs-status-icon" aria-hidden="true">
            {status.icon}
          </span>
          {status.label}
        </span>
      </div>

      <div className="hs-parts">
        {entries.map(([key, c]) => (
          <div className="hs-part" key={key}>
            <div className="hs-part-head">
              <span>{LABELS[key] ?? key}</span>
              <strong>{Math.round(c.score * 100)}</strong>
            </div>
            <div className="hs-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(c.score * 100)}>
              <div style={{ width: `${Math.max(2, c.score * 100)}%` }} />
            </div>
            <small>{c.detail}</small>
          </div>
        ))}
      </div>

      <div className="hs-side">
        <span className="hs-eyebrow">Last 14 days</span>
        <Trend history={data.history} />
        <details className="hs-table">
          <summary>Show data</summary>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Score</th>
              </tr>
            </thead>
            <tbody>
              {data.history.map((p) => (
                <tr key={p.date}>
                  <td>{p.date}</td>
                  <td>{p.score ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
        {attention.length > 0 && (
          <ul className="hs-attention">
            {attention.slice(0, 4).map((a) => (
              <li key={a.key}>
                <Link to={a.to}>{a.text}</Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
