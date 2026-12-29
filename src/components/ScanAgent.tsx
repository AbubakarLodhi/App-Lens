import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useApp } from "../context/AppContext";
import { exploreApi, type ExploreJob } from "../services/exploreApi";
import { scanPayload } from "../services/scanReviewApi";
import type { PageAnalysis } from "../types";
import "../pages/Explore.css";
import "./ScanAgent.css";

const SETTING = "applens-scan-agent";
const STEPS = 15;

const VERDICT = {
  good: { icon: "✓", label: "Looks good" },
  "needs-work": { icon: "!", label: "Needs work" },
  critical: { icon: "✕", label: "Critical problems" },
} as const;

const LEAD = {
  confirmed: { icon: "✓", label: "Confirmed" },
  "not-reproduced": { icon: "–", label: "Not reproduced" },
  explained: { icon: "i", label: "Explained" },
  "not-checked": { icon: "…", label: "Not checked" },
} as const;

const RECHECK = {
  fixed: { icon: "✓", label: "Fixed" },
  "still-broken": { icon: "✕", label: "Still broken" },
  "not-checked": { icon: "…", label: "Not checked" },
} as const;

/** Older reports kept the "K1." / "L2." labels from the prompt. */
const unlabel = (t: string) => t.replace(/^\s*[KL]\d+(?:[.:)-]\s*|\s+)/, "");

export const scanAgentEnabled = () => localStorage.getItem(SETTING) !== "off";

/** Latest screenshot of a job, loaded with the auth header. */
function useShot(jobId: string | undefined, n: number | null | undefined) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!jobId || !n) return;
    let alive = true;
    let url: string | null = null;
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

/**
 * Runs right after Scan Now: the agent opens the scanned site, checks the scan's failures first
 * (re-testing failing APIs, following broken buttons and links), then tests the main journeys.
 */
export default function ScanAgent({ analysis }: { analysis: PageAnalysis }) {
  const scanKey = `${analysis.url}|${analysis.analyzedAt}`;
  const { testCases } = useApp();
  const testsRef = useRef(testCases);
  testsRef.current = testCases;
  const [enabled, setEnabled] = useState(scanAgentEnabled);
  const [job, setJob] = useState<ExploreJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const handled = useRef<string | null>(null);
  const shot = useShot(job?.id, job?.lastShot);

  const start = useCallback(async () => {
    setStarting(true);
    setError(null);
    try {
      const j = await exploreApi.start({
        url: analysis.url,
        goal: "Check the quick scan's failures first, then test the main user journeys.",
        maxSteps: STEPS,
        viewport: "desktop",
        // No allowSubmit: the server allows form submits only on local and staging sites.
        scan: {
          ...scanPayload(analysis),
          scanKey,
          // Test cases the scan generated and ran that failed: strong leads to re-check.
          failedTests: testsRef.current
            .filter((t) => t.status === "fail" && t.scanUrl === analysis.url)
            .slice(0, 8)
            .map((t) => ({ title: t.title, steps: t.steps, expected: t.expectedResult, notes: t.notes })),
        },
        source: "scan",
      });
      setJob(j);
    } catch (e) {
      const data = (e as { data?: { job?: ExploreJob } }).data;
      if (data?.job) setJob(data.job);
      else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  }, [analysis, scanKey]);

  // New scan: reuse the agent run made for it, or start one if the setting is on.
  useEffect(() => {
    if (handled.current === scanKey) return;
    handled.current = scanKey;
    setJob(null);
    setError(null);
    let alive = true;
    (async () => {
      try {
        const jobs = await exploreApi.list();
        const mine = jobs.find((j) => j.scanKey === scanKey);
        if (mine) {
          const full = await exploreApi.get(mine.id);
          if (alive) setJob(full);
          return;
        }
      } catch {
        /* list failed: fall through and try to start */
      }
      if (alive && scanAgentEnabled()) void start();
    })();
    return () => {
      alive = false;
      // React may unmount and re-run this effect (StrictMode); let the next run take over.
      handled.current = null;
    };
  }, [scanKey, start]);

  // Poll while it runs.
  useEffect(() => {
    if (!job || job.status !== "running") return;
    const t = setTimeout(async () => {
      try {
        setJob(await exploreApi.get(job.id));
      } catch {
        /* keep the last state; try again next tick */
      }
    }, 2500);
    return () => clearTimeout(t);
  }, [job]);

  const toggle = () => {
    const next = !enabled;
    setEnabled(next);
    localStorage.setItem(SETTING, next ? "on" : "off");
  };

  const running = job?.status === "running";
  const otherScan = job && job.scanKey && job.scanKey !== scanKey;
  const progress = job ? (running ? Math.min(100, (job.steps.length / job.maxSteps) * 100) : 100) : 0;
  const r = job?.report;

  return (
    <section className="sa">
      <header className="sa-head">
        <span className="sa-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
            <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
          </svg>
        </span>
        <div className="sa-title">
          <h2>Agent deep check</h2>
          <p>Claude uses the site in a real browser, rechecks bugs from its last run, checks what the scan flagged, re-tests failing APIs and walks the main journeys.</p>
        </div>
        <label className="sa-switch" title="Start the agent automatically after every Scan Now">
          <input type="checkbox" checked={enabled} onChange={toggle} />
          <span className="sa-switch-track" aria-hidden="true" />
          <span className="sa-switch-text">Auto after scan</span>
        </label>
      </header>

      {error && (
        <div className="alert alert-warning sa-alert">
          {error}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void start()} disabled={starting}>
            Try again
          </button>
        </div>
      )}

      {!job && !error && (
        <div className="sa-idle">
          {starting ? (
            <p>Starting the agent…</p>
          ) : (
            <>
              <p>{enabled ? "Waiting for the scan…" : "The agent is off for new scans. Run it on this scan when you want a deeper look (about 1–2 minutes)."}</p>
              {!enabled && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void start()}>
                  Run the agent on this scan
                </button>
              )}
            </>
          )}
        </div>
      )}

      {job && running && (
        <div className="sa-live">
          <div className="sa-shot">
            {shot ? <img src={shot} alt="What the agent sees now" /> : <span>Opening the site…</span>}
            <span className="sa-rec"><i aria-hidden="true" /> Live</span>
          </div>
          <div className="sa-live-body">
            {otherScan && <p className="sa-note">An earlier agent run is still going; this one shows its progress.</p>}
            <strong className="sa-msg">{job.message}</strong>
            <div className="ex-progress" aria-hidden="true">
              <span style={{ width: `${progress}%` }} className="run" />
            </div>
            <small className="sa-sub">
              {job.steps.length}/{job.maxSteps} steps · {job.leads?.length ?? 0} scan leads
              {job.knownBugs?.length ? ` · ${job.knownBugs.length} old bug${job.knownBugs.length === 1 ? "" : "s"} to recheck` : ""} · {job.findings.length} problem
              {job.findings.length === 1 ? "" : "s"} spotted
            </small>
            {job.steps.length > 0 && (
              <ul className="sa-recent">
                {job.steps.slice(-3).map((s) => (
                  <li key={s.n}>
                    <b>{s.n}.</b> {s.observation}
                  </li>
                ))}
              </ul>
            )}
            <div className="sa-actions">
              <Link to={`/explore?job=${job.id}`} className="btn btn-secondary btn-sm">
                Watch live
              </Link>
              <button type="button" className="btn-danger-text" onClick={async () => setJob(await exploreApi.stop(job.id))}>
                Stop
              </button>
            </div>
          </div>
        </div>
      )}

      {job && !running && !r && (
        <div className="alert alert-warning sa-alert">
          {job.error || "The agent stopped before writing a report."}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void start()} disabled={starting}>
            Run again
          </button>
        </div>
      )}

      {job && r && (
        <div className="sa-done">
          <div className={`ex-verdict ex-v-${r.verdict}`}>
            <span className="ex-verdict-tag">
              <span aria-hidden="true">{VERDICT[r.verdict]?.icon}</span> {VERDICT[r.verdict]?.label}
            </span>
            <h2>{r.headline}</h2>
            <p>{r.summary}</p>
          </div>

          {r.rechecks && r.rechecks.length > 0 && (
            <>
              <h3 className="ex-sub">Bugs from the last run</h3>
              <ul className="sa-leads">
                {r.rechecks.map((c, i) => (
                  <li key={i}>
                    <span className={`ex-pill ex-rc-${c.result}`}>
                      <span aria-hidden="true">{RECHECK[c.result]?.icon}</span> {RECHECK[c.result]?.label ?? c.result}
                    </span>
                    <span>
                      <strong>{unlabel(c.bug)}</strong>
                      <small>{c.note}</small>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {r.leads && r.leads.length > 0 && (
            <>
              <h3 className="ex-sub">What the scan flagged, checked by the agent</h3>
              <ul className="sa-leads">
                {r.leads.map((l, i) => (
                  <li key={i}>
                    <span className={`ex-pill sa-l-${l.result}`}>
                      <span aria-hidden="true">{LEAD[l.result]?.icon}</span> {LEAD[l.result]?.label ?? l.result}
                    </span>
                    <span>
                      <strong>{unlabel(l.lead)}</strong>
                      <small>{l.note}</small>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {r.findings.length > 0 && (
            <>
              <h3 className="ex-sub">Found by using the site</h3>
              <ul className="sa-findings">
                {r.findings.slice(0, 5).map((f, i) => (
                  <li key={i}>
                    <span className={`ex-sev ex-sev-${f.severity}`}>{f.severity}</span>
                    <span>
                      <strong>{f.title}</strong>
                      <small>{f.detail}</small>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          <div className="sa-actions sa-footer">
            <Link to={`/explore?job=${job.id}`} className="btn btn-primary btn-sm">
              Open full report
            </Link>
            <small className="sa-sub">
              {job.steps.length} steps · {r.journeys.length} journeys you can save as tests
              {r.findings.length > 5 ? ` · ${r.findings.length - 5} more problems in the report` : ""}
            </small>
            <button type="button" className="ex-link" onClick={() => void start()} disabled={starting}>
              Run again
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
