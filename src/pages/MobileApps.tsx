import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PageHeader from "../components/PageHeader";
import {
  deleteMobileApp,
  fetchMobileJob,
  fetchMobileStatus,
  fetchUploadedApps,
  startMobileRun,
  uploadMobileApp,
  type MobileJob,
  type MobilePlatform,
  type MobileStatus,
  type UploadedApp,
} from "../services/mobileApi";

function platformOf(app: UploadedApp | undefined): MobilePlatform {
  if (app?.platform === "ios" || app?.platform === "android") return app.platform;
  const name = app?.fileName?.toLowerCase() ?? "";
  if (name.endsWith(".ipa") || name.endsWith(".zip")) return "ios";
  return "android";
}

export default function MobileApps() {
  const [status, setStatus] = useState<MobileStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [apps, setApps] = useState<UploadedApp[]>([]);
  const [platform, setPlatform] = useState<MobilePlatform>("android");
  const [selectedFile, setSelectedFile] = useState<string>("");
  const [deviceId, setDeviceId] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [uploading, setUploading] = useState(false);
  const [running, setRunning] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [job, setJob] = useState<MobileJob | null>(null);
  const pollRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const platformStatus = platform === "ios" ? status?.ios : status?.android;
  const readyDevices = platformStatus?.ready ?? [];
  const filteredApps = useMemo(
    () => apps.filter((a) => platformOf(a) === platform),
    [apps, platform],
  );

  const refresh = useCallback(async () => {
    setStatusError(null);
    try {
      const [env, list] = await Promise.all([fetchMobileStatus(), fetchUploadedApps()]);
      setStatus(env);
      setApps(list);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : "Could not load mobile status.");
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [refresh]);

  useEffect(() => {
    if (!filteredApps.some((a) => a.fileName === selectedFile)) {
      setSelectedFile(filteredApps[0]?.fileName ?? "");
    }
    const ready = (platform === "ios" ? status?.ios?.ready : status?.android?.ready) ?? [];
    if (deviceId && !ready.some((d) => d.id === deviceId)) {
      setDeviceId(ready[0]?.id ?? "");
    } else if (!deviceId && ready[0]) {
      setDeviceId(ready[0].id);
    }
  }, [platform, filteredApps, selectedFile, status, deviceId]);

  const stopPolling = () => {
    if (pollRef.current) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const pollJob = (jobId: string) => {
    stopPolling();
    pollRef.current = window.setInterval(async () => {
      try {
        const next = await fetchMobileJob(jobId);
        setJob(next);
        if (next.status === "done" || next.status === "error") {
          stopPolling();
          setRunning(false);
          void refresh();
        }
      } catch (err) {
        stopPolling();
        setRunning(false);
        setActionError(err instanceof Error ? err.message : "Job polling failed.");
      }
    }, 1200);
  };

  const handleUpload = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    setActionError(null);
    try {
      const uploaded = await uploadMobileApp(file);
      const nextPlatform = platformOf(uploaded);
      setPlatform(nextPlatform);
      setSelectedFile(uploaded.fileName);
      await refresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDelete = async (fileName: string) => {
    setActionError(null);
    try {
      await deleteMobileApp(fileName);
      if (selectedFile === fileName) setSelectedFile("");
      await refresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  const handleRun = async () => {
    if (!selectedFile) {
      setActionError("Upload or select an app package first.");
      return;
    }
    setRunning(true);
    setActionError(null);
    setJob(null);
    try {
      const started = await startMobileRun({
        fileName: selectedFile,
        platform,
        deviceId: deviceId || undefined,
        username,
        password,
      });
      const initial = await fetchMobileJob(started.jobId);
      setJob(initial);
      pollJob(started.jobId);
    } catch (err) {
      setRunning(false);
      setActionError(err instanceof Error ? err.message : "Could not start automation.");
    }
  };

  const selected = filteredApps.find((a) => a.fileName === selectedFile);
  const canRun = !!selectedFile && !!platformStatus?.canAutomate;

  return (
    <div>
      <PageHeader
        title="Mobile Automation"
        description="Install and automate Android (.apk) and iOS (.ipa / .app.zip) packages on a device or simulator."
        actions={
          <button type="button" className="btn btn-secondary" onClick={() => void refresh()}>
            Refresh devices
          </button>
        }
      />

      {statusError && <div className="alert alert-warning">{statusError}</div>}
      {actionError && <div className="alert alert-warning">{actionError}</div>}

      <div className="mobile-platform-tabs">
        <button
          type="button"
          className={platform === "android" ? "active" : ""}
          onClick={() => setPlatform("android")}
        >
          Android
        </button>
        <button
          type="button"
          className={platform === "ios" ? "active" : ""}
          onClick={() => setPlatform("ios")}
        >
          iOS
        </button>
      </div>

      <section className="mobile-panel">
        <h2>Environment — {platform === "ios" ? "iOS" : "Android"}</h2>
        {!status ? (
          <p className="section-hint">Checking tooling…</p>
        ) : (
          <>
            <div className="mobile-status-grid">
              {platform === "android" ? (
                <div className={`mobile-status-pill ${status.android?.adb?.ok ? "ok" : "bad"}`}>
                  ADB {status.android?.adb?.ok ? `v${status.android.adb.version}` : "missing"}
                </div>
              ) : (
                <>
                  <div className={`mobile-status-pill ${status.ios?.simctl?.ok ? "ok" : "bad"}`}>
                    simctl {status.ios?.simctl?.ok ? "ready" : "missing"}
                  </div>
                  <div className={`mobile-status-pill ${status.ios?.idb?.ok ? "ok" : "warn"}`}>
                    idb {status.ios?.idb?.ok ? "ready" : "optional"}
                  </div>
                </>
              )}
              <div className={`mobile-status-pill ${platformStatus?.canAutomate ? "ok" : "warn"}`}>
                {platformStatus?.readyDeviceCount ?? 0} ready
                {platform === "ios" ? " simulator(s)" : " device(s)"}
              </div>
            </div>

            {(platformStatus?.devices?.length ?? 0) > 0 ? (
              <ul className="mobile-device-list">
                {platformStatus!.devices.map((d) => (
                  <li key={d.id}>
                    <code>{d.id}</code> — {d.state}
                    {d.name || d.model ? ` · ${d.name || d.model}` : ""}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="section-hint">
                {platform === "ios"
                  ? "No iOS simulators found (needs full Xcode)."
                  : "No Android devices reported by adb."}
              </p>
            )}

            {!platformStatus?.canAutomate && (platformStatus?.setupHints?.length ?? 0) > 0 && (
              <div className="mobile-setup">
                <strong>Setup needed</strong>
                <ol>
                  {platformStatus!.setupHints.map((hint) => (
                    <li key={hint}>{hint}</li>
                  ))}
                </ol>
              </div>
            )}
          </>
        )}
      </section>

      <section className="mobile-panel">
        <h2>{platform === "ios" ? "iOS app" : "Android APK"}</h2>
        <div className="mobile-upload-row">
          <span className="mobile-upload-icon" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
            </svg>
          </span>
          <input
            ref={fileInputRef}
            type="file"
            accept={
              platform === "ios"
                ? ".ipa,.zip,application/zip,application/octet-stream"
                : ".apk,application/vnd.android.package-archive"
            }
            disabled={uploading}
            onChange={(e) => void handleUpload(e.target.files?.[0] ?? null)}
          />
          {uploading && <span className="section-hint">Uploading…</span>}
        </div>
        <p className="section-hint">
          {platform === "ios"
            ? "Upload a simulator .app zipped as .zip, or an .ipa with Payload/*.app."
            : "Upload a debug/release .apk built for your connected device/emulator."}
        </p>

        {filteredApps.length > 0 ? (
          <div className="form-grid" style={{ marginTop: 16 }}>
            <label className="full-width">
              Selected package
              <select value={selectedFile} onChange={(e) => setSelectedFile(e.target.value)}>
                {filteredApps.map((app) => (
                  <option key={app.fileName} value={app.fileName}>
                    {(app.label || app.packageName) +
                      (app.versionName ? ` v${app.versionName}` : "") +
                      ` (${app.fileName})`}
                  </option>
                ))}
              </select>
            </label>
            {selected && (
              <p className="section-hint full-width">
                {platform === "ios" ? "Bundle ID" : "Package"}:{" "}
                <code>{selected.packageName}</code>
                {selected.launchableActivity ? (
                  <>
                    {" "}
                    · Launch: <code>{selected.launchableActivity}</code>
                  </>
                ) : null}
                {" · "}
                <button
                  type="button"
                  className="btn-danger-text"
                  onClick={() => void handleDelete(selected.fileName)}
                >
                  Delete
                </button>
              </p>
            )}
          </div>
        ) : (
          <p className="section-hint">No {platform === "ios" ? "iOS" : "Android"} packages uploaded yet.</p>
        )}
      </section>

      <section className="mobile-panel">
        <h2>Run automation</h2>
        <div className="form-grid">
          <label>
            {platform === "ios" ? "Simulator" : "Device"} (optional)
            <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
              <option value="">
                Auto ({platform === "ios" ? "boot/first simulator" : "first ready device"})
              </option>
              {readyDevices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name || d.model || d.id}
                  {d.name || d.model ? ` — ${d.id.slice(0, 8)}…` : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            Username / email (optional)
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="If the app shows a login screen"
              autoComplete="username"
            />
          </label>
          <label>
            Password (optional)
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Filled when a password field is detected"
              autoComplete="current-password"
            />
          </label>
        </div>
        <div className="mobile-run-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={running || !canRun}
            onClick={() => void handleRun()}
          >
            {running ? "Running…" : "Install & automate"}
          </button>
          {!platformStatus?.canAutomate && (
            <span className="section-hint">
              {platform === "ios"
                ? "Install Xcode and create an iPhone simulator to enable runs."
                : "Connect a ready Android device to enable runs."}
            </span>
          )}
        </div>
      </section>

      {job && (
        <section className="mobile-panel">
          <h2>
            Job <code>{job.id}</code>{" "}
            <span className="mobile-job-platform">{job.platform || platform}</span>{" "}
            <span className={`mobile-job-status status-${job.status}`}>{job.status}</span>
          </h2>
          {job.error && <div className="alert alert-error">{job.error}</div>}
          <ol className="mobile-steps">
            {job.steps.map((step) => (
              <li key={`${step.at}-${step.message}`}>
                <time>{new Date(step.at).toLocaleTimeString()}</time> {step.message}
              </li>
            ))}
          </ol>

          {job.screenshots.length > 0 && (
            <>
              <h3>Screenshots</h3>
              <div className="mobile-shots">
                {job.screenshots.map((shot) => (
                  <figure key={shot.file}>
                    <img src={shot.dataUrl} alt={shot.label} />
                    <figcaption>{shot.label}</figcaption>
                  </figure>
                ))}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
