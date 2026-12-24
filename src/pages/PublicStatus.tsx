import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { integrationsApi, type PublicStatus as PublicStatusData, type StatusState } from "../services/integrationsApi";
import "./PublicStatus.css";

const STATE: Record<StatusState, { icon: string; label: string; banner: string }> = {
  up: { icon: "✓", label: "Operational", banner: "All systems operational" },
  degraded: { icon: "!", label: "Degraded", banner: "Some systems are degraded" },
  down: { icon: "✕", label: "Down", banner: "Major outage" },
};

function DayBars({ daily }: { daily: PublicStatusData["components"][number]["daily"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const d = hover != null ? daily[hover] : null;
  return (
    <div className="ps-bars-wrap" onMouseLeave={() => setHover(null)}>
      <div className="ps-bars" role="img" aria-label="Daily status for the last 90 days">
        {daily.map((day, i) => (
          <span
            key={day.date}
            className={`ps-bar ps-bar-${day.state ?? "none"}`}
            onMouseEnter={() => setHover(i)}
          />
        ))}
      </div>
      {d && (
        <div className="ps-tip" style={{ left: `${((hover! + 0.5) / daily.length) * 100}%` }}>
          <strong>{new Date(`${d.date}T00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</strong>
          <span>
            {d.state ? `${STATE[d.state].label} · ${d.checks} check${d.checks === 1 ? "" : "s"}${d.down ? `, ${d.down} failed` : ""}` : "No data"}
          </span>
        </div>
      )}
      <div className="ps-bars-axis">
        <span>90 days ago</span>
        <span>Today</span>
      </div>
    </div>
  );
}

export default function PublicStatus() {
  const { slug = "" } = useParams();
  const [data, setData] = useState<PublicStatusData | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    const load = () =>
      integrationsApi
        .publicStatus(slug)
        .then((d) => {
          if (!alive) return;
          setData(d);
          document.title = `${d.title} — Status`;
        })
        .catch((e) => alive && setError(e instanceof Error ? e.message : "Status page not found."));
    void load();
    const timer = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [slug]);

  if (error) {
    return (
      <div className="ps-page">
        <h1>Status page not found</h1>
        <p className="ps-muted">{error}</p>
      </div>
    );
  }
  if (!data) return <div className="ps-page ps-muted">Loading status…</div>;

  const overall = data.overall;
  return (
    <div className="ps-page">
      <header className="ps-head">
        <h1>{data.title}</h1>
        {data.description && <p className="ps-muted">{data.description}</p>}
      </header>

      <div className={`ps-banner ps-banner-${overall ?? "none"}`}>
        <span className="ps-icon" aria-hidden="true">
          {overall ? STATE[overall].icon : "?"}
        </span>
        <strong>{overall ? STATE[overall].banner : "No checks have run yet"}</strong>
      </div>

      <ul className="ps-components">
        {data.components.map((c) => (
          <li key={`${c.kind}-${c.name}`}>
            <div className="ps-comp-head">
              <strong>{c.name}</strong>
              <span className="ps-uptime">
                {c.uptime90 != null ? `${c.uptime90}% uptime (90 days)` : "No data yet"}
              </span>
              <span className={`ps-state ps-state-${c.state ?? "none"}`}>
                <span className="ps-icon" aria-hidden="true">
                  {c.state ? STATE[c.state].icon : "?"}
                </span>
                {c.state ? STATE[c.state].label : "Unknown"}
              </span>
            </div>
            <DayBars daily={c.daily} />
          </li>
        ))}
      </ul>

      <footer className="ps-muted ps-foot">
        Updated {new Date(data.generatedAt).toLocaleString()} · Powered by AppLens
      </footer>
    </div>
  );
}
