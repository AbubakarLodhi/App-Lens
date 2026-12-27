import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import ThemeToggle from "./ThemeToggle";
import AppLogo from "./AppLogo";
import Icon, { type IconName } from "./icons";
import { useApp } from "../context/AppContext";
import { useAuth } from "../context/AuthContext";
import { useAutoScan } from "../hooks/useAutoScan";
import { isValidTargetUrl } from "../services/urlUtils";
import "./Layout.css";

const NAV_GROUPS: { title: string; items: { to: string; label: string; icon: IconName }[] }[] = [
  {
    title: "Overview",
    items: [
      { to: "/", label: "Dashboard", icon: "dashboard" },
      { to: "/projects", label: "Projects", icon: "projects" },
      { to: "/reports", label: "Reports", icon: "reports" },
    ],
  },
  {
    title: "Testing",
    items: [
      { to: "/inspector", label: "UI Inspector", icon: "inspector" },
      { to: "/links", label: "Broken Links", icon: "links" },
      { to: "/api-tests", label: "API Testing", icon: "api" },
      { to: "/console", label: "Console Logs", icon: "console" },
      { to: "/test-cases", label: "Test Cases", icon: "testcases" },
      { to: "/plain-tests", label: "Plain-English Tests", icon: "plaintests" },
      { to: "/explore", label: "Explore with Claude", icon: "explore" },
    ],
  },
  {
    title: "Capture & Monitor",
    items: [
      { to: "/monitoring", label: "Visual Monitoring", icon: "monitoring" },
      { to: "/screenshots", label: "Screenshots", icon: "screenshots" },
      { to: "/recording", label: "Video Recording", icon: "recording" },
      { to: "/mobile", label: "Mobile Apps", icon: "mobile" },
    ],
  },
  {
    title: "Settings",
    items: [
      { to: "/integrations", label: "Integrations", icon: "integrations" },
      { to: "/demo", label: "Demo Page", icon: "demo" },
    ],
  },
];

export default function Layout() {
  const { activeProject, targetUrl, setTargetUrl, scanState } = useApp();
  const { user, signOut } = useAuth();
  const { runScan, cancelScan } = useAutoScan();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const userRef = useRef<HTMLDivElement>(null);
  const isScanning = scanState.phase !== "idle" && scanState.phase !== "done" && scanState.phase !== "error";

  useEffect(() => {
    setMenuOpen(false);
    setUserOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!userOpen) return;
    const onDown = (e: MouseEvent) => {
      if (userRef.current && !userRef.current.contains(e.target as Node)) setUserOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") setUserOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [userOpen]);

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

  const avatar = user?.avatar ? (
    <img src={user.avatar} alt="" className="user-avatar" referrerPolicy="no-referrer" />
  ) : (
    <span className="user-avatar placeholder">{user?.name?.[0]?.toUpperCase() ?? "?"}</span>
  );

  return (
    <div className={`layout ${menuOpen ? "menu-open" : ""}`}>
      <aside className="layout-menu" aria-label="Main menu">
        <div className="app-brand">
          <NavLink to="/" className="app-brand-link">
            <AppLogo size={40} className="app-brand-logo" />
            <span className="app-brand-name">
              <span className="app-brand-text">App<span className="app-brand-accent">Lens</span></span>
              <small className="app-brand-sub">QA Testing Tool</small>
            </span>
          </NavLink>
          <button
            type="button"
            className="brand-toggle"
            aria-label="Close menu"
            onClick={() => setMenuOpen(false)}
          >
            <Icon name="menu" size={18} />
          </button>
        </div>

        <nav className="menu-inner">
          {NAV_GROUPS.map((group, gi) => (
            <div className="menu-group" key={group.title || gi}>
              {group.title && <span className="menu-header">{group.title}</span>}
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === "/"}
                  className={({ isActive }) => `menu-link ${isActive ? "active" : ""}`}
                >
                  <span className="menu-icon"><Icon name={item.icon} size={19} /></span>
                  <span>{item.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <button
        type="button"
        className="layout-overlay"
        aria-label="Close menu"
        tabIndex={menuOpen ? 0 : -1}
        onClick={() => setMenuOpen(false)}
      />

      <div className="layout-page">
        <header className="layout-navbar">
          <button
            type="button"
            className="navbar-icon menu-toggle"
            aria-label="Open menu"
            onClick={() => setMenuOpen(true)}
          >
            <Icon name="menu" size={20} />
          </button>

          <label htmlFor="target-url" className="navbar-search">
            <Icon name="globe" size={19} />
            <span className="sr-only">Target URL</span>
            <input
              id="target-url"
              type="url"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={handleKeyDown}
              placeholder="Paste a website link, then click Scan Now"
            />
            <kbd className="navbar-search-hint" aria-hidden="true">Enter ↵</kbd>
          </label>

          <div className="navbar-actions">
            {isScanning ? (
              <button type="button" className="btn btn-danger scan-btn" onClick={() => { void cancelScan(); }}>
                <Icon name="stop" size={16} /> <span>Cancel</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary scan-btn"
                onClick={() => { runScan(); navigate("/"); }}
                disabled={!isValidTargetUrl(targetUrl)}
              >
                <Icon name="scan" size={16} /> <span>Scan Now</span>
              </button>
            )}
            <button
              type="button"
              className="navbar-icon"
              onClick={() => setTargetUrl(activeProject?.baseUrl ?? "/demo")}
              aria-label="Reset URL to the project's address"
              title="Reset URL to the project's address"
            >
              <Icon name="reset" size={19} />
            </button>
            <ThemeToggle className="navbar-icon" />

            <div className="navbar-user" ref={userRef}>
              <button
                type="button"
                className="user-trigger"
                aria-label="Account menu"
                aria-expanded={userOpen}
                aria-haspopup="true"
                onClick={() => setUserOpen((v) => !v)}
              >
                {avatar}
                <span className="online-dot" aria-hidden="true" />
              </button>
              {userOpen && (
                <div className="dropdown-menu" role="menu">
                  <div className="dropdown-user">
                    {avatar}
                    <div className="dropdown-user-meta">
                      <strong>{user?.name}</strong>
                      <small>{user?.email}</small>
                    </div>
                  </div>
                  <div className="dropdown-divider" />
                  <NavLink to="/projects" role="menuitem" className="dropdown-item">
                    <Icon name="projects" size={18} /> My projects
                  </NavLink>
                  <NavLink to="/integrations" role="menuitem" className="dropdown-item">
                    <Icon name="integrations" size={18} /> Integrations
                  </NavLink>
                  <div className="dropdown-divider" />
                  <button
                    type="button"
                    role="menuitem"
                    className="dropdown-item"
                    onClick={() => { signOut(); navigate("/login"); }}
                  >
                    <Icon name="logout" size={18} /> Log out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {scanState.phase !== "idle" && (
          <div className={`scan-status scan-${scanState.phase}`}>
            <div className="scan-progress-track">
              <div className="scan-progress-fill" style={{ width: `${scanState.progress}%` }} />
            </div>
            <span className="scan-message">{scanState.error || scanState.message || "Ready"}</span>
          </div>
        )}

        <main className="page-content">
          <div className="page-enter" key={location.pathname}>
            <Outlet />
          </div>
        </main>

        <footer className="content-footer">
          © {new Date().getFullYear()} AppLens · QA Testing Tool
        </footer>
      </div>
    </div>
  );
}
