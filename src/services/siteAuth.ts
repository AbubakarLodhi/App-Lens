import type { Project, ProjectSiteAuth } from "../types";
import { EMPTY_PROJECT_SITE_AUTH } from "../types";
import { apiUrl } from "./apiBase";

export function getProjectSiteAuth(project: Project | null | undefined): ProjectSiteAuth {
  return {
    ...EMPTY_PROJECT_SITE_AUTH,
    ...project?.siteAuth,
  };
}

export function resolveLoginUrl(
  auth: ProjectSiteAuth | null | undefined,
  targetUrl?: string,
): string {
  return auth?.loginUrl?.trim() || targetUrl?.trim() || "";
}

function isLoginPath(pathname: string): boolean {
  return /\/login|\/signin|sign-in|\/auth(?:\/|$)/i.test(pathname || "");
}

/** Page to open after login — never a /login URL (uses redirect= param or site root). */
export function resolvePostLoginTargetUrl(targetUrl = "", loginUrl = ""): string {
  const candidate = (targetUrl || loginUrl || "").trim();
  if (!candidate) return "";

  try {
    const url = new URL(candidate);
    let loginRef = url;
    try {
      if (loginUrl.trim()) loginRef = new URL(loginUrl.trim());
    } catch {
      // keep url
    }

    if (!isLoginPath(url.pathname)) {
      return url.href;
    }

    for (const key of ["redirect", "next", "returnUrl", "return_to", "continue"]) {
      const value = loginRef.searchParams.get(key) || url.searchParams.get(key);
      if (value) {
        return new URL(value, loginRef.origin).href;
      }
    }

    return `${url.origin}/`;
  } catch {
    return candidate;
  }
}

export function isSiteAuthEnabled(
  auth: ProjectSiteAuth | null | undefined,
  targetUrl?: string,
): boolean {
  if (!auth?.enabled) return false;
  if (!resolveLoginUrl(auth, targetUrl)) return false;
  if (auth.manualLogin) return true;
  return !!(auth.username.trim() && auth.password);
}

export function authPayload(
  auth: ProjectSiteAuth | null | undefined,
  targetUrl?: string,
) {
  if (!isSiteAuthEnabled(auth, targetUrl)) return null;
  return {
    enabled: true,
    loginUrl: resolveLoginUrl(auth, targetUrl),
    username: auth!.username.trim(),
    password: auth!.password,
    usernameSelector: auth!.usernameSelector.trim(),
    passwordSelector: auth!.passwordSelector.trim(),
    submitSelector: auth!.submitSelector.trim(),
    loginRole: auth!.loginRole || "user",
    manualLogin: !!auth!.manualLogin,
    cfClearance: auth!.cfClearance?.trim() || "",
  };
}

export interface SiteLoginTestResult {
  success: boolean;
  finalUrl?: string;
  title?: string;
  steps?: string[];
  error?: string;
}

export async function testSiteLoginRemote(
  auth: ProjectSiteAuth,
  targetUrl: string,
): Promise<SiteLoginTestResult> {
  const payload = authPayload(auth, targetUrl);
  if (!payload) {
    throw new Error("Enable login and enter username, password, and a target URL first.");
  }

  const postLoginUrl = resolvePostLoginTargetUrl(
    targetUrl.trim(),
    payload.loginUrl,
  );

  const res = await fetch(apiUrl("/api/test-site-login"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: postLoginUrl, auth: payload }),
  });

  const data = (await res.json().catch(() => ({}))) as SiteLoginTestResult;
  if (!res.ok) {
    return {
      success: false,
      error: data.error || "Login verification failed.",
      steps: data.steps ?? [],
    };
  }
  return data;
}
