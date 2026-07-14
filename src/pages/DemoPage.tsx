import { useEffect } from "react";
import "./DemoPage.css";

export default function DemoPage() {
  useEffect(() => {
    console.log("Demo page loaded successfully");
    console.info("AppLens demo — use Console Logs tool to capture this");
    console.warn("Sample warning for testing");
  }, []);

  const triggerError = () => {
    console.error("Intentional test error from demo page");
  };

  return (
    <div className="demo-page">
      <header className="demo-header">
        <nav className="demo-nav">
          <a href="#home">Home</a>
          <a href="#features">Features</a>
          <a href="#about">About</a>
          <a href="https://example.com" target="_blank" rel="noreferrer">External Link</a>
          <a href="/broken-link-test">Broken Link</a>
        </nav>
        <h1>AppLens Demo Application</h1>
        <p>Use this page to test all AppLens inspection tools</p>
      </header>

      <main className="demo-main">
        <section className="demo-section" id="features">
          <h2>Login Form</h2>
          <form className="demo-form" onSubmit={(e) => e.preventDefault()}>
            <label>
              Email
              <input type="email" placeholder="user@example.com" data-testid="email-input" />
            </label>
            <label>
              Password
              <input type="password" placeholder="••••••••" data-testid="password-input" />
            </label>
            <button type="submit" className="demo-btn primary">Sign In</button>
            <button type="button" className="demo-btn secondary">Forgot Password</button>
          </form>
        </section>

        <section className="demo-section">
          <h2>UI Components</h2>
          <div className="demo-cards">
            <div className="demo-card">
              <h3>Card One</h3>
              <p>Sample card for dimension and color inspection.</p>
              <button className="demo-btn primary">Action</button>
            </div>
            <div className="demo-card accent">
              <h3>Card Two</h3>
              <p>Accent colored card with different styling.</p>
              <button className="demo-btn secondary">Learn More</button>
            </div>
            <div className="demo-card">
              <h3>Card Three</h3>
              <p>Third card for component analysis.</p>
              <a href="#details">View Details</a>
            </div>
          </div>
        </section>

        <section className="demo-section">
          <h2>Console Testing</h2>
          <p>Click the button below to trigger a console error for testing.</p>
          <button type="button" className="demo-btn danger" onClick={triggerError}>
            Trigger Console Error
          </button>
        </section>
      </main>

      <footer className="demo-footer">
        <p>AppLens Demo Page — {new Date().getFullYear()}</p>
        <a href="https://github.com">GitHub</a>
        <a href="https://vitejs.dev">Vite Docs</a>
      </footer>
    </div>
  );
}
