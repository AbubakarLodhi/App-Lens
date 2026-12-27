import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { nlTestApi } from "../services/nlTestApi";
import { requestScanReview, type ScanReview } from "../services/scanReviewApi";
import type { PageAnalysis } from "../types";
import "./ScanAiReview.css";

const VERDICT = {
  good: { icon: "✓", label: "Looks good" },
  "needs-work": { icon: "!", label: "Needs work" },
  critical: { icon: "✕", label: "Critical problems" },
} as const;

const AREA_LINK: Record<string, string> = {
  links: "/links",
  console: "/console",
  accessibility: "/inspector",
  seo: "/inspector",
  ui: "/inspector",
  forms: "/test-cases",
  api: "/api-tests",
  performance: "/inspector",
};

const AREA_LABEL: Record<string, string> = {
  links: "Links",
  console: "Console",
  accessibility: "Accessibility",
  seo: "SEO",
  ui: "UI",
  forms: "Forms",
  api: "API",
  performance: "Performance",
};

const storageKey = (userId: string) => `applens-scan-review:${userId}`;

function readCached(userId: string, a: PageAnalysis): ScanReview | null {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return null;
    const saved = JSON.parse(raw) as { key: string; review: ScanReview };
    return saved.key === `${a.url}|${a.analyzedAt}` ? saved.review : null;
  } catch {
    return null;
  }
}

export default function ScanAiReview({ analysis }: { analysis: PageAnalysis }) {
  const { user } = useAuth();
  const userId = user?.id ?? "anon";
  const scanKey = `${analysis.url}|${analysis.analyzedAt}`;
  const [review, setReview] = useState<ScanReview | null>(() => readCached(userId, analysis));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiOff, setAiOff] = useState(false);
  const [added, setAdded] = useState<Record<number, "saving" | "done" | string>>({});
  const startedFor = useRef<string | null>(null);

  const run = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await requestScanReview(analysis);
      setReview(r);
      setAdded({});
      localStorage.setItem(storageKey(userId), JSON.stringify({ key: scanKey, review: r }));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/turned off/i.test(msg)) setAiOff(true);
      else setError(msg);
    } finally {
      setLoading(false);
    }
  }, [analysis, scanKey, userId]);

  // A new scan: show its saved review, or ask Claude once on its own.
  useEffect(() => {
    const cached = readCached(userId, analysis);
    setReview(cached);
    setError(null);
    if (cached || startedFor.current === scanKey) return;
    startedFor.current = scanKey;
    void run();
  }, [scanKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const addTest = async (i: number, t: { name: string; instructions: string }) => {
    setAdded((s) => ({ ...s, [i]: "saving" }));
    try {
      const vars = Object.fromEntries(
        [...t.instructions.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => [m[1], ""]),
      );
      await nlTestApi.create({
        name: t.name,
        startUrl: analysis.url,
        instructions: t.instructions,
        variables: vars,
        viewport: "desktop",
        aiHealing: true,
        schedule: "manual",
        webhookUrl: "",
      });
      setAdded((s) => ({ ...s, [i]: "done" }));
    } catch (e) {
      setAdded((s) => ({ ...s, [i]: e instanceof Error ? e.message : "Could not add the test" }));
    }
  };

  if (aiOff) return null;

  return (
    <section className="air" aria-live="polite">
      <header className="air-head">
        <span className="air-badge" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
            <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
          </svg>
        </span>
        <div className="air-title">
          <h2>Claude's review</h2>
          <p>
            {loading
              ? "Claude is reading the scan results…"
              : review
                ? `Reviewed ${new Date(review.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · ${review.provider === "cli" ? "your Claude subscription" : "Claude API"}`
                : "What matters most and what to fix first."}
          </p>
        </div>
        {!loading && (review || error) && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void run()}>
            {error && !review ? "Try again" : "Review again"}
          </button>
        )}
      </header>

      {loading && (
        <div className="air-loading" aria-hidden="true">
          <span />
          <span />
          <span />
          <small>This usually takes 20–60 seconds.</small>
        </div>
      )}

      {!loading && error && <div className="alert alert-warning air-error">{error}</div>}

      {!loading && review && (
        <>
          <div className={`air-verdict air-${review.verdict}`}>
            <span className="air-verdict-tag">
              <span aria-hidden="true">{VERDICT[review.verdict]?.icon}</span> {VERDICT[review.verdict]?.label}
            </span>
            <strong>{review.headline}</strong>
            <p>{review.summary}</p>
          </div>

          {review.topFixes.length > 0 && (
            <>
              <h3 className="air-sub">Fix these first</h3>
              <ol className="air-fixes">
                {review.topFixes.map((f, i) => (
                  <li key={i} className="air-fix">
                    <span className="air-num">{i + 1}</span>
                    <div className="air-fix-body">
                      <div className="air-fix-top">
                        <strong>{f.title}</strong>
                        <span className={`air-sev air-sev-${f.severity}`}>{f.severity}</span>
                        {AREA_LINK[f.area] && (
                          <Link to={AREA_LINK[f.area]} className="air-area">
                            {AREA_LABEL[f.area] ?? f.area} →
                          </Link>
                        )}
                      </div>
                      <p><b>Why:</b> {f.why}</p>
                      <p><b>Fix:</b> {f.how}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </>
          )}

          {review.suggestedTests.length > 0 && (
            <>
              <h3 className="air-sub">Tests worth adding</h3>
              <div className="air-tests">
                {review.suggestedTests.map((t, i) => {
                  const state = added[i];
                  return (
                    <div key={i} className="air-test">
                      <strong>{t.name}</strong>
                      <pre>{t.instructions}</pre>
                      {state === "done" ? (
                        <Link to="/plain-tests" className="air-added">✓ Added · Open Plain-English Tests →</Link>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={state === "saving"}
                          onClick={() => void addTest(i, t)}
                        >
                          {state === "saving" ? "Adding…" : "Add as Plain-English test"}
                        </button>
                      )}
                      {state && state !== "saving" && state !== "done" && <small className="air-test-err">{state}</small>}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
