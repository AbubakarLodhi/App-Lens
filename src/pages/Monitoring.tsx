import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import ShareButton from "../components/ShareButton";
import { useApp } from "../context/AppContext";
import {
  monitorApi,
  monitorImageUrl,
  type Monitor,
  type MonitorInput,
  type MonitorMeta,
  type MonitorRun,
  type MonitorRunSummary,
  type RunResult,
  type ScheduleId,
  type ViewportId,
} from "../services/monitorApi";
import "./Monitoring.css";

const SCHEDULE_LABELS: Record<ScheduleId, string> = {
  manual: "Manual only",
  "15m": "Every 15 minutes",
  hourly: "Every hour",
  "6h": "Every 6 hours",
  daily: "Every day",
};

const VIEWPORT_LABELS: Record<string, string> = {
  desktop: "Desktop 1280",
  laptop: "Laptop 1440",
  tablet: "Tablet 768",
  mobile: "Mobile 390",
  iphone15: "iPhone 15",
  iphoneSE: "iPhone SE",
  pixel9: "Pixel 9",
  galaxyS24: "Galaxy S24",
  ipadAir: "iPad Air",
};

function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "—";
  const diff = Date.now() - new Date(iso).getTime();
  const abs = Math.abs(diff);
  const fmt = (n: number, u: string) => `${n} ${u}${n === 1 ? "" : "s"}`;
  const text =
    abs < 60_000
      ? "moments"
      : abs < 3_600_000
        ? fmt(Math.round(abs / 60_000), "minute")
        : abs < 86_400_000
          ? fmt(Math.round(abs / 3_600_000), "hour")
          : fmt(Math.round(abs / 86_400_000), "day");
  return diff >= 0 ? `${text} ago` : `in ${text}`;
}

function emptyInput(url: string): MonitorInput {
  return {
    name: "",
    urls: url && /^https?:/i.test(url) ? [url] : [],
    viewports: ["desktop", "mobile"],
    schedule: "daily",
    threshold: 0.5,
    webhookUrl: "",
    aiEnabled: true,
    checkLinks: true,
    enabled: true,
  };
}

function RunStatusPill({ run }: { run: Pick<MonitorRun, "status"> | null }) {
  if (!run) return <span className="mon-pill mon-pill-idle">No runs</span>;
  const label = { running: "Running", passed: "Passed", failed: "Changes found", error: "Error" }[run.status];
  return <span className={`mon-pill mon-pill-${run.status}`}>{label}</span>;
}

function MonitorForm({
  initial,
  meta,
  onCancel,
  onSave,
}: {
  initial: MonitorInput;
  meta: MonitorMeta | null;
  onCancel: () => void;
  onSave: (input: MonitorInput) => Promise<void>;
}) {
  const [form, setForm] = useState(initial);
  const [urlsText, setUrlsText] = useState(initial.urls.join("\n"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const toggleViewport = (v: ViewportId) =>
    setForm((f) => ({
      ...f,
      viewports: f.viewports.includes(v) ? f.viewports.filter((x) => x !== v) : [...f.viewports, v],
    }));

  const submit = async () => {
    setError("");
    setSaving(true);
    try {
      await onSave({ ...form, urls: urlsText.split(/\s+/).map((u) => u.trim()).filter(Boolean) });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save monitor.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal modal-wide mon-form" onClick={(e) => e.stopPropagation()}>
        <h2>{initial.name ? "Edit monitor" : "New visual monitor"}</h2>
        {error && <div className="alert alert-error">{error}</div>}
        <div className="form-grid">
          <label className="full-width">
            Name
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. Marketing site"
            />
          </label>
          <label className="full-width">
            Pages to watch (one URL per line, up to 20)
            <textarea
              rows={4}
              value={urlsText}
              onChange={(e) => setUrlsText(e.target.value)}
              placeholder={"https://example.com/\nhttps://example.com/pricing"}
              spellCheck={false}
            />
          </label>
          <div className="full-width">
            <span className="field-label">Screen sizes</span>
            <div className="mon-checks">
              {(meta?.viewports ?? Object.keys(VIEWPORT_LABELS).map((id) => ({ id, label: VIEWPORT_LABELS[id] }))).map((v) => (
                <label key={v.id} className="mon-check">
                  <input type="checkbox" checked={form.viewports.includes(v.id)} onChange={() => toggleViewport(v.id)} />
                  {v.label}
                </label>
              ))}
            </div>
          </div>
          <label>
            Schedule
            <select
              value={form.schedule}
              onChange={(e) => setForm({ ...form, schedule: e.target.value as ScheduleId })}
            >
              {(Object.keys(SCHEDULE_LABELS) as ScheduleId[]).map((s) => (
                <option key={s} value={s}>
                  {SCHEDULE_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Change threshold (% of pixels)
            <input
              type="number"
              step="0.1"
              min="0"
              max="50"
              value={form.threshold}
              onChange={(e) => setForm({ ...form, threshold: Number(e.target.value) })}
            />
          </label>
          <label className="full-width">
            Alert webhook (Slack, Discord or any URL — optional)
            <input
              value={form.webhookUrl}
              onChange={(e) => setForm({ ...form, webhookUrl: e.target.value })}
              placeholder="https://hooks.slack.com/services/…"
            />
          </label>
          <div className="full-width mon-checks">
            <label className="mon-check">
              <input
                type="checkbox"
                checked={form.aiEnabled}
                onChange={(e) => setForm({ ...form, aiEnabled: e.target.checked })}
              />
              AI review of changes
            </label>
            <label className="mon-check">
              <input
                type="checkbox"
                checked={form.checkLinks}
                onChange={(e) => setForm({ ...form, checkLinks: e.target.checked })}
              />
              Check links on each page
            </label>
            <label className="mon-check">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
              />
              Scheduled runs enabled
            </label>
          </div>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={submit} disabled={saving}>
            {saving ? "Saving…" : "Save monitor"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ResultCard({
  monitorId,
  result,
  busy,
  onApprove,
  onReject,
}: {
  monitorId: string;
  result: RunResult;
  busy: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const [view, setView] = useState<"side" | "diff">(result.status === "changed" ? "diff" : "side");
  const baseline = monitorImageUrl(monitorId, result.baselineFile);
  const current = monitorImageUrl(monitorId, result.screenshotFile);
  const diff = monitorImageUrl(monitorId, result.diffFile);
  const statusLabel = { pass: "No change", changed: "Changed", new: "New baseline", error: "Error" }[result.status];

  return (
    <article className={`mon-result mon-result-${result.status}`}>
      <header className="mon-result-head">
        <div>
          <span className={`mon-pill mon-pill-r-${result.status}`}>{statusLabel}</span>
          <span className="mon-viewport">{VIEWPORT_LABELS[result.viewport] ?? result.viewport}</span>
          <a href={result.url} target="_blank" rel="noreferrer" className="mon-url">
            {result.url}
          </a>
        </div>
        <div className="mon-result-meta">
          {result.mismatchPercent != null && <strong>{result.mismatchPercent.toFixed(2)}% changed</strong>}
          {result.review === "approved" && <span className="mon-pill mon-pill-passed">Accepted</span>}
          {result.review === "bug" && <span className="mon-pill mon-pill-failed">Marked as bug</span>}
        </div>
      </header>

      {result.error && <div className="alert alert-error">{result.error}</div>}

      {current && (
        <>
          {diff && (
            <div className="tabs mon-tabs">
              <button type="button" className={view === "diff" ? "active" : ""} onClick={() => setView("diff")}>
                Highlighted changes
              </button>
              <button type="button" className={view === "side" ? "active" : ""} onClick={() => setView("side")}>
                Before / after
              </button>
            </div>
          )}
          <div className={`mon-images ${view === "side" && baseline && diff ? "mon-images-2" : ""}`}>
            {view === "diff" && diff ? (
              <figure>
                <figcaption>Red = changed pixels</figcaption>
                <a href={diff} target="_blank" rel="noreferrer">
                  <img src={diff} alt="Diff" loading="lazy" />
                </a>
              </figure>
            ) : (
              <>
                {baseline && diff && (
                  <figure>
                    <figcaption>Baseline (approved)</figcaption>
                    <a href={baseline} target="_blank" rel="noreferrer">
                      <img src={baseline} alt="Baseline" loading="lazy" />
                    </a>
                  </figure>
                )}
                <figure>
                  <figcaption>{diff ? "Current" : "Captured"}</figcaption>
                  <a href={current} target="_blank" rel="noreferrer">
                    <img src={current} alt="Current" loading="lazy" />
                  </a>
                </figure>
              </>
            )}
          </div>
          {result.truncated && <p className="hint">Long page — the first 6000px are compared.</p>}
        </>
      )}

      {(result.newConsoleErrors.length > 0 || result.newBrokenLinks.length > 0 || result.brokenLinks.length > 0) && (
        <div className="mon-issues">
          {result.newConsoleErrors.length > 0 && (
            <div>
              <h4>New console errors</h4>
              <ul>
                {result.newConsoleErrors.map((e) => (
                  <li key={e}>
                    <code>{e}</code>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {result.brokenLinks.length > 0 && (
            <div>
              <h4>Broken links ({result.brokenLinks.length})</h4>
              <ul>
                {result.brokenLinks.map((l) => (
                  <li key={l.url}>
                    <span className="status-fail">{l.status}</span>{" "}
                    {result.newBrokenLinks.some((n) => n.url === l.url) && <span className="mon-new">new</span>}{" "}
                    <a href={l.url} target="_blank" rel="noreferrer">
                      {l.text || l.url}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {result.status === "changed" && !result.review && (
        <div className="mon-result-actions">
          <button type="button" className="btn btn-primary btn-sm" onClick={onApprove} disabled={busy}>
            Accept as new baseline
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onReject} disabled={busy}>
            Mark as bug
          </button>
        </div>
      )}
    </article>
  );
}

function AiPanel({
  run,
  analyzing,
  onAnalyze,
}: {
  run: MonitorRun;
  analyzing: boolean;
  onAnalyze: () => void;
}) {
  const ai = run.ai;
  if (run.status === "running") return null;
  if (!ai) {
    return (
      <div className="mon-ai mon-ai-empty">
        <div>
          <strong>AI review</strong>
          <p>No AI review for this run.</p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onAnalyze} disabled={analyzing}>
          {analyzing ? "Claude is reviewing…" : "Ask Claude to review"}
        </button>
      </div>
    );
  }
  if (ai.error) {
    return (
      <div className="mon-ai mon-ai-error">
        <div>
          <strong>AI review unavailable</strong>
          <p>{ai.error}</p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onAnalyze} disabled={analyzing}>
          {analyzing ? "Claude is reviewing…" : "Retry AI review"}
        </button>
      </div>
    );
  }
  return (
    <div className={`mon-ai mon-ai-${ai.verdict}`}>
      <div className="mon-ai-head">
        <span className="mon-ai-badge">AI · {ai.provider === "cli" ? "Claude subscription" : "Claude API"}</span>
        <span className={`mon-pill mon-verdict-${ai.verdict}`}>
          {ai.verdict === "regression" ? "Likely regression" : ai.verdict === "review" ? "Needs review" : "Looks fine"}
        </span>
        <button type="button" className="btn-link" onClick={onAnalyze} disabled={analyzing}>
          {analyzing ? "Re-running…" : "Re-run"}
        </button>
      </div>
      {ai.headline && <h3>{ai.headline}</h3>}
      {ai.summary && <p>{ai.summary}</p>}
      {ai.findings && ai.findings.length > 0 && (
        <ul className="mon-findings">
          {ai.findings.map((f, i) => (
            <li key={i} className={f.likelyIntentional ? "mon-finding-intentional" : ""}>
              <span className={`priority-pill priority-${f.severity === "info" ? "low" : f.severity}`}>
                {f.severity}
              </span>
              <div>
                <strong>{f.title}</strong>
                {f.likelyIntentional && <span className="mon-new">probably intentional</span>}
                <p>{f.explanation}</p>
                {f.suggestedFix && (
                  <p className="mon-fix">
                    <b>Fix:</b> {f.suggestedFix}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function Monitoring() {
  const { targetUrl } = useApp();
  const [params, setParams] = useSearchParams();
  const [meta, setMeta] = useState<MonitorMeta | null>(null);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [runs, setRuns] = useState<MonitorRunSummary[]>([]);
  const [run, setRun] = useState<MonitorRun | null>(null);
  const [formFor, setFormFor] = useState<"new" | Monitor | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [copied, setCopied] = useState(false);

  const selectedId = params.get("monitor");
  const selectedRunId = params.get("run");
  const selected = monitors.find((m) => m.id === selectedId) ?? null;

  const select = useCallback(
    (monitorId: string | null, runId?: string | null) => {
      const next = new URLSearchParams();
      if (monitorId) next.set("monitor", monitorId);
      if (runId) next.set("run", runId);
      setParams(next, { replace: true });
    },
    [setParams],
  );

  const refreshMonitors = useCallback(async () => {
    try {
      setMonitors(await monitorApi.list());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load monitors.");
    }
  }, []);

  useEffect(() => {
    void refreshMonitors();
    monitorApi.meta().then(setMeta).catch(() => {});
  }, [refreshMonitors]);

  // Default selection: first monitor.
  useEffect(() => {
    if (!selectedId && monitors.length) select(monitors[0].id);
  }, [monitors, selectedId, select]);

  // Load runs for the selected monitor; default to the latest run.
  useEffect(() => {
    if (!selectedId) {
      setRuns([]);
      setRun(null);
      return;
    }
    monitorApi
      .runs(selectedId)
      .then((list) => {
        setRuns(list);
        if (!selectedRunId && list[0]) select(selectedId, list[0].id);
      })
      .catch(() => setRuns([]));
  }, [selectedId, selectedRunId, select]);

  useEffect(() => {
    if (!selectedRunId) {
      setRun(null);
      return;
    }
    monitorApi.getRun(selectedRunId).then(setRun).catch(() => setRun(null));
  }, [selectedRunId]);

  // Poll while a run is in progress.
  const anyRunning = run?.status === "running" || monitors.some((m) => m.busy);
  useEffect(() => {
    if (!anyRunning) return;
    const timer = setInterval(async () => {
      if (selectedRunId) {
        const fresh = await monitorApi.getRun(selectedRunId).catch(() => null);
        if (fresh) setRun(fresh);
      }
      if (selectedId) monitorApi.runs(selectedId).then(setRuns).catch(() => {});
      void refreshMonitors();
    }, 2500);
    return () => clearInterval(timer);
  }, [anyRunning, selectedRunId, selectedId, refreshMonitors]);

  const save = async (input: MonitorInput) => {
    if (formFor && formFor !== "new") {
      await monitorApi.update(formFor.id, input);
      setFormFor(null);
      await refreshMonitors();
    } else {
      const created = await monitorApi.create(input);
      setFormFor(null);
      await refreshMonitors();
      select(created.id);
    }
  };

  const act = async (fn: () => Promise<unknown>) => {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const runNow = (m: Monitor) =>
    act(async () => {
      const { run: started } = await monitorApi.run(m.id);
      await refreshMonitors();
      select(m.id, started.id);
    });

  const remove = (m: Monitor) => {
    if (!window.confirm(`Delete "${m.name}" with all its baselines and run history?`)) return;
    void act(async () => {
      await monitorApi.remove(m.id);
      select(null);
      await refreshMonitors();
    });
  };

  const approve = (keys?: string[]) =>
    run &&
    act(async () => {
      const out = await monitorApi.approve(run.id, keys);
      setRun(out.run);
      await refreshMonitors();
    });

  const reject = (key: string) =>
    run &&
    act(async () => {
      const note = window.prompt("Optional note about the bug:") ?? "";
      setRun(await monitorApi.reject(run.id, key, note));
    });

  const analyze = async () => {
    if (!run) return;
    setAnalyzing(true);
    setError("");
    try {
      setRun(await monitorApi.analyze(run.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI review failed.");
      const fresh = await monitorApi.getRun(run.id).catch(() => null);
      if (fresh) setRun(fresh);
    } finally {
      setAnalyzing(false);
    }
  };

  const pendingChanges = useMemo(
    () => run?.results.filter((r) => r.status === "changed" && !r.review) ?? [],
    [run],
  );

  const sortedResults = useMemo(() => {
    const order = { error: 0, changed: 1, new: 2, pass: 3 };
    return [...(run?.results ?? [])].sort((a, b) => order[a.status] - order[b.status]);
  }, [run]);

  return (
    <div className="monitoring-page">
      <PageHeader
        title="Visual Monitoring"
        description="Watch pages on a schedule, compare screenshots with approved baselines, and let Claude explain what broke."
        actions={
          <button type="button" className="btn btn-primary" onClick={() => setFormFor("new")}>
            + New monitor
          </button>
        }
      />

      {error && <div className="alert alert-error">{error}</div>}
      {meta?.aiProvider === "cli" && (
        <p className="hint mon-ai-note">
          AI reviews use the Claude Code CLI on this machine (your Claude subscription, no API key). Set{" "}
          <code>ANTHROPIC_API_KEY</code> on the server to use the API instead, e.g. when deployed.
        </p>
      )}

      {monitors.length === 0 ? (
        <div className="empty-state mon-empty">
          <h3>No monitors yet</h3>
          <p>Create a monitor to capture baselines and get alerted when pages change or break.</p>
          <button type="button" className="btn btn-primary" onClick={() => setFormFor("new")}>
            Create your first monitor
          </button>
        </div>
      ) : (
        <div className="mon-layout">
          <aside className="mon-list">
            {monitors.map((m) => (
              <button
                key={m.id}
                type="button"
                className={`mon-list-item ${m.id === selectedId ? "active" : ""}`}
                onClick={() => select(m.id)}
              >
                <div className="mon-list-top">
                  <strong>{m.name}</strong>
                  <RunStatusPill run={m.busy ? { status: "running" } : m.lastRun} />
                </div>
                <small>
                  {m.urls.length} page{m.urls.length === 1 ? "" : "s"} · {m.viewports.length} size
                  {m.viewports.length === 1 ? "" : "s"} · {SCHEDULE_LABELS[m.schedule]}
                </small>
                <small>Last run {timeAgo(m.lastRunAt)}</small>
              </button>
            ))}
          </aside>

          {selected && (
            <section className="mon-detail">
              <div className="panel mon-detail-head">
                <div>
                  <h2>{selected.name}</h2>
                  <p className="hint">
                    {SCHEDULE_LABELS[selected.schedule]}
                    {selected.schedule !== "manual" && selected.enabled && ` · next run ${timeAgo(selected.nextRunAt)}`}
                    {!selected.enabled && " · paused"} · threshold {selected.threshold}% · {selected.baselineCount}{" "}
                    baseline{selected.baselineCount === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="mon-head-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => runNow(selected)}
                    disabled={busy || selected.busy}
                  >
                    {selected.busy ? "Running…" : "Run now"}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => setFormFor(selected)}>
                    Edit
                  </button>
                  {selected.webhookUrl && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => act(() => monitorApi.testAlert(selected.id))}
                      disabled={busy}
                    >
                      Test alert
                    </button>
                  )}
                  <button type="button" className="btn-danger-text" onClick={() => remove(selected)}>
                    Delete
                  </button>
                </div>
                <details className="mon-hook">
                  <summary>Deploy hook — trigger a run from CI after each deploy</summary>
                  <div className="mon-hook-row">
                    <code>curl -X POST {selected.deployHookUrl}</code>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        void navigator.clipboard.writeText(`curl -X POST ${selected.deployHookUrl}`);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      }}
                    >
                      {copied ? "Copied" : "Copy"}
                    </button>
                  </div>
                </details>
              </div>

              <div className="mon-runs-layout">
                <div className="mon-runs panel">
                  <h3>Run history</h3>
                  {runs.length === 0 ? (
                    <p className="hint">No runs yet. Click “Run now” to capture the first baselines.</p>
                  ) : (
                    <ul>
                      {runs.map((r) => (
                        <li key={r.id}>
                          <button
                            type="button"
                            className={r.id === selectedRunId ? "active" : ""}
                            onClick={() => select(selected.id, r.id)}
                          >
                            <RunStatusPill run={r} />
                            <span className="mon-run-when">
                              {new Date(r.startedAt).toLocaleString()} · {r.trigger}
                            </span>
                            {r.summary && (
                              <span className="mon-run-counts">
                                {r.summary.changed} changed · {r.summary.newConsoleErrors} new errors ·{" "}
                                {r.summary.newBrokenLinks} new broken links
                              </span>
                            )}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="mon-run">
                  {!run ? (
                    <div className="empty-state">Select a run to review it.</div>
                  ) : (
                    <>
                      {run.status === "running" && (
                        <div className="panel mon-progress">
                          <div className="scan-progress-track">
                            <div
                              className="scan-progress-fill"
                              style={{
                                width: `${run.progress.total ? Math.max(5, (run.progress.done / run.progress.total) * 100) : 5}%`,
                              }}
                            />
                          </div>
                          <span>
                            {run.progress.message} ({run.progress.done}/{run.progress.total})
                          </span>
                        </div>
                      )}
                      {run.error && <div className="alert alert-error">{run.error}</div>}
                      {run.alert?.error && <div className="alert alert-warning">Alert not sent: {run.alert.error}</div>}

                      {run.status !== "running" && (
                        <div className="mon-share-row">
                          <ShareButton type="monitor-run" runId={run.id} />
                        </div>
                      )}
                      {run.summary && (
                        <div className="stats-grid mon-stats">
                          <div className="stat-card">
                            <span className="stat-label">Visual changes</span>
                            <span className="stat-value">{run.summary.changed}</span>
                          </div>
                          <div className="stat-card">
                            <span className="stat-label">New console errors</span>
                            <span className="stat-value">{run.summary.newConsoleErrors}</span>
                          </div>
                          <div className="stat-card">
                            <span className="stat-label">Broken links</span>
                            <span className="stat-value">
                              {run.summary.brokenLinks}
                              {run.summary.newBrokenLinks > 0 && (
                                <small className="mon-new"> +{run.summary.newBrokenLinks} new</small>
                              )}
                            </span>
                          </div>
                          <div className="stat-card">
                            <span className="stat-label">Pages failed</span>
                            <span className="stat-value">{run.summary.errors}</span>
                          </div>
                        </div>
                      )}

                      <AiPanel run={run} analyzing={analyzing} onAnalyze={analyze} />

                      {pendingChanges.length > 1 && (
                        <div className="mon-bulk">
                          <span>{pendingChanges.length} changes waiting for review</span>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => approve(pendingChanges.map((r) => r.key))}
                            disabled={busy}
                          >
                            Accept all as new baselines
                          </button>
                        </div>
                      )}

                      {sortedResults.map((r) => (
                        <ResultCard
                          key={r.key}
                          monitorId={selected.id}
                          result={r}
                          busy={busy}
                          onApprove={() => approve([r.key])}
                          onReject={() => reject(r.key)}
                        />
                      ))}
                    </>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      {formFor && (
        <MonitorForm
          initial={formFor === "new" ? emptyInput(targetUrl) : formFor}
          meta={meta}
          onCancel={() => setFormFor(null)}
          onSave={save}
        />
      )}
    </div>
  );
}
