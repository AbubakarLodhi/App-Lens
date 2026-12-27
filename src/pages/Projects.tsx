import { useState } from "react";
import PageHeader from "../components/PageHeader";
import { useApp } from "../context/AppContext";
import {
  getProjectSiteAuth,
  resolvePostLoginTargetUrl,
  testSiteLoginRemote,
} from "../services/siteAuth";
import {
  formatCustomScanUrls,
  parseCustomScanUrlsText,
} from "../services/projectScan";
import type { Project, ProjectScanScope, ProjectSiteAuth } from "../types";
import { DEFAULT_PROJECT_SCAN_SCOPE, EMPTY_PROJECT_SITE_AUTH } from "../types";

const EMPTY = { name: "", description: "", baseUrl: "" };

export default function Projects() {
  const {
    projects,
    setProjects,
    activeProjectId,
    setActiveProjectId,
    setTargetUrl,
    testCases,
  } = useApp();
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [siteAuth, setSiteAuth] = useState<ProjectSiteAuth>({ ...EMPTY_PROJECT_SITE_AUTH });
  const [loginTest, setLoginTest] = useState<{
    status: "idle" | "running" | "success" | "error";
    message: string;
    steps: string[];
  }>({ status: "idle", message: "", steps: [] });
  const [showSitePassword, setShowSitePassword] = useState(false);
  const [scanScope, setScanScope] = useState<ProjectScanScope>(DEFAULT_PROJECT_SCAN_SCOPE);
  const [liveScan, setLiveScan] = useState(false);
  const [customUrlsText, setCustomUrlsText] = useState("");
  const [scanOnlyCustomUrls, setScanOnlyCustomUrls] = useState(false);

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY);
    setSiteAuth({ ...EMPTY_PROJECT_SITE_AUTH });
    setScanScope(DEFAULT_PROJECT_SCAN_SCOPE);
    setLiveScan(false);
    setCustomUrlsText("");
    setScanOnlyCustomUrls(false);
    setLoginTest({ status: "idle", message: "", steps: [] });
    setShowSitePassword(false);
    setShowForm(true);
  };

  const openEdit = (project: Project) => {
    setEditingId(project.id);
    setForm({
      name: project.name,
      description: project.description,
      baseUrl: project.baseUrl,
    });
    setScanScope(project.scanScope ?? DEFAULT_PROJECT_SCAN_SCOPE);
    setLiveScan(!!project.liveScan);
    setCustomUrlsText(formatCustomScanUrls(project.customScanUrls));
    setScanOnlyCustomUrls(!!project.scanOnlyCustomUrls);
    setSiteAuth(getProjectSiteAuth(project));
    setLoginTest({ status: "idle", message: "", steps: [] });
    setShowSitePassword(false);
    setShowForm(true);
  };

  const verifyLogin = async () => {
    const existingProject = editingId ? projects.find((p) => p.id === editingId) : null;
    const authToTest: ProjectSiteAuth = {
      ...siteAuth,
      loginUrl: siteAuth.loginUrl.trim() || form.baseUrl.trim(),
      password:
        siteAuth.password ||
        (editingId ? existingProject?.siteAuth?.password ?? "" : ""),
    };
    const targetUrl = resolvePostLoginTargetUrl(
      form.baseUrl.trim() || authToTest.loginUrl.trim(),
      authToTest.loginUrl.trim(),
    );

    if (!authToTest.enabled) {
      alert("Enable “Target site requires login” first.");
      return;
    }
    if (!authToTest.manualLogin && (!authToTest.username.trim() || !authToTest.password)) {
      alert("Enter username and password before verifying login, or enable Manual sign-in for Cloudflare sites.");
      return;
    }
    if (!targetUrl) {
      alert("Enter a Base URL (the page to open after login).");
      return;
    }

    setLoginTest({ status: "running", message: "Running login in headless browser...", steps: [] });
    try {
      const result = await testSiteLoginRemote(authToTest, targetUrl);
      if (result.success) {
        setLoginTest({
          status: "success",
          message: `Login succeeded — opened ${result.finalUrl}${result.title ? ` (${result.title})` : ""}`,
          steps: result.steps ?? [],
        });
      } else {
        setLoginTest({
          status: "error",
          message: result.error || "Login failed.",
          steps: result.steps ?? [],
        });
      }
    } catch (err) {
      setLoginTest({
        status: "error",
        message: err instanceof Error ? err.message : "Login verification failed.",
        steps: [],
      });
    }
  };

  const save = () => {
    if (!form.name.trim()) return;
    const now = new Date().toISOString();
    const existingProject = editingId ? projects.find((p) => p.id === editingId) : null;
    const authToSave: ProjectSiteAuth = {
      ...siteAuth,
      loginUrl: siteAuth.loginUrl.trim() || form.baseUrl.trim(),
      loginRole: siteAuth.loginRole || "user",
      manualLogin: !!siteAuth.manualLogin,
      cfClearance: siteAuth.cfClearance?.trim() || "",
      password:
        siteAuth.password ||
        (editingId ? existingProject?.siteAuth?.password ?? "" : ""),
    };

    if (siteAuth.enabled && !authToSave.manualLogin && !authToSave.username.trim()) {
      alert("Enter the site username or email for authenticated scans.");
      return;
    }

    if (siteAuth.enabled && !authToSave.manualLogin && !authToSave.password) {
      alert("Enter the site password for authenticated scans.");
      return;
    }

    const customScanUrls = parseCustomScanUrlsText(customUrlsText);
    const onlyCustom = scanOnlyCustomUrls && customScanUrls.length > 0;

    if (onlyCustom && scanScope !== "full-site") {
      alert("Switch scan scope to Full-site exploration when using “Only scan these URLs”.");
      return;
    }

    if (editingId) {
      setProjects((prev) =>
        prev.map((p) =>
          p.id === editingId
            ? {
                ...p,
                ...form,
                scanScope,
                liveScan,
                customScanUrls,
                scanOnlyCustomUrls: onlyCustom,
                siteAuth: authToSave,
                updatedAt: now,
              }
            : p,
        ),
      );
    } else {
      const project: Project = {
        id: crypto.randomUUID(),
        ...form,
        scanScope,
        liveScan,
        customScanUrls,
        scanOnlyCustomUrls: onlyCustom,
        siteAuth: authToSave,
        createdAt: now,
        updatedAt: now,
      };
      setProjects((prev) => [...prev, project]);
      setActiveProjectId(project.id);
      setTargetUrl(project.baseUrl);
    }

    setShowForm(false);
    setForm(EMPTY);
    setSiteAuth({ ...EMPTY_PROJECT_SITE_AUTH });
  };

  const selectProject = (project: Project) => {
    setActiveProjectId(project.id);
    setTargetUrl(project.baseUrl);
  };

  const deleteProject = (id: string) => {
    if (projects.length <= 1) {
      alert("Cannot delete the last project.");
      return;
    }
    setProjects((prev) => prev.filter((p) => p.id !== id));
    if (activeProjectId === id) {
      const remaining = projects.find((p) => p.id !== id);
      if (remaining) {
        setActiveProjectId(remaining.id);
        setTargetUrl(remaining.baseUrl);
      }
    }
  };

  const caseCount = (projectId: string) => testCases.filter((tc) => tc.projectId === projectId).length;

  return (
    <div>
      <PageHeader
        title="Projects"
        description="Create and manage testing projects. Configure site login for password-protected targets."
        actions={
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            New Project
          </button>
        }
      />

      {showForm && (
        <div className="modal-overlay" onClick={() => setShowForm(false)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <h2>{editingId ? "Edit Project" : "New Project"}</h2>
            <div className="form-grid">
              <label className="full-width">
                Name
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </label>
              <label className="full-width">
                Description
                <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </label>
              <label className="full-width">
                Base URL
                <input
                  type="url"
                  value={form.baseUrl}
                  onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
                  placeholder="Paste the site homepage or dashboard URL"
                />
                <span className="hint">
                  Page to open after login (dashboard or homepage), not the /login page.
                </span>
              </label>

              <div className="full-width scan-scope-section">
                <div className="form-section-header">
                  <h3>Scan settings</h3>
                  <p>Choose how AppLens explores the site during a scan.</p>
                </div>
                <span className="field-label">Scan scope</span>
                <div className="scan-scope-options">
                  <label className="scan-scope-option">
                    <input
                      type="radio"
                      name="scanScope"
                      checked={scanScope === "homepage"}
                      onChange={() => setScanScope("homepage")}
                    />
                    <span>
                      <strong>Homepage only</strong>
                      <small>Scan the Target URL only — scroll, capture, and click all buttons on that page.</small>
                    </span>
                  </label>
                  <label className="scan-scope-option">
                    <input
                      type="radio"
                      name="scanScope"
                      checked={scanScope === "full-site"}
                      onChange={() => setScanScope("full-site")}
                    />
                    <span>
                      <strong>Full-site exploration</strong>
                      <small>Visits pages in nav/menu order. Chatbot is checked once on the first page only.</small>
                    </span>
                  </label>
                </div>
                <label className="option-card">
                  <input
                    type="checkbox"
                    checked={liveScan}
                    onChange={(e) => setLiveScan(e.target.checked)}
                  />
                  <span>
                    <strong>Show browser during scan</strong>
                    <small>Opens visible Chrome and streams each step while the scan runs.</small>
                  </span>
                </label>

                <label className="full-width custom-urls-field">
                  <span className="field-label">Custom scan URLs</span>
                  <textarea
                    value={customUrlsText}
                    onChange={(e) => setCustomUrlsText(e.target.value)}
                    placeholder="Paste extra page URLs here, one per line"
                    rows={3}
                  />
                  <span className="hint">Optional. One URL per line for full-site scans.</span>
                </label>

                {customUrlsText.trim() && (
                  <label className="option-card">
                    <input
                      type="checkbox"
                      checked={scanOnlyCustomUrls}
                      onChange={(e) => setScanOnlyCustomUrls(e.target.checked)}
                    />
                    <span>
                      <strong>Only scan these URLs</strong>
                      <small>Skip auto-discovery from links and buttons.</small>
                    </span>
                  </label>
                )}
              </div>

              <div className="full-width auth-section">
                <div className="form-section-header">
                  <h3>Site login</h3>
                  <p>Used when the target app needs a username and password before scanning.</p>
                </div>

                <label className="option-card">
                  <input
                    type="checkbox"
                    checked={siteAuth.enabled}
                    onChange={(e) => setSiteAuth({ ...siteAuth, enabled: e.target.checked })}
                  />
                  <span>
                    <strong>Target site requires login</strong>
                    <small>AppLens signs in first, then opens the Base URL.</small>
                  </span>
                </label>

                {siteAuth.enabled && (
                  <div className="auth-fields">
                    <label className="full-width">
                      <span className="field-label">Login URL</span>
                      <input
                        type="url"
                        value={siteAuth.loginUrl}
                        onChange={(e) => setSiteAuth({ ...siteAuth, loginUrl: e.target.value })}
                        placeholder="Leave blank to use Base URL /login"
                      />
                      <span className="hint">Leave blank to use the Base URL / common paths like /login.</span>
                    </label>
                    <label>
                      <span className="field-label">Username / Email</span>
                      <input
                        value={siteAuth.username}
                        onChange={(e) => setSiteAuth({ ...siteAuth, username: e.target.value })}
                        autoComplete="off"
                      />
                    </label>
                    <label>
                      <span className="field-label">Password</span>
                      <div className="password-input-wrap">
                        <input
                          type={showSitePassword ? "text" : "password"}
                          value={siteAuth.password}
                          onChange={(e) => setSiteAuth({ ...siteAuth, password: e.target.value })}
                          placeholder={editingId ? "Keep current password" : "Enter password"}
                          autoComplete="new-password"
                        />
                        <button
                          type="button"
                          className="password-toggle-btn"
                          onClick={() => setShowSitePassword((visible) => !visible)}
                          aria-label={showSitePassword ? "Hide password" : "Show password"}
                          title={showSitePassword ? "Hide password" : "Show password"}
                        >
                          {showSitePassword ? (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                              <path
                                d="M3 3l18 18M10.58 10.58A2 2 0 0 0 12 15a2 2 0 0 0 1.42-.58M9.88 5.09A10.94 10.94 0 0 1 12 5c5 0 9.27 3.11 10 7a11.8 11.8 0 0 1-2.16 3.19M6.11 6.11A11.63 11.63 0 0 0 2 12c.73 3.89 5 7 10 7 1.05 0 2.06-.16 3-.45"
                                stroke="currentColor"
                                strokeWidth="1.75"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          ) : (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                              <path
                                d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z"
                                stroke="currentColor"
                                strokeWidth="1.75"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                              <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.75" />
                            </svg>
                          )}
                        </button>
                      </div>
                    </label>
                    <label>
                      <span className="field-label">Account role</span>
                      <select
                        value={siteAuth.loginRole || "user"}
                        onChange={(e) =>
                          setSiteAuth({
                            ...siteAuth,
                            loginRole: e.target.value as ProjectSiteAuth["loginRole"],
                          })
                        }
                      >
                        <option value="user">User</option>
                        <option value="expert">Expert</option>
                        <option value="publisher">Publisher</option>
                      </select>
                      <span className="hint">Only if login asks for User / Expert / Publisher.</span>
                    </label>

                    <label className="option-card full-width">
                      <input
                        type="checkbox"
                        checked={!!siteAuth.manualLogin}
                        onChange={(e) => setSiteAuth({ ...siteAuth, manualLogin: e.target.checked })}
                      />
                      <span>
                        <strong>Force manual sign-in</strong>
                        <small>
                          Keep off for auto login with saved email/password. Turn on only if auto-login fails.
                        </small>
                      </span>
                    </label>

                    <details className="auth-advanced full-width">
                      <summary>Advanced options</summary>
                      <div className="auth-advanced-body">
                        <label className="full-width">
                          <span className="field-label">Cloudflare cookie (cf_clearance)</span>
                          <input
                            value={siteAuth.cfClearance ?? ""}
                            onChange={(e) => setSiteAuth({ ...siteAuth, cfClearance: e.target.value })}
                            placeholder="Paste cf_clearance value from your browser"
                            autoComplete="off"
                          />
                          <span className="hint">
                            Optional. Paste only if Cloudflare still blocks after Turnstile. AppLens opens
                            normal Chrome for auto sign-in.
                          </span>
                        </label>
                        <label>
                          <span className="field-label">Username selector</span>
                          <input
                            value={siteAuth.usernameSelector}
                            onChange={(e) => setSiteAuth({ ...siteAuth, usernameSelector: e.target.value })}
                            placeholder='input[type="email"]'
                          />
                          <span className="hint">CSS selector only — not your email. Leave blank to auto-detect.</span>
                        </label>
                        <label>
                          <span className="field-label">Password selector</span>
                          <input
                            value={siteAuth.passwordSelector}
                            onChange={(e) => setSiteAuth({ ...siteAuth, passwordSelector: e.target.value })}
                            placeholder='input[type="password"]'
                          />
                          <span className="hint">CSS selector only — not your password. Leave blank to auto-detect.</span>
                        </label>
                        <label className="full-width">
                          <span className="field-label">Submit selector</span>
                          <input
                            value={siteAuth.submitSelector}
                            onChange={(e) => setSiteAuth({ ...siteAuth, submitSelector: e.target.value })}
                            placeholder='button[type="submit"]'
                          />
                          <span className="hint">CSS selector for the Sign in button. Leave blank to auto-detect.</span>
                        </label>
                      </div>
                    </details>

                    <div className="full-width login-test-panel">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={verifyLogin}
                        disabled={loginTest.status === "running"}
                      >
                        {loginTest.status === "running" ? "Verifying login..." : "Verify Login"}
                      </button>
                      <p className="hint">Tests login in Chrome, then opens the Base URL.</p>
                      {loginTest.status !== "idle" && (
                        <div className={`login-test-result login-test-${loginTest.status}`}>
                          <strong>{loginTest.message}</strong>
                          {loginTest.steps.length > 0 && (
                            <ol className="login-test-steps">
                              {loginTest.steps.map((step) => (
                                <li key={step}>{step}</li>
                              ))}
                            </ol>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setShowForm(false)}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={save}>Save</button>
            </div>
          </div>
        </div>
      )}

      <div className="projects-grid">
        {projects.map((project) => {
          const auth = getProjectSiteAuth(project);
          return (
            <div
              className={`project-card ${activeProjectId === project.id ? "active" : ""}`}
              key={project.id}
            >
              <h3>{project.name}</h3>
              <p>{project.description || "No description"}</p>
              <div className="project-badges">
                <span className={`scope-badge ${(project.scanScope ?? "homepage") === "full-site" ? "scope-full" : "scope-home"}`}>
                  {(project.scanScope ?? "homepage") === "full-site" ? "Full-site scan" : "Homepage only"}
                </span>
                {project.liveScan && <span className="scope-badge scope-live">Live browser</span>}
                {(project.customScanUrls?.length ?? 0) > 0 && (
                  <span className="scope-badge scope-custom">
                    {project.customScanUrls!.length} custom URL{project.customScanUrls!.length === 1 ? "" : "s"}
                  </span>
                )}
                {auth.enabled && <span className="auth-badge">Login required</span>}
              </div>
              <div className="project-meta">
                <span>{caseCount(project.id)} test cases</span>
                <span>Updated {new Date(project.updatedAt).toLocaleDateString()}</span>
              </div>
              <div className="project-actions">
                {activeProjectId !== project.id && (
                  <button type="button" onClick={() => selectProject(project)}>Set Active</button>
                )}
                {activeProjectId === project.id && <span className="active-badge">Active</span>}
                <button type="button" onClick={() => openEdit(project)}>Edit</button>
                <button type="button" className="btn-danger-text" onClick={() => deleteProject(project.id)}>Delete</button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
