import { useCallback, useEffect, useState } from "react";
import PageHeader from "../components/PageHeader";
import { monitorApi, type Monitor } from "../services/monitorApi";
import { nlTestApi, type NlTest } from "../services/nlTestApi";
import { apiOriginForCi, integrationsApi, type CiToken, type StatusPage } from "../services/integrationsApi";
import "./Integrations.css";

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      onClick={() => {
        void navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? "Copied" : label}
    </button>
  );
}

function GitHubSection() {
  const [tokens, setTokens] = useState<CiToken[]>([]);
  const [workflow, setWorkflow] = useState("");
  const [name, setName] = useState("GitHub Actions");
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    integrationsApi.tokens().then(setTokens).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    load();
    integrationsApi.workflow().then(setWorkflow).catch(() => {});
  }, [load]);

  const apiUrl = apiOriginForCi();

  return (
    <section className="panel int-section">
      <h2>GitHub pull request checks</h2>
      <p className="hint">
        Runs your monitors and plain-English tests on every pull request — or against the preview URL after Vercel/Netlify
        deploys — and posts one comment on the PR with the results and public report links.
      </p>
      {error && <div className="alert alert-error">{error}</div>}

      <ol className="int-steps">
        <li>
          <strong>Create a CI token</strong>
          <div className="int-row">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Token name" />
            <button
              type="button"
              className="btn btn-primary"
              onClick={async () => {
                try {
                  const out = await integrationsApi.createToken(name);
                  setSecret(out.secret);
                  load();
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Could not create token.");
                }
              }}
            >
              Create token
            </button>
          </div>
          {secret && (
            <div className="alert alert-warning int-secret">
              <span>Copy this token now — it won't be shown again:</span>
              <code>{secret}</code>
              <CopyButton text={secret} />
            </div>
          )}
          {tokens.length > 0 && (
            <table className="int-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Token</th>
                  <th>Last used</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {tokens.map((t) => (
                  <tr key={t.id}>
                    <td>{t.name}</td>
                    <td>
                      <code>{t.preview}</code>
                    </td>
                    <td>{t.lastUsedAt ? new Date(t.lastUsedAt).toLocaleString() : "Never"}</td>
                    <td>
                      <button
                        type="button"
                        className="btn-danger-text"
                        onClick={async () => {
                          await integrationsApi.deleteToken(t.id).catch(() => {});
                          load();
                        }}
                      >
                        Revoke
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </li>
        <li>
          <strong>Add two repository secrets</strong> in GitHub → Settings → Secrets and variables → Actions:
          <div className="int-secrets">
            <code>APPLENS_URL</code> = <code>{apiUrl}</code> <CopyButton text={apiUrl} />
            <br />
            <code>APPLENS_TOKEN</code> = the token from step 1
          </div>
          {apiUrl.includes("localhost") && (
            <p className="hint">
              GitHub can't reach localhost — use your deployed API URL (e.g. the Railway one). Set <code>VITE_API_URL</code> to show it here.
            </p>
          )}
        </li>
        <li>
          <strong>Add the workflow</strong> as <code>.github/workflows/applens.yml</code>:
          <div className="int-code">
            <div className="int-code-actions">
              <CopyButton text={workflow} label="Copy workflow" />
            </div>
            <pre>{workflow || "Loading…"}</pre>
          </div>
        </li>
      </ol>
    </section>
  );
}

function StatusPageForm({
  initial,
  monitors,
  tests,
  onCancel,
  onSave,
}: {
  initial: Partial<StatusPage>;
  monitors: Monitor[];
  tests: NlTest[];
  onCancel: () => void;
  onSave: (p: Partial<StatusPage>) => Promise<void>;
}) {
  const [form, setForm] = useState<Partial<StatusPage>>({ monitorIds: [], testIds: [], ...initial });
  const [error, setError] = useState("");
  const toggle = (key: "monitorIds" | "testIds", id: string) =>
    setForm((f) => {
      const list = new Set(f[key] ?? []);
      if (list.has(id)) list.delete(id);
      else list.add(id);
      return { ...f, [key]: [...list] };
    });

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <h2>{initial.id ? "Edit status page" : "New status page"}</h2>
        <div className="int-form">
          {error && <div className="alert alert-error">{error}</div>}
          <label>
            Title
            <input value={form.title ?? ""} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Acme status" />
          </label>
          <label>
            Address
            <div className="int-slug">
              <span>{window.location.origin}/status/</span>
              <input value={form.slug ?? ""} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="acme" />
            </div>
          </label>
          <label>
            Description (optional)
            <input
              value={form.description ?? ""}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Live status of our website and key user journeys"
            />
          </label>
          <div>
            <span className="field-label">Monitors (page availability)</span>
            {monitors.length === 0 && <p className="hint">No monitors yet.</p>}
            {monitors.map((m) => (
              <label key={m.id} className="int-check">
                <input type="checkbox" checked={form.monitorIds?.includes(m.id) ?? false} onChange={() => toggle("monitorIds", m.id)} />
                {m.name}
              </label>
            ))}
          </div>
          <div>
            <span className="field-label">Plain-English tests (user journeys)</span>
            {tests.length === 0 && <p className="hint">No tests yet.</p>}
            {tests.map((t) => (
              <label key={t.id} className="int-check">
                <input type="checkbox" checked={form.testIds?.includes(t.id) ?? false} onChange={() => toggle("testIds", t.id)} />
                {t.name}
              </label>
            ))}
          </div>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={async () => {
              try {
                await onSave(form);
              } catch (e) {
                setError(e instanceof Error ? e.message : "Could not save.");
              }
            }}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

function StatusSection() {
  const [pages, setPages] = useState<StatusPage[]>([]);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [tests, setTests] = useState<NlTest[]>([]);
  const [editing, setEditing] = useState<Partial<StatusPage> | null>(null);

  const load = useCallback(() => {
    integrationsApi.statusPages().then(setPages).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    monitorApi.list().then(setMonitors).catch(() => {});
    nlTestApi.list().then(setTests).catch(() => {});
  }, [load]);

  return (
    <section className="panel int-section">
      <div className="int-head">
        <div>
          <h2>Public status pages</h2>
          <p className="hint">
            A public page showing whether your site and key journeys are up, with 30/90-day uptime — built from your monitors
            and tests. Visual changes don't count as downtime; pages failing to load do.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setEditing({})}>
          + New status page
        </button>
      </div>
      {pages.length === 0 ? (
        <p className="hint">No status pages yet.</p>
      ) : (
        <ul className="int-pages">
          {pages.map((p) => {
            const url = `${window.location.origin}/status/${p.slug}`;
            return (
              <li key={p.id}>
                <div>
                  <strong>{p.title}</strong>
                  <a href={url} target="_blank" rel="noreferrer">
                    {url}
                  </a>
                  <small>
                    {p.monitorIds.length} monitor{p.monitorIds.length === 1 ? "" : "s"} · {p.testIds.length} test
                    {p.testIds.length === 1 ? "" : "s"}
                  </small>
                </div>
                <div className="int-row">
                  <CopyButton text={url} label="Copy link" />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(p)}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn-danger-text"
                    onClick={async () => {
                      if (!window.confirm(`Delete status page "${p.title}"?`)) return;
                      await integrationsApi.deleteStatusPage(p.id).catch(() => {});
                      load();
                    }}
                  >
                    Delete
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editing && (
        <StatusPageForm
          initial={editing}
          monitors={monitors}
          tests={tests}
          onCancel={() => setEditing(null)}
          onSave={async (form) => {
            if (editing.id) await integrationsApi.updateStatusPage(editing.id, form);
            else await integrationsApi.createStatusPage(form);
            setEditing(null);
            load();
          }}
        />
      )}
    </section>
  );
}

export default function Integrations() {
  return (
    <div className="integrations-page">
      <PageHeader
        title="Integrations"
        description="Connect AppLens to GitHub pull requests and publish a public status page."
      />
      <GitHubSection />
      <StatusSection />
    </div>
  );
}
