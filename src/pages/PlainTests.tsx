import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import DiscoverJourneys from "../components/DiscoverJourneys";
import PageHeader from "../components/PageHeader";
import ShareButton from "../components/ShareButton";
import { useApp } from "../context/AppContext";
import {
  SECRET_SET,
  nlImageUrl,
  nlTestApi,
  type NlRun,
  type NlRunSummary,
  type NlStep,
  type NlTest,
  type NlMeta,
  type NlTestInput,
  type StepAction,
} from "../services/nlTestApi";
import "./PlainTests.css";

const ACTIONS: StepAction[] = [
  "goto", "click", "fill", "select", "check", "uncheck", "press", "hover", "scroll", "wait",
  "waitForText", "assertText", "assertNotText", "assertVisible", "assertUrl", "assertTitle",
];

const ACTION_LABELS: Record<StepAction, string> = {
  goto: "Go to", click: "Click", fill: "Type", select: "Select", check: "Tick", uncheck: "Untick",
  press: "Press key", hover: "Hover", scroll: "Scroll", wait: "Wait (ms)", waitForText: "Wait for text",
  assertText: "Page shows", assertNotText: "Page doesn't show", assertVisible: "Is visible",
  assertUrl: "URL contains", assertTitle: "Title contains",
};

const NEEDS_TARGET = new Set<StepAction>(["click", "fill", "select", "check", "uncheck", "hover", "assertVisible"]);
const NEEDS_VALUE = new Set<StepAction>([
  "goto", "fill", "select", "press", "wait", "waitForText", "assertText", "assertNotText", "assertUrl", "assertTitle",
]);

const EXAMPLE = `Click Sign in
Type {{email}} into Email
Type {{password}} into Password
Click the Log in button
Verify the page shows Dashboard
Check that the URL contains /dashboard`;

const isSecretName = (name: string) => /pass|secret|token|key|pin|otp/i.test(name);

function blankInput(url: string): NlTestInput {
  return {
    name: "",
    startUrl: /^https?:/i.test(url) ? url : "",
    instructions: "",
    variables: {},
    viewport: "desktop",
    aiHealing: true,
    schedule: "manual",
    webhookUrl: "",
  };
}

const SCHEDULE_LABELS: Record<NlTestInput["schedule"], string> = {
  manual: "Manual only",
  "15m": "Every 15 minutes",
  hourly: "Every hour",
  "6h": "Every 6 hours",
  daily: "Every day",
};

function toInput(t: NlTest): NlTestInput {
  return {
    name: t.name,
    startUrl: t.startUrl,
    instructions: t.instructions,
    variables: { ...t.variables },
    viewport: t.viewport,
    aiHealing: t.aiHealing,
    schedule: t.schedule ?? "manual",
    webhookUrl: t.webhookUrl ?? "",
  };
}

function RunPill({ status }: { status: NlRunSummary["status"] | null }) {
  if (!status) return <span className="nl-pill nl-pill-idle">Not run</span>;
  const label = { running: "Running", passed: "Passed", failed: "Failed", error: "Error" }[status];
  return <span className={`nl-pill nl-pill-${status}`}>{label}</span>;
}

function plannerLabel(p: NlTest["planner"]) {
  if (p === "ai") return "Planned by Claude";
  if (p === "rules") return "Planned by phrase parser";
  if (p === "manual") return "Edited by hand";
  return null;
}

function VariablesEditor({
  variables,
  onChange,
}: {
  variables: Record<string, string>;
  onChange: (v: Record<string, string>) => void;
}) {
  const rows = Object.entries(variables);
  const setRow = (oldKey: string, key: string, value: string) => {
    const next: Record<string, string> = {};
    for (const [k, v] of rows) {
      if (k === oldKey) next[key] = value;
      else next[k] = v;
    }
    onChange(next);
  };
  const remove = (key: string) => {
    const next = { ...variables };
    delete next[key];
    onChange(next);
  };
  const add = () => {
    let i = rows.length + 1;
    while (variables[`var${i}`] !== undefined) i++;
    onChange({ ...variables, [`var${i}`]: "" });
  };

  return (
    <div className="nl-vars">
      <div className="nl-vars-head">
        <span className="field-label">Variables</span>
        <span className="hint">Use as {"{{name}}"} in steps. Names with “password”, “token” or “key” stay hidden.</span>
      </div>
      {rows.map(([k, v], i) => (
        <div className="nl-var-row" key={i}>
          <input value={k} onChange={(e) => setRow(k, e.target.value.replace(/[^\w-]/g, ""), v)} placeholder="name" />
          <input
            type={isSecretName(k) ? "password" : "text"}
            value={v === SECRET_SET ? "" : v}
            placeholder={v === SECRET_SET ? "•••••• (saved — type to replace)" : "value"}
            onChange={(e) => setRow(k, k, e.target.value)}
            autoComplete="off"
          />
          <button type="button" className="btn-danger-text" onClick={() => remove(k)}>
            Remove
          </button>
        </div>
      ))}
      <button type="button" className="btn btn-secondary btn-sm" onClick={add}>
        + Add variable
      </button>
    </div>
  );
}

function StepsEditor({
  steps,
  onCancel,
  onSave,
}: {
  steps: NlStep[];
  onCancel: () => void;
  onSave: (steps: NlStep[]) => Promise<void>;
}) {
  const [draft, setDraft] = useState<NlStep[]>(steps.map((s) => ({ ...s })));
  const [saving, setSaving] = useState(false);
  const update = (i: number, patch: Partial<NlStep>) =>
    setDraft((d) => d.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (i: number, dir: -1 | 1) =>
    setDraft((d) => {
      const j = i + dir;
      if (j < 0 || j >= d.length) return d;
      const next = [...d];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  return (
    <div className="nl-steps-editor">
      {draft.map((s, i) => (
        <div className="nl-step-edit" key={i}>
          <span className="nl-step-num">{i + 1}</span>
          <select value={s.action} onChange={(e) => update(i, { action: e.target.value as StepAction })}>
            {ACTIONS.map((a) => (
              <option key={a} value={a}>
                {ACTION_LABELS[a]}
              </option>
            ))}
          </select>
          <input
            value={s.target}
            onChange={(e) => update(i, { target: e.target.value })}
            placeholder={NEEDS_TARGET.has(s.action) ? "Element (visible text or label)" : "—"}
            disabled={!NEEDS_TARGET.has(s.action) && s.action !== "scroll"}
          />
          <input
            value={s.value}
            onChange={(e) => update(i, { value: e.target.value })}
            placeholder={NEEDS_VALUE.has(s.action) ? "Value" : "—"}
            disabled={!NEEDS_VALUE.has(s.action)}
          />
          <div className="nl-step-edit-actions">
            <button type="button" onClick={() => move(i, -1)} title="Move up">↑</button>
            <button type="button" onClick={() => move(i, 1)} title="Move down">↓</button>
            <button type="button" onClick={() => setDraft((d) => d.filter((_, j) => j !== i))} title="Delete">
              ✕
            </button>
          </div>
        </div>
      ))}
      <div className="nl-steps-editor-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => setDraft((d) => [...d, { action: "click", target: "", value: "", description: "" }])}
        >
          + Add step
        </button>
        <span className="nl-spacer" />
        <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={saving}
          onClick={async () => {
            setSaving(true);
            try {
              await onSave(draft);
            } finally {
              setSaving(false);
            }
          }}
        >
          {saving ? "Saving…" : "Save steps"}
        </button>
      </div>
    </div>
  );
}

function StepResultRow({ testId, step }: { testId: string; step: NlRun["steps"][number] }) {
  const shot = nlImageUrl(testId, step.screenshot);
  const icon = { pending: "○", running: "◌", pass: "✓", fail: "✕", skipped: "–" }[step.status];
  return (
    <li className={`nl-result nl-result-${step.status}`}>
      <span className="nl-result-icon">{icon}</span>
      <div className="nl-result-body">
        <div className="nl-result-title">
          <strong>
            {step.index + 1}. {ACTION_LABELS[step.action]}
          </strong>{" "}
          {step.target && <span className="nl-chip">{step.target}</span>}{" "}
          {step.value && <code>{step.value}</code>}
        </div>
        {step.description && <div className="nl-result-desc">{step.description}</div>}
        <div className="nl-result-meta">
          {step.via === "ai" && <span className="nl-badge nl-badge-ai">AI found it</span>}
          {step.via === "cache" && <span className="nl-badge">Remembered</span>}
          {step.matched?.text && (
            <span>
              → &lt;{step.matched.tag}&gt; “{step.matched.text}”
            </span>
          )}
          {step.status !== "pending" && step.status !== "skipped" && step.durationMs > 0 && (
            <span>{(step.durationMs / 1000).toFixed(1)}s</span>
          )}
        </div>
        {step.healReason && <div className="nl-result-heal">Claude: {step.healReason}</div>}
        {step.error && <div className="nl-result-error">{step.error}</div>}
      </div>
      {shot && (
        <a href={shot} target="_blank" rel="noreferrer" className="nl-result-shot">
          <img src={shot} alt={`After step ${step.index + 1}`} loading="lazy" />
        </a>
      )}
    </li>
  );
}

export default function PlainTests() {
  const { targetUrl } = useApp();
  const [params, setParams] = useSearchParams();
  const [meta, setMeta] = useState<NlMeta | null>(null);
  const aiProvider = meta?.aiProvider ?? null;
  const [copied, setCopied] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [tests, setTests] = useState<NlTest[]>([]);
  const [form, setForm] = useState<NlTestInput>(blankInput(targetUrl));
  const [isNew, setIsNew] = useState(false);
  const [runs, setRuns] = useState<NlRunSummary[]>([]);
  const [run, setRun] = useState<NlRun | null>(null);
  const [editingSteps, setEditingSteps] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "plan" | "run">("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const selectedId = params.get("test");
  const runId = params.get("run");
  const selected = tests.find((t) => t.id === selectedId) ?? null;

  const select = useCallback(
    (testId: string | null, nextRunId?: string | null) => {
      const next = new URLSearchParams();
      if (testId) next.set("test", testId);
      if (nextRunId) next.set("run", nextRunId);
      setParams(next, { replace: true });
    },
    [setParams],
  );

  const refresh = useCallback(async () => {
    try {
      const list = await nlTestApi.list();
      setTests(list);
      return list;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load tests.");
      return [];
    }
  }, []);

  useEffect(() => {
    void refresh().then((list) => {
      if (!list.length) setIsNew(true);
    });
    nlTestApi.meta().then(setMeta).catch(() => {});
  }, [refresh]);

  useEffect(() => {
    if (!selectedId && !isNew && tests.length) select(tests[0].id);
  }, [selectedId, isNew, tests, select]);

  // Load the form when the selected test changes.
  useEffect(() => {
    if (selected) {
      setForm(toInput(selected));
      setIsNew(false);
      setEditingSteps(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  useEffect(() => {
    if (!selectedId) {
      setRuns([]);
      return;
    }
    nlTestApi
      .runs(selectedId)
      .then((list) => {
        setRuns(list);
        if (!runId && list[0]) select(selectedId, list[0].id);
      })
      .catch(() => setRuns([]));
  }, [selectedId, runId, select]);

  useEffect(() => {
    if (!runId) {
      setRun(null);
      return;
    }
    nlTestApi.getRun(runId).then(setRun).catch(() => setRun(null));
  }, [runId]);

  // Poll while running.
  useEffect(() => {
    if (run?.status !== "running") return;
    const timer = setInterval(async () => {
      const fresh = await nlTestApi.getRun(run.id).catch(() => null);
      if (!fresh) return;
      setRun(fresh);
      if (fresh.status !== "running" && selectedId) {
        void refresh();
        nlTestApi.runs(selectedId).then(setRuns).catch(() => {});
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [run?.status, run?.id, selectedId, refresh]);

  const dirty = useMemo(() => {
    if (isNew) return true;
    if (!selected) return false;
    return JSON.stringify(toInput(selected)) !== JSON.stringify(form);
  }, [isNew, selected, form]);

  const guard = async (kind: typeof busy, fn: () => Promise<void>) => {
    setError("");
    setNotice("");
    setBusy(kind);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy("");
    }
  };

  /** Saves the form if needed and returns the test id. */
  const persist = async (): Promise<string> => {
    if (isNew) {
      const created = await nlTestApi.create(form);
      setIsNew(false);
      await refresh();
      select(created.id);
      return created.id;
    }
    if (!selected) throw new Error("Select a test first.");
    if (dirty) {
      await nlTestApi.update(selected.id, form);
      await refresh();
    }
    return selected.id;
  };

  const save = () => guard("save", async () => {
    await persist();
    setNotice("Saved.");
  });

  const plan = () => guard("plan", async () => {
    const id = await persist();
    const out = await nlTestApi.plan(id, aiProvider !== "off");
    await refresh();
    if (out.warning) setNotice(out.warning);
    else if (out.notes) setNotice(out.notes);
  });

  const runTest = () => guard("run", async () => {
    const id = await persist();
    const started = await nlTestApi.run(id);
    await refresh();
    select(id, started.id);
  });

  const removeTest = () => {
    if (!selected || !window.confirm(`Delete "${selected.name}" and its run history?`)) return;
    void guard("save", async () => {
      await nlTestApi.remove(selected.id);
      select(null);
      const list = await refresh();
      if (!list.length) {
        setIsNew(true);
        setForm(blankInput(targetUrl));
      }
    });
  };

  const startNew = () => {
    select(null);
    setIsNew(true);
    setForm(blankInput(targetUrl));
    setRun(null);
    setRuns([]);
  };

  const plannerText = selected ? plannerLabel(selected.planner) : null;

  return (
    <div className="plain-tests-page">
      <PageHeader
        title="Plain-English Tests"
        description="Describe a user journey in everyday words. AppLens turns it into browser steps, runs them, and finds buttons even after they're renamed."
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDiscovering(true)}>
              Discover journeys
            </button>
            <button type="button" className="btn btn-primary" onClick={startNew}>
              + New test
            </button>
          </>
        }
      />

      {aiProvider === "cli" && (
        <p className="hint">
          Claude features use the Claude Code CLI on this machine (your subscription). Without it, a built-in phrase parser
          handles common steps.
        </p>
      )}
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-info">{notice}</div>}

      {discovering && (
        <DiscoverJourneys
          defaultUrl={selected?.startUrl || targetUrl}
          onClose={() => setDiscovering(false)}
          onCreated={async (firstId) => {
            setDiscovering(false);
            setIsNew(false);
            await refresh();
            if (firstId) select(firstId);
            setNotice("Tests created. Fill in any variables, then click Run test.");
          }}
        />
      )}

      <div className="nl-layout">
        <aside className="nl-list">
          {isNew && (
            <div className="nl-list-item active">
              <strong>{form.name || "New test"}</strong>
              <small>Not saved yet</small>
            </div>
          )}
          {tests.map((t) => (
            <button
              type="button"
              key={t.id}
              className={`nl-list-item ${t.id === selectedId && !isNew ? "active" : ""}`}
              onClick={() => {
                setIsNew(false);
                select(t.id);
              }}
            >
              <div className="nl-list-top">
                <strong>{t.name}</strong>
                <RunPill status={t.busy ? "running" : t.lastRun?.status ?? null} />
              </div>
              <small>{t.startUrl}</small>
              {t.lastRun && (
                <small>
                  {t.lastRun.passedCount}/{t.lastRun.stepCount} steps passed
                </small>
              )}
            </button>
          ))}
        </aside>

        <section className="nl-main">
          <div className="panel nl-editor">
            <div className="form-grid">
              <label>
                Test name
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Log in and reach dashboard"
                />
              </label>
              <label>
                Start URL
                <input
                  value={form.startUrl}
                  onChange={(e) => setForm({ ...form, startUrl: e.target.value })}
                  placeholder="https://example.com/login"
                />
              </label>
              <label className="full-width">
                What should the test do? (one step per line works best)
                <textarea
                  rows={8}
                  value={form.instructions}
                  onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                  placeholder={EXAMPLE}
                  spellCheck
                />
              </label>
            </div>
            {!form.instructions && (
              <button type="button" className="btn-link nl-example" onClick={() => setForm({ ...form, instructions: EXAMPLE, variables: { email: "", password: "", ...form.variables } })}>
                Use an example login test
              </button>
            )}

            <VariablesEditor variables={form.variables} onChange={(variables) => setForm({ ...form, variables })} />

            <div className="nl-options">
              <label className="nl-check">
                Screen
                <select value={form.viewport} onChange={(e) => setForm({ ...form, viewport: e.target.value })}>
                  {(meta?.viewports ?? [{ id: "desktop", label: "Desktop 1280" }]).map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="nl-check">
                Schedule
                <select
                  value={form.schedule}
                  onChange={(e) => setForm({ ...form, schedule: e.target.value as NlTestInput["schedule"] })}
                >
                  {(Object.keys(SCHEDULE_LABELS) as NlTestInput["schedule"][]).map((s) => (
                    <option key={s} value={s}>
                      {SCHEDULE_LABELS[s]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="nl-check">
                <input
                  type="checkbox"
                  checked={form.aiHealing}
                  onChange={(e) => setForm({ ...form, aiHealing: e.target.checked })}
                />
                Let Claude find elements that were renamed or moved
              </label>
            </div>

            <label className="nl-webhook">
              Alert webhook (Slack, Discord or any URL — alerts on failure and recovery)
              <input
                value={form.webhookUrl}
                onChange={(e) => setForm({ ...form, webhookUrl: e.target.value })}
                placeholder="https://hooks.slack.com/services/…"
              />
            </label>
            {selected && !isNew && selected.schedule !== "manual" && selected.nextRunAt && (
              <p className="hint">Next scheduled run: {new Date(selected.nextRunAt).toLocaleString()}</p>
            )}
            {selected && !isNew && selected.deployHookUrl && (
              <details className="nl-hook">
                <summary>Deploy hook — run this test from CI after each deploy</summary>
                <div className="nl-hook-row">
                  <code>{`curl -X POST ${selected.deployHookUrl}`}</code>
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
                <p className="hint">
                  To test a preview deployment, send JSON <code>{'{"baseUrl":"https://preview.example.com"}'}</code>.
                </p>
              </details>
            )}

            <div className="nl-actions">
              <button type="button" className="btn btn-primary" onClick={runTest} disabled={!!busy || selected?.busy}>
                {busy === "run" || selected?.busy ? "Running…" : "Run test"}
              </button>
              <button type="button" className="btn btn-secondary" onClick={plan} disabled={!!busy}>
                {busy === "plan" ? "Generating steps…" : selected?.steps.length ? "Regenerate steps" : "Preview steps"}
              </button>
              <button type="button" className="btn btn-secondary" onClick={save} disabled={!!busy || !dirty}>
                {busy === "save" ? "Saving…" : dirty ? "Save" : "Saved"}
              </button>
              {selected && !isNew && selected.webhookUrl && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!!busy}
                  onClick={() => guard("save", async () => {
                    await nlTestApi.testAlert(selected.id);
                    setNotice("Test alert sent.");
                  })}
                >
                  Test alert
                </button>
              )}
              {selected && !isNew && (
                <button type="button" className="btn-danger-text" onClick={removeTest}>
                  Delete
                </button>
              )}
            </div>
          </div>

          {selected && !isNew && (
            <div className="panel nl-steps">
              <div className="nl-section-head">
                <h3>Steps</h3>
                {plannerText && <span className="nl-badge">{plannerText}</span>}
                <span className="nl-spacer" />
                {selected.steps.length > 0 && !editingSteps && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditingSteps(true)}>
                    Edit steps
                  </button>
                )}
              </div>
              {selected.stepsStale && (
                <div className="alert alert-warning">
                  Instructions changed since these steps were made. They'll be regenerated on the next run.
                </div>
              )}
              {selected.planNotes && <p className="hint">{selected.planNotes}</p>}
              {selected.steps.length === 0 ? (
                <p className="hint">No steps yet — click “Preview steps” or just “Run test”.</p>
              ) : editingSteps ? (
                <StepsEditor
                  steps={selected.steps}
                  onCancel={() => setEditingSteps(false)}
                  onSave={async (steps) => {
                    await nlTestApi.saveSteps(selected.id, steps);
                    await refresh();
                    setEditingSteps(false);
                  }}
                />
              ) : (
                <ol className="nl-step-list">
                  {selected.steps.map((s, i) => (
                    <li key={i}>
                      <span className="nl-action">{ACTION_LABELS[s.action]}</span>
                      {s.target && <span className="nl-chip">{s.target}</span>}
                      {s.value && <code>{s.value}</code>}
                      {s.remembered && <span className="nl-badge" title="Element remembered from a passing run">Remembered</span>}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}

          {selected && !isNew && (
            <div className="panel nl-run">
              <div className="nl-section-head">
                <h3>Results</h3>
                {run && <RunPill status={run.status} />}
                <span className="nl-spacer" />
                {run && run.status !== "running" && <ShareButton type="test-run" runId={run.id} />}
                {runs.length > 0 && (
                  <select value={runId ?? ""} onChange={(e) => select(selected.id, e.target.value)}>
                    {runs.map((r) => (
                      <option key={r.id} value={r.id}>
                        {new Date(r.startedAt).toLocaleString()} — {r.status} ({r.passedCount}/{r.stepCount})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {!run ? (
                <p className="hint">Run the test to see each step with a screenshot.</p>
              ) : (
                <>
                  {run.status === "running" && <div className="nl-running">{run.message}</div>}
                  {run.error && <div className="alert alert-error">{run.error}</div>}
                  {run.planWarning && <div className="alert alert-warning">{run.planWarning}</div>}

                  {run.analysis && !run.analysis.error && (
                    <div className={`nl-analysis nl-analysis-${run.analysis.verdict}`}>
                      <div className="nl-analysis-head">
                        <span className="nl-badge nl-badge-ai">Claude's diagnosis</span>
                        <strong>
                          {{
                            app_bug: "Looks like a bug in the site",
                            test_issue: "The test wording needs a tweak",
                            flaky: "Looks like a timing issue",
                            unknown: "Unclear cause",
                          }[run.analysis.verdict ?? "unknown"]}
                        </strong>
                      </div>
                      {run.analysis.explanation && <p>{run.analysis.explanation}</p>}
                      {run.analysis.suggestedFix && (
                        <p>
                          <b>Fix:</b> {run.analysis.suggestedFix}
                        </p>
                      )}
                      {run.analysis.rewrittenStep && (
                        <p>
                          <b>Try this step instead:</b> <code>{run.analysis.rewrittenStep}</code>
                        </p>
                      )}
                    </div>
                  )}
                  {run.analysis?.error && (
                    <p className="hint">AI diagnosis unavailable: {run.analysis.error}</p>
                  )}

                  <ul className="nl-results">
                    {run.steps.map((s) => (
                      <StepResultRow key={s.index} testId={selected.id} step={s} />
                    ))}
                  </ul>

                  {run.consoleErrors.length > 0 && (
                    <details className="nl-console">
                      <summary>{run.consoleErrors.length} console error(s) during the run</summary>
                      <ul>
                        {run.consoleErrors.map((e, i) => (
                          <li key={i}>
                            <code>{e}</code>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
