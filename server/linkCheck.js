const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 AppLens/1.0";

const CHECK_TIMEOUT_MS = 8000;
const LINK_CHECK_CONCURRENCY = 10;
const MAX_LINKS_TO_CHECK = 60;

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

async function fetchLink(url, method, cookieHeader = "", timeoutMs = CHECK_TIMEOUT_MS) {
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
    signal: AbortSignal.timeout(timeoutMs),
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
  const timeoutMs = options.timeoutMs ?? CHECK_TIMEOUT_MS;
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
    response = await fetchLink(url, "HEAD", cookieHeader, timeoutMs);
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
      response = await fetchLink(url, "GET", cookieHeader, timeoutMs);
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

async function mapPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function run() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(items[index], index);
    }
  }

  const poolSize = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: poolSize }, () => run()));
  return results;
}

/**
 * Fast link check after crawl — uses cookies from the scan session when provided.
 * Does NOT open Chrome again (that was causing long waits after automation finished).
 */
export async function checkAllLinksAuthenticated(links, auth, options = {}) {
  const cookieHeader = typeof options.cookieHeader === "string" ? options.cookieHeader : "";
  const onProgress = options.onProgress;

  const sorted = [...links]
    .filter((link) => link?.url)
    .sort((a, b) => String(a.url).localeCompare(String(b.url)))
    .slice(0, MAX_LINKS_TO_CHECK);

  let completed = 0;
  const results = await mapPool(sorted, LINK_CHECK_CONCURRENCY, async (link) => {
    const checked = await checkLinkHttp(link.url, { cookieHeader });
    completed += 1;
    onProgress?.(completed, sorted.length);
    return {
      url: link.url,
      text: link.text,
      ...checked,
    };
  });

  return results;
}
