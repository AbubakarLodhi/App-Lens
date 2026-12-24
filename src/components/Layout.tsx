import { type ClipboardEvent, type KeyboardEvent } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useApp } from "../context/AppContext";
import { useAuth } from "../context/AuthContext";
import { useAutoScan } from "../hooks/useAutoScan";
import { getProjectScanScope, isProjectLiveScan } from "../services/projectScan";
import { getProjectSiteAuth, isSiteAuthEnabled } from "../services/siteAuth";
import { isValidTargetUrl } from "../services/urlUtils";
import "./Layout.css";

const NAV_ITEMS = [
  { to: "/", label: "Dashboard", icon: "◫" },
  { to: "/inspector", label: "UI Inspector", icon: "◎" },
  { to: "/links", label: "Broken Links", icon: "⛓" },
  { to: "/console", label: "Console Logs", icon: "▤" },
  { to: "/screenshots", label: "Screenshots", icon: "▣" },
  { to: "/monitoring", label: "Visual Monitoring", icon: "◉" },
  { to: "/recording", label: "Video Recording", icon: "●" },
  { to: "/test-cases", label: "Test Cases", icon: "☰" },
  { to: "/plain-tests", label: "Plain-English Tests", icon: "✎" },
  { to: "/reports", label: "Reports", icon: "▦" },
  { to: "/projects", label: "Projects", icon: "◧" },
  { to: "/integrations", label: "Integrations", icon: "⇄" },
  { to: "/demo", label: "Demo Page", icon: "◇" },
];

export default function Layout() {
  const { activeProject, targetUrl, setTargetUrl, scanState } = useApp();
  const { user, signOut } = useAuth();
  const { runScan, cancelScan } = useAutoScan();
  const navigate = useNavigate();
  const isScanning = scanState.phase !== "idle" && scanState.phase !== "done" && scanState.phase !== "error";

  const handleUrlChange = (value: string) => {
    setTargetUrl(value);
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text").trim();
    if (!pasted) return;
    e.preventDefault();
    setTargetUrl(pasted);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && isValidTargetUrl(targetUrl)) {
      runScan(targetUrl);
      navigate("/");
    }
  };

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <span className="brand-icon">AL</span>
          <div>
            <strong>AppLens</strong>
            <small>QA Testing Tool</small>
          </div>
        </div>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}
            >
              <span className="nav-icon">{item.icon}</span>
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="user-block">
            {user?.avatar ? (
              <img src={user.avatar} alt="" className="user-avatar" />
            ) : (
              <span className="user-avatar placeholder">{user?.name?.[0] ?? "?"}</span>
            )}
            <div>
              <strong className="user-name">{user?.name}</strong>
              <small className="user-email">{user?.email}</small>
            </div>
          </div>
          <small>Active Project</small>
          <strong>{activeProject?.name ?? "None"}</strong>
          <span className="sidebar-auth-badge">
            {getProjectScanScope(activeProject) === "full-site"
              ? "Full-site scan"
              : "Homepage-only scan"}
          </span>
          {isProjectLiveScan(activeProject) && (
            <span className="sidebar-auth-badge">Live browser on scan</span>
          )}
          {isSiteAuthEnabled(getProjectSiteAuth(activeProject), targetUrl) && (
            <span className="sidebar-auth-badge">Authenticated scans enabled</span>
          )}
          <button type="button" className="logout-btn" onClick={() => { signOut(); navigate("/login"); }}>
            Sign Out
          </button>
        </div>
      </aside>

      <main className="main-content">
        <header className="top-bar">
          <div className="url-bar">
            <label htmlFor="target-url">Target URL</label>
            <input
              id="target-url"
              type="url"
              value={targetUrl}
              onChange={(e) => handleUrlChange(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={handleKeyDown}
              placeholder="Paste a website link, then click Scan Now"
            />
            {isScanning ? (
              <button
                type="button"
                className="btn btn-danger scan-btn"
                onClick={() => { void cancelScan(); }}
              >
                Cancel Scan
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary scan-btn"
                onClick={() => { runScan(); navigate("/"); }}
                disabled={!isValidTargetUrl(targetUrl)}
              >
                Scan Now
              </button>
            )}
            <button type="button" onClick={() => setTargetUrl(activeProject?.baseUrl ?? "/demo")}>
              Reset
            </button>
          </div>

          {scanState.phase !== "idle" && (
            <div className={`scan-status scan-${scanState.phase}`}>
              <div className="scan-progress-track">
                <div className="scan-progress-fill" style={{ width: `${scanState.progress}%` }} />
              </div>
              <span className="scan-message">
                {scanState.error || scanState.message || "Ready"}
              </span>
            </div>
          )}
        </header>
        <div className="page-content">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
