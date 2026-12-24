import { useState } from "react";
import { nlTestApi, type DiscoveredJourney } from "../services/nlTestApi";

interface Props {
  defaultUrl: string;
  onClose: () => void;
  onCreated: (firstTestId: string | null) => void;
}

/** Modal: scan a site and turn its main journeys into plain-English tests. */
export default function DiscoverJourneys({ defaultUrl, onClose, onCreated }: Props) {
  const [url, setUrl] = useState(/^https?:/i.test(defaultUrl) ? defaultUrl : "");
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ journeys: DiscoveredJourney[]; source: string; warning?: string } | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());

  const discover = async () => {
    setError("");
    setLoading(true);
    setResult(null);
    try {
      const out = await nlTestApi.discover(url.trim());
      setResult(out);
      setPicked(new Set(out.journeys.map((_, i) => i)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Discovery failed.");
    } finally {
      setLoading(false);
    }
  };

  const create = async () => {
    if (!result) return;
    setCreating(true);
    setError("");
    try {
      let first: string | null = null;
      for (const [i, j] of result.journeys.entries()) {
        if (!picked.has(i)) continue;
        const test = await nlTestApi.create({
          name: j.name,
          startUrl: j.startUrl,
          instructions: j.instructions,
          variables: Object.fromEntries(j.variables.map((v) => [v, ""])),
          viewport: "desktop",
          aiHealing: true,
          schedule: "manual",
          webhookUrl: "",
        });
        first ??= test.id;
      }
      onCreated(first);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create tests.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal modal-wide nl-discover" onClick={(e) => e.stopPropagation()}>
        <h2>Discover journeys</h2>
        <div className="nl-discover-body">
          <p className="hint">
            AppLens opens the site, follows sign-in and sign-up links, and suggests tests for the main journeys. Forms that send
            messages, orders or new accounts are filled in but never submitted.
          </p>
          <div className="nl-discover-row">
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" />
            <button type="button" className="btn btn-primary" onClick={discover} disabled={loading || !url.trim()}>
              {loading ? "Exploring the site…" : "Discover"}
            </button>
          </div>
          {error && <div className="alert alert-error">{error}</div>}
          {result?.warning && <div className="alert alert-warning">{result.warning}</div>}
          {result && result.journeys.length === 0 && (
            <p className="hint">No forms or menus found to build tests from. Try the site's home or login page.</p>
          )}
          {result && result.journeys.length > 0 && (
            <ul className="nl-discover-list">
              {result.journeys.map((j, i) => (
                <li key={i}>
                  <label>
                    <input
                      type="checkbox"
                      checked={picked.has(i)}
                      onChange={() =>
                        setPicked((p) => {
                          const next = new Set(p);
                          if (next.has(i)) next.delete(i);
                          else next.add(i);
                          return next;
                        })
                      }
                    />
                    <div>
                      <strong>{j.name}</strong>
                      <small>{j.why}</small>
                      <pre>{j.instructions}</pre>
                      {j.variables.length > 0 && (
                        <small>Needs variables: {j.variables.map((v) => `{{${v}}}`).join(", ")}</small>
                      )}
                    </div>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={create}
            disabled={!result || picked.size === 0 || creating}
          >
            {creating ? "Creating…" : `Create ${picked.size || ""} test${picked.size === 1 ? "" : "s"}`}
          </button>
        </div>
      </div>
    </div>
  );
}
