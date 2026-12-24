import { useEffect, useState } from "react";
import { shareApi, shareLink, type Share, type ShareType } from "../services/shareApi";
import "./ShareButton.css";

/** "Share" button + dialog: create a public read-only link, copy it, or revoke it. */
export default function ShareButton({ type, runId, disabled }: { type: ShareType; runId: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [shares, setShares] = useState<Share[]>([]);
  const [expires, setExpires] = useState("30");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    shareApi.list(type, runId).then(setShares).catch(() => setShares([]));
  }, [open, type, runId]);

  const create = async () => {
    setBusy(true);
    setError("");
    try {
      const s = await shareApi.create(type, runId, expires === "never" ? null : Number(expires));
      setShares((prev) => [...prev, s]);
      await navigator.clipboard.writeText(shareLink(s.token)).catch(() => {});
      setCopied(s.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create link.");
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (token: string) => {
    await shareApi.revoke(token).catch(() => {});
    setShares((prev) => prev.filter((s) => s.token !== token));
  };

  return (
    <>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)} disabled={disabled}>
        Share
      </button>
      {open && (
        <div className="modal-overlay" onClick={() => setOpen(false)}>
          <div className="modal share-modal" onClick={(e) => e.stopPropagation()}>
            <h2>Share this report</h2>
            <div className="share-body">
              <p className="hint">
                Anyone with the link can view this run's results and screenshots — no AppLens account needed. Secret
                variables are never included.
              </p>
              {error && <div className="alert alert-error">{error}</div>}
              <div className="share-create">
                <label>
                  Link expires
                  <select value={expires} onChange={(e) => setExpires(e.target.value)}>
                    <option value="1">in 1 day</option>
                    <option value="7">in 7 days</option>
                    <option value="30">in 30 days</option>
                    <option value="never">never</option>
                  </select>
                </label>
                <button type="button" className="btn btn-primary" onClick={create} disabled={busy}>
                  {busy ? "Creating…" : "Create link"}
                </button>
              </div>
              {shares.length > 0 && (
                <ul className="share-list">
                  {shares.map((s) => (
                    <li key={s.token}>
                      <code>{shareLink(s.token)}</code>
                      <span className="share-meta">
                        {s.views} view{s.views === 1 ? "" : "s"} ·{" "}
                        {s.expiresAt ? `expires ${new Date(s.expiresAt).toLocaleDateString()}` : "no expiry"}
                      </span>
                      <div className="share-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            void navigator.clipboard.writeText(shareLink(s.token));
                            setCopied(s.token);
                          }}
                        >
                          {copied === s.token ? "Copied" : "Copy"}
                        </button>
                        <a className="btn btn-secondary btn-sm" href={shareLink(s.token)} target="_blank" rel="noreferrer">
                          Open
                        </a>
                        <button type="button" className="btn-danger-text" onClick={() => revoke(s.token)}>
                          Revoke
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
