export function resolveTargetUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";

  if (trimmed.startsWith("/")) {
    return `${window.location.origin}${trimmed}`;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).href;
    } catch {
      return "";
    }
  }

  // Allow pasting "example.com" or "www.example.com" without protocol
  try {
    return new URL(`https://${trimmed}`).href;
  } catch {
    return "";
  }
}

export function isValidTargetUrl(url: string): boolean {
  return resolveTargetUrl(url).length > 0;
}

export function resolveHref(href: string, baseUrl: string): string | null {
  const trimmed = href.trim();
  if (!trimmed || trimmed === "(no href)" || trimmed === "#") return null;
  try {
    return new URL(trimmed, baseUrl).href;
  } catch {
    return null;
  }
}

export function isSameOrigin(url: string): boolean {
  const resolved = resolveTargetUrl(url);
  if (!resolved) return false;
  try {
    return new URL(resolved).origin === window.location.origin;
  } catch {
    return false;
  }
}
