import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import { useApp } from "../context/AppContext";
import {
  exploreApi,
  type ExploreJob,
  type ExploreJobSummary,
  type ExploreAction,
  type ExploreAiInfo,
  type ExploreStep,
} from "../services/exploreApi";
import { nlTestApi } from "../services/nlTestApi";
import { resolveTargetUrl } from "../services/urlUtils";
import "./Explore.css";

const GOAL_IDEAS = [
  "Test sign-up and login",
  "Try the search with good and bad queries",
  "Visit every page in the main menu",
  "Fill in the contact form, including mistakes",
];

const VERDICT = {
  good: { icon: "✓", label: "Looks good" },
  "needs-work": { icon: "!", label: "Needs work" },
  critical: { icon: "✕", label: "Critical problems" },
} as const;

const RESULT = {
  passed: { icon: "✓", label: "Passed" },
  failed: { icon: "✕", label: "Failed" },
  partial: { icon: "!", label: "Partly worked" },
} as const;

const RECHECK = {
  fixed: { icon: "✓", label: "Fixed" },
  "still-broken": { icon: "✕", label: "Still broken" },
  "not-checked": { icon: "–", label: "Not checked" },
} as const;

const LEAD = {
  confirmed: { icon: "✕", label: "Confirmed" },
  "not-reproduced": { icon: "✓", label: "False alarm" },
  explained: { icon: "i", label: "Explained" },
  "not-checked": { icon: "–", label: "Not checked" },
} as const;

function actionText(a: ExploreAction) {
  switch (a.type) {
    case "click": return `Click ${a.label || "element"}`;
    case "fill": return `Type "${a.value}" into ${a.label || "a field"}`;
    case "select": return `Choose "${a.value}" in ${a.label || "a dropdown"}`;
    case "check": return `Tick ${a.label || "a checkbox"}`;
    case "press": return `Press ${a.value || "Enter"}`;
    case "scroll": return `Scroll ${a.value || "down"}`;
    case "back": return "Go back";
    case "goto": return `Open ${a.value}`;
    case "request": return `Re-test ${a.value}`;
    case "inspect": return `Read the page code: ${a.value}`;
    case "hover": return `Hover over ${a.label || "an element"}`;
    case "finish": return "Finish exploring";
    default: return a.type;
  }
}

/** Older reports kept the "K1." / "L2." labels from the prompt. */
const unlabel = (t: string) => t.replace(/^\s*[KL]\d+(?:[.:)-]\s*|\s+)/, "");

const stepText = (s: ExploreStep) => (s.actions?.length ? s.actions : [s.action]).map(actionText).join(" → ");

const elapsed = (from: string, to?: string | null) => {
  const s = Math.max(0, Math.round(((to ? new Date(to).getTime() : Date.now()) - new Date(from).getTime()) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

/** Loads a screenshot through the authenticated endpoint. */
function useShot(jobId: string | undefined, n: number | null) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!jobId || !n) return;
    let url: string | null = null;
    let alive = true;
    exploreApi
      .shot(jobId, n)
      .then((u) => {
        url = u;
        if (alive) setSrc(u);
        else URL.revokeObjectURL(u);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (url) setTimeout(() => URL.revokeObjectURL(url!), 30_000);
    };
  }, [jobId, n]);
  return src;
}

export default function Explore() {
  const { targetUrl, activeProject } = useApp();
  const [params, setParams] = useSearchParams();
  const jobId = params.get("job");
  const [job, setJob] = useState<ExploreJob | null>(null);
  const [history, setHistory] = useState<ExploreJobSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refreshHistory = useCallback(() => {
    exploreApi.list().then(setHistory).catch(() => {});
  }, []);

  useEffect(refreshHistory, [refreshHistory, jobId]);

  // Poll the open job while it runs.
  useEffect(() => {
    if (!jobId) {
      setJob(null);
      return;
    }
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const j = await exploreApi.get(jobId);
        if (!alive) return;
        setJob(j);
        setError(null);
        if (j.status === "running") timer = setTimeout(tick, 2000);
        else refreshHistory();
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [jobId, refreshHistory]);

  const openJob = (id: string | null) => setParams(id ? { job: id } : {});

  return (
    <div className="ex">
      <PageHeader
        title="Explore with Claude"
        description="Claude uses your site in a real browser, step by step, like a careful tester: it tries the main journeys, checks the results and reports what's broken."
        actions={
          job && job.status !== "running" ? (
            <button type="button" className="btn btn-primary" onClick={() => openJob(null)}>
              New exploration
            </button>
          ) : undefined
        }
      />

      {error && <div className="alert alert-warning">{error}</div>}

      {!jobId && (
        <>
          <SetupForm
            initialUrl={resolveTargetUrl(targetUrl) || activeProject?.baseUrl || ""}
            onStarted={(j) => {
              setJob(j);
              openJob(j.id);
            }}
          />
          {history.length > 0 && (
            <section className="ex-card">
              <h2 className="ex-h2">Recent explorations</h2>
              <ul className="ex-history">
                {history.map((h) => (
                  <li key={h.id}>
                    <button type="button" onClick={() => openJob(h.id)}>
                      <span className="ex-history-main">
                        <strong>{h.goal || "General exploration"}</strong>
                        <small>
                          {h.url} · {h.stepCount} steps{h.verdict ? ` · ${h.findingCount ?? 0} problem${h.findingCount === 1 ? "" : "s"}` : ""} · {new Date(h.startedAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}
                        </small>
                      </span>
                      <span className={`ex-pill ex-st-${h.verdict ?? h.status}`}>
                        {h.verdict ? VERDICT[h.verdict].label : h.status === "running" ? "Running" : h.status === "error" ? "Error" : h.status === "stopped" ? "Stopped" : "Done"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {jobId && !job && !error && <div className="ex-card ex-loading">Loading exploration…</div>}
      {job && <JobView job={job} onStop={async () => setJob(await exploreApi.stop(job.id))} />}
    </div>
  );
}

function SetupForm({ initialUrl, onStarted }: { initialUrl: string; onStarted: (j: ExploreJob) => void }) {
  const [url, setUrl] = useState(initialUrl);
  const [goal, setGoal] = useState("");
  const [maxSteps, setMaxSteps] = useState(15);
  const [viewport, setViewport] = useState("desktop");
  const [allowSubmit, setAllowSubmit] = useState(true);
  const [touchedSubmit, setTouchedSubmit] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ai, setAi] = useState<ExploreAiInfo | null>(null);

  // Default: allow form submits on local/staging hosts only.
  useEffect(() => {
    if (!url) return;
    const t = setTimeout(() => {
      exploreApi
        .defaults(url)
        .then((d) => {
          setAi(d.ai);
          if (!touchedSubmit) setAllowSubmit(d.allowSubmit);
        })
        .catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [url, touchedSubmit]);

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setStarting(true);
    setError(null);
    try {
      const j = await exploreApi.start({
        url: resolveTargetUrl(url) || url,
        goal,
        maxSteps,
        viewport,
        allowSubmit,
        ...(showLogin ? { email, password } : {}),
      });
      onStarted(j);
    } catch (err) {
      const data = (err as { data?: { job?: ExploreJob } }).data;
      if (data?.job) onStarted(data.job);
      else setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(false);
    }
  };

  return (
    <form className="ex-card ex-setup" onSubmit={start}>
      <div className="ex-setup-intro">
        <span className="ex-badge" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
            <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
          </svg>
        </span>
        <div>
          <h2 className="ex-h2">Start an exploration</h2>
          <p>
            Claude reads each page as text and only looks at a screenshot when the page changes, so 15 steps take about 1–2 minutes. If you explored
            this site before, it first rechecks the bugs found last time. You can watch it live and stop at any time.
          </p>
        </div>
      </div>

      <label className="ex-field">
        Website to explore
        <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://your-site.com" required />
      </label>

      <label className="ex-field">
        <span>
          What should Claude focus on? <span className="ex-optional">(optional)</span>
        </span>
        <textarea
          rows={2}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="Leave empty to explore the main journeys"
        />
      </label>
      <div className="ex-ideas">
        {GOAL_IDEAS.map((g) => (
          <button type="button" key={g} onClick={() => setGoal(g)} className={goal === g ? "active" : ""}>
            {g}
          </button>
        ))}
      </div>

      <div className="ex-row">
        <label className="ex-field">
          Steps
          <select value={maxSteps} onChange={(e) => setMaxSteps(Number(e.target.value))}>
            <option value={10}>10 steps (quick)</option>
            <option value={15}>15 steps</option>
            <option value={25}>25 steps</option>
            <option value={40}>40 steps (thorough)</option>
          </select>
        </label>
        <label className="ex-field">
          Screen
          <select value={viewport} onChange={(e) => setViewport(e.target.value)}>
            <option value="desktop">Desktop</option>
            <option value="mobile">Phone</option>
          </select>
        </label>
      </div>

      <label className="ex-check">
        <input
          type="checkbox"
          checked={allowSubmit}
          onChange={(e) => {
            setTouchedSubmit(true);
            setAllowSubmit(e.target.checked);
          }}
        />
        <span>
          <strong>Let Claude submit forms</strong>
          <small>Sign-up, contact and search forms are sent with made-up test data. On by default only for local and staging sites.</small>
        </span>
      </label>

      <div className="ex-login">
        <button type="button" className="ex-link" onClick={() => setShowLogin((v) => !v)} aria-expanded={showLogin}>
          {showLogin ? "▾" : "▸"} Test login (optional)
        </button>
        {showLogin && (
          <div className="ex-row">
            <label className="ex-field">
              Email or username
              <input value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
            </label>
            <label className="ex-field">
              Password
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
            </label>
            <p className="ex-note">
              Use a test account. Claude only sees the placeholders {"{{email}}"} and {"{{password}}"}; AppLens types the real values itself.
            </p>
          </div>
        )}
      </div>

      <ul className="ex-safety">
        <li>Stays on this site and goes back if a link leaves it</li>
        <li>Never pays, buys, deletes, sends messages or logs out</li>
        <li>Stops after the step limit or when you press Stop</li>
      </ul>

      {ai && ai.provider !== "api" && <p className={`ex-ai-note${ai.provider === "off" ? " off" : ""}`}>{ai.note}</p>}

      {error && <div className="alert alert-warning">{error}</div>}

      <button type="submit" className="btn btn-primary ex-start" disabled={starting || !url}>
        {starting ? "Starting…" : "Start exploring"}
      </button>
    </form>
  );
}

function JobView({ job, onStop }: { job: ExploreJob; onStop: () => void }) {
  const running = job.status === "running";
  const [selected, setSelected] = useState<number | null>(null);
  const shownShot = selected ?? job.lastShot;
  const shot = useShot(job.id, shownShot);
  const timelineRef = useRef<HTMLOListElement>(null);
  const liveRef = useRef<HTMLDivElement>(null);
  const selectedStep = selected ? job.steps.find((s) => s.n === selected) : null;

  // Follow the newest step while running, unless the user picked one.
  useEffect(() => {
    if (running && selected == null) {
      // Scroll the step list itself, never the page (the report sits above it).
      const box = timelineRef.current?.closest(".ex-steps");
      if (box) box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
    }
  }, [job.steps.length, running, selected]);

  const progress = running ? Math.min(100, (job.steps.length / job.maxSteps) * 100) : 100;
  const liveFindings = job.findings.length;

  return (
    <>
      {job.report && (
        <ReportView
          job={job}
          onShowStep={(n) => {
            setSelected(n);
            liveRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
        />
      )}
      {!running && !job.report && job.error && <div className="alert alert-error">{job.error}</div>}

      <div className="ex-live" ref={liveRef}>
        <section className="ex-card ex-screen">
          <div className="ex-screen-bar">
            <span className={`ex-dot ${running ? "on" : ""}`} aria-hidden="true" />
            <span className="ex-screen-url">{selectedStep?.url ?? job.currentUrl}</span>
            {selected != null && (
              <button type="button" className="ex-link" onClick={() => setSelected(null)}>
                {running ? "Back to live" : "Show last"}
              </button>
            )}
          </div>
          <div className="ex-screen-img">
            {shot ? <img src={shot} alt={`Screenshot of step ${shownShot}`} /> : <div className="ex-screen-empty">Waiting for the first screenshot…</div>}
            {selected != null && <span className="ex-screen-tag">Step {selected}</span>}
          </div>
          <div className="ex-status">
            <div className="ex-status-top">
              <strong>{job.status === "running" ? job.message : job.status === "done" ? "Finished" : job.status === "stopped" ? "Stopped" : "Stopped with an error"}</strong>
              <span>
                {job.steps.length}/{job.maxSteps} steps · {elapsed(job.startedAt, job.finishedAt)} · {liveFindings} problem{liveFindings === 1 ? "" : "s"} spotted
              </span>
            </div>
            <div className="ex-progress" aria-hidden="true">
              <span style={{ width: `${progress}%` }} className={running ? "run" : ""} />
            </div>
            {(job.knownBugs?.length || job.leads?.length) ? (
              <div className="ex-chips">
                {job.knownBugs?.length ? (
                  <span>
                    {running ? "Rechecking" : "Rechecked"} {job.knownBugs.length} bug{job.knownBugs.length === 1 ? "" : "s"} from the last run
                  </span>
                ) : null}
                {job.leads?.length ? (
                  <span>
                    {running ? "Checking" : "Checked"} {job.leads.length} scan lead{job.leads.length === 1 ? "" : "s"}
                  </span>
                ) : null}
              </div>
            ) : null}
            {running && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onStop}>
                Stop
              </button>
            )}
          </div>
        </section>

        <section className="ex-card ex-steps">
          <h2 className="ex-h2">Steps</h2>
          {job.steps.length === 0 ? (
            <p className="ex-muted">Claude is opening the site…</p>
          ) : (
            <ol className="ex-timeline" ref={timelineRef}>
              {job.steps.map((s) => (
                <li key={s.n} className={`ex-step ex-step-${s.status}${selected === s.n ? " active" : ""}`}>
                  <button type="button" onClick={() => setSelected(s.n)}>
                    <span className="ex-step-n">{s.n}</span>
                    <span className="ex-step-body">
                      <span className="ex-step-tags">
                        {s.journey && <span className="ex-journey">{s.journey}</span>}
                        {s.sawScreenshot === false && <span className="ex-mode" title="Claude read this page as text, without a screenshot">text only</span>}
                      </span>
                      <strong>{stepText(s)}</strong>
                      <small className="ex-obs">{s.observation}</small>
                      {s.outcome && <small className="ex-outcome">{s.outcome}</small>}
                      {s.findings.map((f, i) => (
                        <span key={i} className={`ex-finding-chip ex-sev-${f.severity}`}>
                          ⚠ {f.title}
                        </span>
                      ))}
                      {(s.consoleErrors.length > 0 || s.failedRequests.length > 0) && (
                        <small className="ex-errs">
                          {s.consoleErrors.length > 0 && `${s.consoleErrors.length} console message${s.consoleErrors.length > 1 ? "s" : ""}`}
                          {s.consoleErrors.length > 0 && s.failedRequests.length > 0 && " · "}
                          {s.failedRequests.length > 0 && `${s.failedRequests.length} failed request${s.failedRequests.length > 1 ? "s" : ""}`}
                        </small>
                      )}
                    </span>
                  </button>
                </li>
              ))}
              {running && (
                <li className="ex-step ex-step-thinking">
                  <span className="ex-step-n">…</span>
                  <span className="ex-step-body">
                    <small>{job.message}</small>
                  </span>
                </li>
              )}
            </ol>
          )}
        </section>
      </div>
    </>
  );
}

function ReportView({ job, onShowStep }: { job: ExploreJob; onShowStep: (n: number) => void }) {
  const r = job.report!;
  const [added, setAdded] = useState<Record<number, string>>({});
  const verdict = VERDICT[r.verdict] ?? VERDICT["needs-work"];
  const counts = useMemo(() => {
    const c = { critical: 0, high: 0, medium: 0, low: 0 } as Record<string, number>;
    r.findings.forEach((f) => (c[f.severity] = (c[f.severity] ?? 0) + 1));
    return c;
  }, [r.findings]);

  const addTest = async (i: number, t: { name: string; instructions: string }) => {
    setAdded((s) => ({ ...s, [i]: "saving" }));
    try {
      const vars = Object.fromEntries([...t.instructions.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => [m[1], ""]));
      await nlTestApi.create({
        name: t.name,
        startUrl: job.url,
        instructions: t.instructions,
        variables: vars,
        viewport: job.viewport === "mobile" ? "mobile" : "desktop",
        aiHealing: true,
        schedule: "manual",
        webhookUrl: "",
      });
      setAdded((s) => ({ ...s, [i]: "done" }));
    } catch (e) {
      setAdded((s) => ({ ...s, [i]: e instanceof Error ? e.message : "Could not add the test" }));
    }
  };

  return (
    <section className="ex-card ex-report">
      <div className={`ex-verdict ex-v-${r.verdict}`}>
        <span className="ex-verdict-tag">
          <span aria-hidden="true">{verdict.icon}</span> {verdict.label}
        </span>
        <h2>{r.headline}</h2>
        <p>{r.summary}</p>
        <div className="ex-counts">
          <span><b>{job.steps.length}</b> steps</span>
          <span><b>{r.journeys.length}</b> journeys</span>
          <span><b className="bad">{counts.critical + counts.high}</b> serious problems</span>
          <span><b>{counts.medium + counts.low}</b> minor problems</span>
          {job.pagesVisited?.length ? <span><b>{job.pagesVisited.length}</b> page{job.pagesVisited.length === 1 ? "" : "s"} visited</span> : null}
        </div>
      </div>

      {r.rechecks && r.rechecks.length > 0 && (
        <>
          <h3 className="ex-sub">
            Bugs from the last run
            {job.recheckFrom?.finishedAt && <small> · found {new Date(job.recheckFrom.finishedAt).toLocaleDateString()}</small>}
          </h3>
          <ul className="ex-checks">
            {r.rechecks.map((c, i) => {
              const m = RECHECK[c.result] ?? RECHECK["not-checked"];
              return (
                <li key={i}>
                  <span className={`ex-pill ex-rc-${c.result}`}>
                    <span aria-hidden="true">{m.icon}</span> {m.label}
                  </span>
                  <span>
                    <strong>{unlabel(c.bug)}</strong>
                    <small>{c.note}</small>
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {r.leads && r.leads.length > 0 && (
        <>
          <h3 className="ex-sub">What the quick scan flagged, checked by Claude</h3>
          <ul className="ex-checks">
            {r.leads.map((c, i) => {
              const m = LEAD[c.result] ?? LEAD["not-checked"];
              return (
                <li key={i}>
                  <span className={`ex-pill ex-ld-${c.result}`}>
                    <span aria-hidden="true">{m.icon}</span> {m.label}
                  </span>
                  <span>
                    <strong>{unlabel(c.lead)}</strong>
                    <small>{c.note}</small>
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {r.findings.length > 0 && (
        <>
          <h3 className="ex-sub">Problems found</h3>
          <ol className="ex-findings">
            {r.findings.map((f, i) => (
              <li key={i} className="ex-finding">
                <div className="ex-finding-top">
                  <span className={`ex-sev ex-sev-${f.severity}`}>{f.severity}</span>
                  <strong>{f.title}</strong>
                  <span className="ex-cat">{f.category}</span>
                </div>
                <p>{f.detail}</p>
                {f.reproduce && (
                  <details>
                    <summary>How to reproduce</summary>
                    <pre>{f.reproduce}</pre>
                  </details>
                )}
                {f.fix && <p className="ex-fix"><b>Likely fix:</b> {f.fix}</p>}
                {f.steps?.length > 0 && <Evidence job={job} steps={f.steps} onShowStep={onShowStep} />}
              </li>
            ))}
          </ol>
        </>
      )}

      {r.journeys.length > 0 && (
        <>
          <h3 className="ex-sub">Journeys Claude walked through</h3>
          <div className="ex-journeys">
            {r.journeys.map((j, i) => {
              const res = RESULT[j.result] ?? RESULT.partial;
              const state = added[i];
              return (
                <div key={i} className="ex-journey-card">
                  <div className="ex-journey-top">
                    <strong>{j.name}</strong>
                    <span className={`ex-pill ex-r-${j.result}`}>
                      <span aria-hidden="true">{res.icon}</span> {res.label}
                    </span>
                  </div>
                  <p>{j.note}</p>
                  <pre>{j.instructions}</pre>
                  {state === "done" ? (
                    <Link to="/plain-tests" className="ex-added">✓ Saved · Open Plain-English Tests →</Link>
                  ) : (
                    <button type="button" className="btn btn-secondary btn-sm" disabled={state === "saving"} onClick={() => void addTest(i, j)}>
                      {state === "saving" ? "Saving…" : "Save as Plain-English test"}
                    </button>
                  )}
                  {state && state !== "saving" && state !== "done" && <small className="ex-err">{state}</small>}
                </div>
              );
            })}
          </div>
        </>
      )}
      <p className="ex-meta">
        Explored {job.url} · {job.viewport === "mobile" ? "phone" : "desktop"} · {elapsed(job.startedAt, job.finishedAt)}
        {job.screenshotsSent != null && ` · looked at ${job.screenshotsSent} screenshot${job.screenshotsSent === 1 ? "" : "s"} in ${job.steps.length} steps`} · {job.provider === "cli" ? "your Claude subscription" : "Claude API"} ({job.model})
      </p>
    </section>
  );
}

/** Proof for a finding: the first step's screenshot plus console and network errors from its steps. */
function Evidence({ job, steps, onShowStep }: { job: ExploreJob; steps: number[]; onShowStep: (n: number) => void }) {
  const first = steps[0] ?? null;
  const src = useShot(job.id, first);
  const logs = [
    ...new Set(
      steps.flatMap((n) => {
        const s = job.steps.find((x) => x.n === n);
        return s ? [...s.failedRequests, ...s.consoleErrors] : [];
      }),
    ),
  ].slice(0, 3);
  return (
    <div className="ex-evidence">
      {src && first != null && (
        <button type="button" className="ex-evidence-shot" onClick={() => onShowStep(first)} aria-label={`Show step ${first}`}>
          <img src={src} alt={`Screenshot of step ${first}`} />
          <span>Step {first}</span>
        </button>
      )}
      <div className="ex-evidence-side">
        {logs.length > 0 && (
          <ul className="ex-evidence-logs">
            {logs.map((l, i) => (
              <li key={i}>
                <code className={/^warning:/i.test(l) ? "warn" : ""}>{l}</code>
              </li>
            ))}
          </ul>
        )}
        <div className="ex-step-links">
          {steps.map((n) => (
            <button type="button" key={n} onClick={() => onShowStep(n)}>
              See step {n}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
