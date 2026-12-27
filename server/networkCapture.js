import { messageForApiStatus } from "./apiStatusMessages.js";

const MAX_API_CALLS = 40;
const STATIC_EXT = /\.(css|js|mjs|map|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|mp4|webm|mp3|wav|pdf)(\?|$)/i;

/**
 * @param {string} url
 * @param {string} [resourceType]
 * @param {string} [contentType]
 */
export function looksLikeApiRequest(url, resourceType = "", contentType = "") {
  const type = String(resourceType || "").toLowerCase();
  if (type === "xhr" || type === "fetch") return true;

  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("application/json") || ct.includes("application/graphql")) return true;

  try {
    const parsed = new URL(url);
    if (STATIC_EXT.test(parsed.pathname)) return false;
    const path = parsed.pathname.toLowerCase();
    if (
      /\/api(\/|$)/.test(path) ||
      /\/graphql(\/|$)/.test(path) ||
      /\/v\d+(\/|$)/.test(path) ||
      path.endsWith(".json")
    ) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

/**
 * @param {import('puppeteer-core').Page | import('puppeteer').Page} page
 * @param {string} pageUrl
 * @param {Map<string, object>} store method|url -> result
 */
export function attachApiNetworkCapture(page, pageUrl, store) {
  const onResponse = async (response) => {
    try {
      const request = response.request();
      const resourceType = request.resourceType();
      const reqUrl = response.url();
      const method = (request.method() || "GET").toUpperCase();
      const contentType = response.headers()["content-type"] || "";

      if (method === "OPTIONS") return;
      if (!looksLikeApiRequest(reqUrl, resourceType, contentType)) return;

      const key = `${method}|${reqUrl}`;
      if (store.has(key) || store.size >= MAX_API_CALLS) return;

      const status = response.status();
      const timing = response.timing?.() || null;
      const responseTimeMs =
        timing && typeof timing.receiveHeadersEnd === "number" && timing.receiveHeadersEnd >= 0
          ? Math.round(timing.receiveHeadersEnd)
          : null;

      const expectedRule = "HTTP 200–399";
      const passed = status > 0 && status < 400;
      const purpose = describeApiPurpose(method, reqUrl);
      store.set(key, {
        id: `api_${store.size + 1}`,
        name: shortenApiName(method, reqUrl),
        method,
        url: reqUrl,
        purpose,
        passed,
        status: passed ? "pass" : "fail",
        actualStatus: status,
        expectedStatus: 200,
        expectedRule,
        responseTimeMs,
        error: passed ? null : messageForApiStatus(status, { context: "scan" }),
        detail: passed
          ? `Should pass with ${expectedRule}; got ${status}`
          : messageForApiStatus(status, { context: "scan" }),
        pageUrl,
        resourceType,
        contentType: contentType.split(";")[0].trim() || undefined,
        responsePreview: "",
        responseHeaders: {},
      });
    } catch {
      /* ignore individual response errors */
    }
  };

  page.on("response", onResponse);
  return () => {
    try {
      page.off("response", onResponse);
    } catch {
      /* ignore */
    }
  };
}

function shortenApiName(method, url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    const path = parsed.pathname.length > 48 ? `${parsed.pathname.slice(0, 45)}...` : parsed.pathname;
    return `${method} ${host}${path || "/"}`;
  } catch {
    return `${method} API`;
  }
}

/**
 * Explain what an observed API call is typically used for (host + path heuristics).
 * @param {string} method
 * @param {string} url
 */
export function describeApiPurpose(method, url) {
  let host = "";
  let path = "";
  let search = "";
  try {
    const parsed = new URL(url);
    host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    path = parsed.pathname.toLowerCase();
    search = parsed.search.toLowerCase();
  } catch {
    return "Network API request observed during the page scan.";
  }

  const full = `${host}${path}${search}`;

  // Well-known third-party services
  if (/google-analytics\.com|googletagmanager\.com|\/g\/collect|\/j\/collect|google\.com\/ccm/.test(full)) {
    return "Google Analytics / tracking — sends page-view or event analytics data (not your app’s business API).";
  }
  if (/doubleclick\.net|googlesyndication\.com|pagead/.test(full)) {
    return "Google Ads / advertising — loads or reports ad-related tracking.";
  }
  if (/facebook\.com|facebook\.net|fbcdn\.net|graph\.facebook/.test(full)) {
    return "Facebook / Meta — social login, pixel, or social SDK call.";
  }
  if (/hotjar\.com|clarity\.ms|mixpanel\.com|segment\.io|amplitude\.com|sentry\.io|bugsnag\.com/.test(full)) {
    return "Product analytics / monitoring — session or error telemetry for the site.";
  }
  if (/stripe\.com|paypal\.com|braintree|razorpay|paystack/.test(full)) {
    return "Payments — payment provider API for checkout or billing.";
  }
  if (/cloudflare\.com|challenges\.cloudflare|turnstile/.test(full)) {
    return "Cloudflare security — bot check / Turnstile human verification.";
  }
  if (/googleapis\.com|gstatic\.com/.test(full) && /oauth|token|userinfo|openid/.test(full)) {
    return "Google account / OAuth — identity or Google API authentication.";
  }
  if (/accounts\.google\.com|oauth2\.googleapis\.com/.test(full)) {
    return "Google sign-in — authenticating the user with a Google account.";
  }

  // Path-based purpose for the site’s own APIs
  if (/\/(login|signin|sign-in|auth\/login|session)(\/|$|\?)/.test(path)) {
    return method === "POST"
      ? "User login — submits credentials (or session) to sign the user in."
      : "Auth / login page data — loads login or session-related information.";
  }
  if (/\/(logout|signout|sign-out)(\/|$|\?)/.test(path)) {
    return "User logout — ends the current session.";
  }
  if (/\/(register|signup|sign-up)(\/|$|\?)/.test(path)) {
    return "User registration — creates a new account.";
  }
  if (/\/(oauth|auth\/google|auth\/apple|auth\/callback)/.test(path)) {
    return "Social / OAuth authentication — signs the user in with an identity provider.";
  }
  if (/\/(me|profile|account|user)(\/|$|\?)/.test(path) && method === "GET") {
    return "User profile — loads the signed-in user’s account details.";
  }
  if (/\/(password|reset-password|forgot-password)/.test(path)) {
    return "Password reset — starts or completes a password recovery flow.";
  }
  if (/\/(dashboard|home|overview)(\/|$|\?)/.test(path)) {
    return "Dashboard data — loads the main signed-in home/overview content.";
  }
  if (/\/(chat|message|messages|conversation|bot)/.test(path)) {
    return "Chat / messaging — sends or loads chat or chatbot messages.";
  }
  if (/\/(upload|media|file|files|image|images)/.test(path)) {
    return "File / media — uploads or fetches files or images.";
  }
  if (/\/(search|query|suggest|autocomplete)/.test(path)) {
    return "Search — finds content or suggestions matching the user’s query.";
  }
  if (/\/(notif|notification)/.test(path)) {
    return "Notifications — loads or updates user alerts.";
  }
  if (/\/(cart|checkout|order|orders|payment)/.test(path)) {
    return "Commerce — cart, checkout, or order processing.";
  }
  if (/\/(settings|config|preferences)/.test(path)) {
    return "Settings — loads or saves user/app configuration.";
  }
  if (/graphql/.test(path)) {
    return "GraphQL API — fetches or updates app data through a GraphQL endpoint.";
  }
  if (/\/api(\/|$)/.test(path) || /\/v\d+(\/|$)/.test(path)) {
    const resource = path
      .replace(/^\/api(\/v\d+)?\//, "")
      .replace(/^\//, "")
      .split("/")
      .filter(Boolean)
      .slice(0, 3)
      .join(" / ");
    if (method === "GET") {
      return resource
        ? `App API — loads “${resource}” data for the page.`
        : "App API — loads data used by the page (GET).";
    }
    if (method === "POST") {
      return resource
        ? `App API — creates or submits “${resource}” data.`
        : "App API — submits or creates data (POST).";
    }
    if (method === "PUT" || method === "PATCH") {
      return resource
        ? `App API — updates “${resource}” data.`
        : "App API — updates existing data.";
    }
    if (method === "DELETE") {
      return resource
        ? `App API — deletes “${resource}” data.`
        : "App API — deletes data.";
    }
  }

  if (method === "GET") {
    return `Data request — the page fetched information from ${host}.`;
  }
  if (method === "POST") {
    return `Submit request — the page sent data to ${host}.`;
  }
  return `${method} request to ${host} — network call observed during the scan.`;
}

/**
 * @param {Map<string, object>} store
 */
export function apiCallsFromStore(store) {
  return Array.from(store.values());
}

/**
 * Brief page load to collect API-like network calls (for scans that don't full-crawl).
 * @param {string} url
 * @param {{ waitMs?: number, auth?: object }} [options]
 */
export async function discoverApisFromUrl(url, options = {}) {
  const { launchBrowser, newPreparedPage } = await import("./puppeteerUtils.js");
  const { authenticateForScan, isAuthEnabled } = await import("./siteAuth.js");
  const { gotoPage, createConsoleCollector } = await import("./uiCapture.js");

  const waitMs = Math.min(15_000, Math.max(1_500, Number(options.waitMs) || 4_000));
  const store = new Map();
  let browser;
  let detach = null;

  try {
    let page;
    if (isAuthEnabled(options.auth)) {
      const session = await authenticateForScan(options.auth, url, { liveScan: false });
      browser = session.browser;
      page = session.page;
    } else {
      browser = await launchBrowser({ headless: true });
      page = await newPreparedPage(browser);
      const { push } = createConsoleCollector();
      await gotoPage(page, url, push);
    }

    detach = attachApiNetworkCapture(page, url, store);
    await new Promise((r) => setTimeout(r, waitMs));
    await page
      .evaluate(async () => {
        window.scrollBy(0, Math.min(1200, document.body.scrollHeight || 1200));
      })
      .catch(() => {});
    await new Promise((r) => setTimeout(r, 800));

    return apiCallsFromStore(store);
  } catch (err) {
    return [
      {
        id: "api_discover_error",
        name: "API discovery",
        method: "GET",
        url,
        passed: false,
        status: "fail",
        actualStatus: null,
        expectedStatus: 200,
        responseTimeMs: null,
        error: err instanceof Error ? err.message : "API discovery failed",
        pageUrl: url,
        responsePreview: "",
        responseHeaders: {},
      },
    ];
  } finally {
    if (detach) detach();
    if (browser) await browser.close().catch(() => {});
  }
}
