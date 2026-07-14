import { useCallback, useEffect, useRef, useState } from "react";
import PageHeader from "../components/PageHeader";
import PreviewFrame from "../components/PreviewFrame";
import { useApp } from "../context/AppContext";
import { captureConsoleRemote } from "../services/consoleCapture";
import { getProjectSiteAuth } from "../services/siteAuth";
import { isSameOrigin } from "../services/urlUtils";
import type { ConsoleLogEntry, LogLevel } from "../types";

const LEVELS: LogLevel[] = ["error", "warn", "info", "debug", "log"];
const REMOTE_POLL_MS = 10000;

function mergeConsoleEntries(prev: ConsoleLogEntry[], incoming: ConsoleLogEntry[]) {
  const seen = new Set(prev.map((e) => `${e.level}|${e.message}|${e.timestamp}`));
  const fresh = incoming.filter((e) => !seen.has(`${e.level}|${e.message}|${e.timestamp}`));
  return [...fresh, ...prev].slice(0, 500);
}

export default function ConsoleLogs() {
  const { targetUrl, consoleLogs, setConsoleLogs, activeProject } = useApp();
  const [capturing, setCapturing] = useState(false);
  const [remoteCapture, setRemoteCapture] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [filter, setFilter] = useState<LogLevel | "all">("all");
  const originalsRef = useRef<Record<string, (...args: unknown[]) => void>>({});
  const handlersRef = useRef<{
    onError: (e: ErrorEvent) => void;
    onRejection: (e: PromiseRejectionEvent) => void;
  } | null>(null);
  const pollRef = useRef<number | null>(null);
  const targetUrlRef = useRef(targetUrl);
  targetUrlRef.current = targetUrl;

  const isExternal = !isSameOrigin(targetUrl);

  const addLog = useCallback((level: LogLevel, args: unknown[]) => {
    const message = args
      .map((a) => (typeof a === "object" ? JSON.stringify(a, null, 2) : String(a)))
      .join(" ");

    const entry: ConsoleLogEntry = {
      id: crypto.randomUUID(),
      level,
      message,
      timestamp: new Date().toISOString(),
      source: targetUrlRef.current,
    };

    setConsoleLogs((prev) => [entry, ...prev].slice(0, 500));
  }, [setConsoleLogs]);

  const stopCapture = useCallback(() => {
    if (pollRef.current) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
    setRemoteCapture(false);

    const iframe = document.querySelector<HTMLIFrameElement>('iframe[title="Preview"]');
    if (iframe?.contentWindow) {
      try {
        const win = iframe.contentWindow as Window & { console: Console };
        LEVELS.forEach((level) => {
          if (originalsRef.current[level]) {
            win.console[level] = originalsRef.current[level];
          }
        });
        if (handlersRef.current) {
          win.removeEventListener("error", handlersRef.current.onError);
          win.removeEventListener("unhandledrejection", handlersRef.current.onRejection);
          handlersRef.current = null;
        }
      } catch {
        // iframe may be cross-origin or gone
      }
    }
    originalsRef.current = {};
    setCapturing(false);
  }, []);

  const runRemoteCapture = useCallback(async () => {
    const entries = await captureConsoleRemote(
      targetUrlRef.current,
      5000,
      getProjectSiteAuth(activeProject),
    );
    setConsoleLogs((prev) => mergeConsoleEntries(prev, entries));
  }, [setConsoleLogs]);

  const startRemoteCapture = useCallback(async () => {
    stopCapture();
    setCaptureError(null);
    setRemoteCapture(true);
    setCapturing(true);

    try {
      await runRemoteCapture();
      pollRef.current = window.setInterval(() => {
        runRemoteCapture().catch((err) => {
          setCaptureError(err instanceof Error ? err.message : "Remote capture failed.");
          stopCapture();
        });
      }, REMOTE_POLL_MS);
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : "Remote capture failed.");
      setCapturing(false);
      setRemoteCapture(false);
    }
  }, [runRemoteCapture, stopCapture]);

  const startLocalCapture = useCallback(() => {
    stopCapture();

    const iframe = document.querySelector<HTMLIFrameElement>('iframe[title="Preview"]');
    if (!iframe?.contentWindow) {
      setCaptureError("Preview frame is not ready yet. Wait for the page to load.");
      return;
    }

    try {
      const win = iframe.contentWindow as Window & { console: Console };
      void iframe.contentDocument;

      setCaptureError(null);
      setCapturing(true);

      LEVELS.forEach((level) => {
        const original = win.console[level].bind(win.console);
        originalsRef.current[level] = original;
        win.console[level] = (...args: unknown[]) => {
          addLog(level, args);
          original(...args);
        };
      });

      const onError = (e: ErrorEvent) => {
        addLog("error", [e.message, `at ${e.filename}:${e.lineno}`]);
      };
      const onRejection = (e: PromiseRejectionEvent) => {
        addLog("error", [`Unhandled Promise: ${e.reason}`]);
      };

      win.addEventListener("error", onError);
      win.addEventListener("unhandledrejection", onRejection);
      handlersRef.current = { onError, onRejection };
    } catch {
      setCaptureError("Cannot access this page's console in the preview frame.");
      setCapturing(false);
    }
  }, [addLog, stopCapture]);

  const startCapture = useCallback(() => {
    if (isExternal) {
      void startRemoteCapture();
    } else {
      startLocalCapture();
    }
  }, [isExternal, startRemoteCapture, startLocalCapture]);

  const handlePreviewLoad = useCallback(() => {
    if (isExternal) {
      void startRemoteCapture();
      return;
    }
    startLocalCapture();
    window.setTimeout(startLocalCapture, 400);
  }, [isExternal, startRemoteCapture, startLocalCapture]);

  useEffect(() => {
    setCaptureError(null);
    stopCapture();
  }, [targetUrl, stopCapture]);

  useEffect(() => () => stopCapture(), [stopCapture]);

  const filtered = consoleLogs.filter((log) => filter === "all" || log.level === filter);

  const levelCounts = LEVELS.reduce(
    (acc, level) => {
      acc[level] = consoleLogs.filter((l) => l.level === level).length;
      return acc;
    },
    {} as Record<LogLevel, number>,
  );

  return (
    <div>
      <PageHeader
        title="Console Logs"
        description="Capture errors, warnings, info, and debug messages from the target page."
        actions={
          <>
            {capturing ? (
              <button type="button" className="btn btn-danger" onClick={stopCapture}>
                Stop Capture
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={startCapture}>
                Start Capture
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={() => setConsoleLogs([])}>
              Clear Logs
            </button>
          </>
        }
      />

      {captureError && <div className="alert alert-warning">{captureError}</div>}
      {capturing && !captureError && remoteCapture && (
        <div className="alert alert-info">
          Remote capture active — loading the external site in a headless browser. Logs refresh every{" "}
          {REMOTE_POLL_MS / 1000}s.
        </div>
      )}
      {capturing && !captureError && !remoteCapture && (
        <div className="alert alert-info">Capturing console output from the preview frame.</div>
      )}

      <PreviewFrame url={targetUrl} height={200} onLoad={handlePreviewLoad} />

      <div className="log-levels">
        <button type="button" className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>
          All ({consoleLogs.length})
        </button>
        {LEVELS.map((level) => (
          <button
            key={level}
            type="button"
            className={`log-${level} ${filter === level ? "active" : ""}`}
            onClick={() => setFilter(level)}
          >
            {level} ({levelCounts[level]})
          </button>
        ))}
      </div>

      <div className="console-output">
        {filtered.length === 0 ? (
          <p className="empty-state">
            {isExternal
              ? "No logs captured yet. External sites use remote headless capture — click Start Capture or wait for auto-capture."
              : "No logs captured yet. Set the target URL to /demo, wait for capture to start, then interact with the preview page."}
          </p>
        ) : (
          filtered.map((log) => (
            <div
              key={log.id}
              className={`log-entry log-${log.level}${log.kind ? ` log-kind-${log.kind}` : ""}`}
            >
              <span className="log-time">{new Date(log.timestamp).toLocaleTimeString()}</span>
              <span className="log-level-badge">{log.level}</span>
              {log.kind === "page" && <span className="log-kind-badge">page</span>}
              {log.kind === "resource" && <span className="log-kind-badge resource">resource</span>}
              <pre className="log-message">{log.message}</pre>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
