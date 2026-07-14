const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 AppLens/1.0";

const CHECK_TIMEOUT_MS = 15000;

const BOT_WALL_HOSTS = [
  "linkedin.com",
  "instagram.com",
  "facebook.com",
  "twitter.com",
  "x.com",
];

const GET_FALLBACK_STATUSES = new Set([403, 405, 501]);

function isBotWallHost(hostname) {
  const host = hostname.toLowerCase();
  return BOT_WALL_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function reasonForHttpStatus(status) {
  const reasons = {
    400: "HTTP 400 Bad Request — malformed or invalid request",
    401: "HTTP 401 Unauthorized — authentication required",
    403: "HTTP 403 Forbidden — server denied access",
    404: "HTTP 404 Not Found — page or file does not exist at this URL",
    405: "HTTP 405 Method Not Allowed",
    408: "HTTP 408 Request Timeout",
    410: "HTTP 410 Gone — resource permanently removed",
    429: "HTTP 429 Too Many Requests — rate limited",
    500: "HTTP 500 Internal Server Error — server crashed or misconfigured",
    502: "HTTP 502 Bad Gateway — upstream server error",
    503: "HTTP 503 Service Unavailable — server temporarily down",
    504: "HTTP 504 Gateway Timeout",
    999: "Site blocks automated link checks (HTTP 999) — opens correctly in a browser",
  };
  if (reasons[status]) return reasons[status];
  if (status >= 500) return `HTTP ${status} Server Error — destination failed`;
  if (status >= 400) return `HTTP ${status} Client Error — link returned an error`;
  return undefined;
}

function unverifiedReason(message) {
  return `${message} — link may still work when opened in a browser`;
}

async function fetchLink(url, method, cookieHeader = "") {
  const headers = {
    "User-Agent": BROWSER_UA,
    Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
  };
  if (cookieHeader) {
    headers.Cookie = cookieHeader;
  }

  return fetch(url, {
    method,
    redirect: "follow",
    headers,
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  });
}

function classifyResponse(url, status) {
  let hostname = "";
  try {
    hostname = new URL(url).hostname;
  } catch {
    // keep empty
  }

  if (status >= 200 && status < 400) {
    return { status, ok: true };
  }

  if (status === 999 || (isBotWallHost(hostname) && (status === 403 || status === 429))) {
    return {
      status: "unverified",
      reason: unverifiedReason(
        `Site blocks automated link checks (HTTP ${status})`,
      ),
    };
  }

  return {
    status,
    ok: false,
    reason: reasonForHttpStatus(status),
  };
}

export async function checkLinkHttp(url, options = {}) {
  const cookieHeader = options.cookieHeader ?? "";
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { status: "error", error: "Invalid URL format.", reason: "Invalid URL format." };
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    return {
      status: "skipped",
      reason: `Non-HTTP link (${parsed.protocol}) — verification skipped`,
    };
  }

  let response = null;
  let lastError = null;

  try {
    response = await fetchLink(url, "HEAD", cookieHeader);
  } catch (err) {
    lastError = err instanceof Error ? err.message : "Request failed";
  }

  const needsGet =
    lastError ||
    !response ||
    GET_FALLBACK_STATUSES.has(response.status) ||
    response.status >= 500;

  if (needsGet) {
    try {
      response = await fetchLink(url, "GET", cookieHeader);
      lastError = null;
    } catch (err) {
      if (!response) {
        lastError = err instanceof Error ? err.message : "Request failed";
      }
    }
  }

  if (!response) {
    return {
      status: "unverified",
      reason: unverifiedReason(
        lastError?.includes("timeout")
          ? "Request timed out during automated check"
          : `Could not reach server (${lastError ?? "network error"})`,
      ),
    };
  }

  return classifyResponse(url, response.status);
}

export async function checkAllLinksAuthenticated(links, auth) {
  const { launchBrowser } = await import("./puppeteerUtils.js");
  const { isAuthEnabled, performLogin, getCookieHeader } = await import("./siteAuth.js");

  if (!isAuthEnabled(auth)) {
    throw new Error("Authenticated link check requires login credentials.");
  }

  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await performLogin(page, auth);
    const cookieHeader = await getCookieHeader(page);

    const sorted = [...links].sort((a, b) => a.url.localeCompare(b.url));
    const results = [];

    for (let i = 0; i < sorted.length; i++) {
      const link = sorted[i];
      const checked = await checkLinkHttp(link.url, { cookieHeader });
      results.push({
        url: link.url,
        text: link.text,
        ...checked,
      });

      if (i < sorted.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }

    return results;
  } finally {
    await browser.close();
  }
}
