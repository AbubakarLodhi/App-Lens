import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { fetchPublicReport, publicImage, type PublicReport } from "../services/shareApi";
import "./SharedReport.css";

const STATUS_TEXT: Record<string, string> = { passed: "Passed", failed: "Issues found", error: "Error", running: "Running" };

function MonitorReport({ report }: { report: PublicReport }) {
  const s = report.summary ?? {};
  return (
    <>
      <div className="sr-stats">
        <div><span>Visual changes</span><strong>{s.changed ?? 0}</strong></div>
        <div><span>New console errors</span><strong>{s.newConsoleErrors ?? 0}</strong></div>
        <div><span>Broken links</span><strong>{s.brokenLinks ?? 0}</strong></div>
        <div><span>Pages failed</span><strong>{s.errors ?? 0}</strong></div>
      </div>
      {report.ai && (
        <section className="sr-ai">
          <span className="sr-badge">AI review</span>
          {report.ai.headline && <h3>{report.ai.headline}</h3>}
          {report.ai.summary && <p>{report.ai.summary}</p>}
          <ul>
            {(report.ai.findings ?? []).map((f, i) => (
              <li key={i}>
                <b>[{f.severity}]</b> {f.title} — {f.explanation}
                {f.suggestedFix && <em> Fix: {f.suggestedFix}</em>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {(report.results ?? []).map((r) => (
        <section className={`sr-block sr-${r.status}`} key={r.key}>
          <header>
            <strong>{r.viewport}</strong> <span className="sr-url">{r.url}</span>
            <span className="sr-pill">
              {r.status === "changed" ? `Changed ${r.mismatchPercent?.toFixed(2)}%` : r.status === "pass" ? "No change" : r.status === "new" ? "New baseline" : "Error"}
              {r.review === "approved" ? " · accepted" : r.review === "bug" ? " · marked as bug" : ""}
            </span>
          </header>
          {r.error && <p className="sr-error">{r.error}</p>}
          <div className={`sr-images ${r.diff ? "sr-images-3" : ""}`}>
            {r.baseline && (
              <figure>
                <figcaption>Baseline</figcaption>
                <img src={publicImage(r.baseline) ?? ""} alt="Baseline" />
              </figure>
            )}
            {r.current && (
              <figure>
                <figcaption>Current</figcaption>
                <img src={publicImage(r.current) ?? ""} alt="Current" />
              </figure>
            )}
            {r.diff && (
              <figure>
                <figcaption>Changes (red)</figcaption>
                <img src={publicImage(r.diff) ?? ""} alt="Diff" />
              </figure>
            )}
          </div>
          {r.newConsoleErrors.length > 0 && (
            <p className="sr-small">New console errors: {r.newConsoleErrors.join(" · ")}</p>
          )}
          {r.brokenLinks.length > 0 && (
            <p className="sr-small">Broken links: {r.brokenLinks.map((l) => `${l.status} ${l.url}`).join(" · ")}</p>
          )}
        </section>
      ))}
    </>
  );
}

function TestReport({ report }: { report: PublicReport }) {
  const steps = report.steps ?? [];
  const passed = steps.filter((s) => s.status === "pass").length;
  return (
    <>
      <div className="sr-stats">
        <div><span>Steps passed</span><strong>{passed}/{steps.length}</strong></div>
        <div><span>Console errors</span><strong>{report.consoleErrors?.length ?? 0}</strong></div>
      </div>
      {report.analysis && (
        <section className="sr-ai">
          <span className="sr-badge">Claude's diagnosis</span>
          {report.analysis.explanation && <p>{report.analysis.explanation}</p>}
          {report.analysis.suggestedFix && <p><b>Fix:</b> {report.analysis.suggestedFix}</p>}
        </section>
      )}
      <ol className="sr-steps">
        {steps.map((s) => (
          <li key={s.index} className={`sr-step sr-step-${s.status}`}>
            <div>
              <strong>{s.status === "pass" ? "✓" : s.status === "fail" ? "✕" : "–"} {s.description || `${s.action} ${s.target}`}</strong>
              {s.error && <p className="sr-error">{s.error}</p>}
            </div>
            {s.screenshot && <img src={publicImage(s.screenshot) ?? ""} alt={`Step ${s.index + 1}`} />}
          </li>
        ))}
      </ol>
    </>
  );
}

export default function SharedReport() {
  const { token = "" } = useParams();
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchPublicReport>> | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetchPublicReport(token)
      .then((d) => {
        setData(d);
        document.title = `${d.report.title} — AppLens report`;
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load report."));
  }, [token]);

  if (error) {
    return (
      <div className="sr-page">
        <div className="sr-missing">
          <h1>Report unavailable</h1>
          <p>{error}</p>
        </div>
      </div>
    );
  }
  if (!data) return <div className="sr-page"><p className="sr-small">Loading report…</p></div>;

  const { report } = data;
  return (
    <div className="sr-page">
      <header className="sr-head">
        <div>
          <span className="sr-brand">AppLens report</span>
          <h1>{report.title}</h1>
          <p className="sr-small">
            {report.type === "monitor-run" ? "Visual monitoring run" : "Plain-English test run"} ·{" "}
            {new Date(report.startedAt).toLocaleString()} · triggered by {report.trigger}
            {report.startUrl ? ` · ${report.startUrl}` : ""}
          </p>
        </div>
        <div className="sr-head-actions">
          <span className={`sr-status sr-status-${report.status}`}>{STATUS_TEXT[report.status] ?? report.status}</span>
          <button type="button" className="btn btn-secondary sr-print" onClick={() => window.print()}>
            Download PDF
          </button>
        </div>
      </header>
      {report.type === "monitor-run" ? <MonitorReport report={report} /> : <TestReport report={report} />}
      <footer className="sr-foot sr-small">
        Shared {new Date(data.sharedAt).toLocaleDateString()}
        {data.expiresAt ? ` · link expires ${new Date(data.expiresAt).toLocaleDateString()}` : ""} · Generated by AppLens
      </footer>
    </div>
  );
}
