import { apiUrl } from "./apiBase";

export type MobilePlatform = "android" | "ios";

export interface MobileDevice {
  id: string;
  state: string;
  model?: string;
  name?: string;
  product?: string;
  platform?: MobilePlatform;
}

export interface PlatformStatus {
  canAutomate: boolean;
  readyDeviceCount: number;
  ready: MobileDevice[];
  devices: MobileDevice[];
  setupHints: string[];
  devicesError?: string | null;
  adb?: { ok: boolean; version?: string; path?: string; error?: string };
  simctl?: { ok: boolean; hasXcodeApp?: boolean; error?: string };
  idb?: { ok: boolean; error?: string };
}

export interface MobileStatus {
  android?: PlatformStatus;
  ios?: PlatformStatus;
  adb: { ok: boolean; version?: string; path?: string; error?: string };
  devices: MobileDevice[];
  readyDeviceCount: number;
  ready: MobileDevice[];
  canAutomate: boolean;
  setupHints: string[];
  devicesError?: string | null;
}

export interface UploadedApp {
  fileName: string;
  originalName?: string;
  size?: number;
  platform?: MobilePlatform;
  packageName: string;
  versionName?: string;
  versionCode?: string | number;
  label?: string;
  launchableActivity?: string;
  bundleId?: string;
}

/** @deprecated use UploadedApp */
export type UploadedApk = UploadedApp;

export interface MobileJobStep {
  at: string;
  message: string;
}

export interface MobileJobScreenshot {
  label: string;
  file: string;
  dataUrl: string;
}

export interface MobileJob {
  id: string;
  status: "queued" | "running" | "done" | "error" | string;
  platform?: MobilePlatform;
  createdAt: string;
  updatedAt: string;
  steps: MobileJobStep[];
  error: string | null;
  result: Record<string, unknown> | null;
  packageName?: string;
  appLabel?: string;
  versionName?: string;
  deviceId?: string;
  deviceModel?: string;
  login?: { attempted?: boolean; reason?: string };
  screens?: Array<{
    index: number;
    textSamples: string[];
    buttonCount: number;
    inputCount: number;
  }>;
  screenshots: MobileJobScreenshot[];
}

async function readJson<T>(res: Response): Promise<T> {
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchMobileStatus(): Promise<MobileStatus> {
  const res = await fetch(apiUrl("/api/mobile/status"));
  return readJson(res);
}

export async function fetchUploadedApps(): Promise<UploadedApp[]> {
  const res = await fetch(apiUrl("/api/mobile/apps"));
  if (res.ok) {
    const data = (await res.json()) as { apps?: UploadedApp[]; error?: string };
    return data.apps ?? [];
  }
  const legacy = await fetch(apiUrl("/api/mobile/apks"));
  const data = await readJson<{ apks: UploadedApp[] }>(legacy);
  return data.apks;
}

/** @deprecated */
export async function fetchUploadedApks(): Promise<UploadedApp[]> {
  return fetchUploadedApps();
}

export async function uploadMobileApp(file: File): Promise<UploadedApp> {
  const body = new FormData();
  body.append("apk", file);
  const res = await fetch(apiUrl("/api/mobile/upload"), {
    method: "POST",
    body,
  });
  return readJson(res);
}

/** @deprecated */
export async function uploadApk(file: File): Promise<UploadedApp> {
  return uploadMobileApp(file);
}

export async function deleteMobileApp(fileName: string): Promise<void> {
  const res = await fetch(apiUrl(`/api/mobile/apps/${encodeURIComponent(fileName)}`), {
    method: "DELETE",
  });
  await readJson(res);
}

/** @deprecated */
export async function deleteApk(fileName: string): Promise<void> {
  return deleteMobileApp(fileName);
}

export async function startMobileRun(options: {
  fileName: string;
  platform?: MobilePlatform;
  deviceId?: string;
  username?: string;
  password?: string;
  explore?: boolean;
}): Promise<{
  jobId: string;
  status: string;
  platform?: MobilePlatform;
  packageName?: string;
  appLabel?: string;
}> {
  const res = await fetch(apiUrl("/api/mobile/run"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fileName: options.fileName,
      platform: options.platform,
      deviceId: options.deviceId || undefined,
      explore: options.explore !== false,
      auth: {
        username: options.username ?? "",
        password: options.password ?? "",
      },
    }),
  });
  return readJson(res);
}

export async function fetchMobileJob(jobId: string): Promise<MobileJob> {
  const res = await fetch(apiUrl(`/api/mobile/jobs/${encodeURIComponent(jobId)}`));
  return readJson(res);
}
