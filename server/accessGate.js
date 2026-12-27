const CHALLENGE_TITLE = [/just a moment/i, /attention required/i, /please wait/i, /checking your browser/i];
const CHALLENGE_BODY = [
  /checking if the site connection is secure/i,
  /needs to review the security/i,
  /enable javascript and cookies/i,
  /cf-browser-verification/i,
  /performance & security by cloudflare/i,
];
const TURNSTILE_SELECTORS = [
  "#cf-turnstile",
  ".cf-turnstile",
  'iframe[src*="turnstile"]',
  'iframe[src*="challenges.cloudflare"]',
  'iframe[title*="Cloudflare" i]',
  'input[name="cf-turnstile-response"]',
];
const FULL_PAGE_CHALLENGE_SELECTORS = [
  "#challenge-running",
  "#challenge-stage",
  'iframe[src*="challenges.cloudflare"]',
  ".ray-id",
];
const VERIFICATION_FAILED = [
  /having trouble/i,
  /verification failed/i,
  /please try again/i,
  /error code 600/i,
  /access denied/i,
  /unable to verify/i,
  /challenge error/i,
  /turnstile.*error/i,
];

export async function isTurnstileSatisfied(page) {
  return page.evaluate(() => {
    const inputs = Array.from(document.querySelectorAll('input[name="cf-turnstile-response"]'));
    for (const input of inputs) {
      const token = (input.value ?? "").trim();
      if (token.length > 20) return true;
    }
    return false;
  });
}

export async function detectAccessGate(page) {
  return page.evaluate(
    ({
      titlePatterns,
      bodyPatterns,
      turnstileSelectors,
      fullPageSelectors,
      failurePatterns,
    }) => {
      function readTurnstileToken() {
        const inputs = Array.from(document.querySelectorAll('input[name="cf-turnstile-response"]'));
        for (const input of inputs) {
          const token = (input.value ?? "").trim();
          if (token.length > 20) return token;
        }
        return "";
      }

      function isLoginFormPage() {
        return !!(
          document.querySelector('input[type="password"]') &&
          (document.querySelector('input[type="email"]') ||
            document.querySelector('input[name="username"]') ||
            document.querySelector('input[name="email"]') ||
            document.querySelector('input[type="text"]'))
        );
      }

      const title = document.title || "";
      const body = document.body?.innerText?.slice(0, 5000) || "";
      const url = location.href;
      const loginForm = isLoginFormPage();
      const turnstileToken = readTurnstileToken();
      const turnstileOk = turnstileToken.length > 20;

      for (const source of failurePatterns) {
        if (new RegExp(source, "i").test(body)) {
          return { blocked: true, reason: "verification-failed", failed: true };
        }
      }

      // Embedded Turnstile on a login form (e.g. Aiyubot) — no cf_clearance cookie; token in hidden field.
      if (loginForm) {
        if (turnstileOk) {
          return { blocked: false, reason: "turnstile-token" };
        }
        const hasTurnstileWidget = turnstileSelectors.some((sel) => document.querySelector(sel));
        if (hasTurnstileWidget) {
          return { blocked: true, reason: "turnstile-pending", failed: false };
        }
        return { blocked: false, reason: "login-form" };
      }

      if (/challenges\.cloudflare\.com/i.test(url)) {
        return { blocked: true, reason: "cloudflare-challenge-url" };
      }

      for (const source of titlePatterns) {
        if (new RegExp(source, "i").test(title)) return { blocked: true, reason: "challenge-title" };
      }

      for (const selector of fullPageSelectors) {
        if (document.querySelector(selector)) return { blocked: true, reason: "challenge-dom" };
      }

      if (turnstileOk) {
        return { blocked: false, reason: "turnstile-token" };
      }

      for (const selector of turnstileSelectors) {
        if (document.querySelector(selector)) {
          return { blocked: true, reason: "turnstile-pending" };
        }
      }

      let bodyHits = 0;
      for (const source of bodyPatterns) {
        if (new RegExp(source, "i").test(body)) bodyHits += 1;
      }
      if (bodyHits >= 2 || (bodyHits >= 1 && body.length < 600)) {
        return { blocked: true, reason: "challenge-text" };
      }

      return { blocked: false };
    },
    {
      titlePatterns: CHALLENGE_TITLE.map((p) => p.source),
      bodyPatterns: CHALLENGE_BODY.map((p) => p.source),
      failurePatterns: VERIFICATION_FAILED.map((p) => p.source),
      turnstileSelectors: TURNSTILE_SELECTORS,
      fullPageSelectors: FULL_PAGE_CHALLENGE_SELECTORS,
    },
  );
}

/**
 * Wait for Cloudflare / Turnstile verification to complete.
 * Embedded Turnstile (login widget) uses a hidden token — not cf_clearance cookie.
 */
export async function waitForAccessGate(page, options = {}) {
  const {
    liveScan = false,
    onStep,
    shouldCancel,
    timeoutMs = liveScan ? 600000 : 180000,
    allowManual = liveScan,
  } = options;

  const initial = await detectAccessGate(page);
  if (!initial.blocked) return { passed: true };

  if (!allowManual) {
    throw new Error(
      'Human verification detected (Cloudflare). Enable "Show browser during scan" in Project settings, complete the check in Chrome, then scan again.',
    );
  }

  const isTurnstilePending = initial.reason === "turnstile-pending";
  onStep?.(
    isTurnstilePending
      ? "Cloudflare Turnstile detected on the login page. Wait for it to show Success (often automatic), or click the checkbox once in Chrome. No cf_clearance cookie is needed — AppLens continues when verification completes."
      : "Cloudflare check detected. In the Chrome window: click the checkbox once, wait for it to finish (do not click repeatedly). AppLens will continue automatically when verification completes.",
  );

  let failureAnnounced = false;
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    if (shouldCancel?.()) throw new Error("Scan cancelled by user.");

    if (await isTurnstileSatisfied(page)) {
      onStep?.("Turnstile verification complete — continuing.");
      await page.waitForNetworkIdle({ idleTime: 400, timeout: 5000 }).catch(() => {});
      return { passed: true };
    }

    const gate = await detectAccessGate(page);

    if (gate.failed && !failureAnnounced) {
      failureAnnounced = true;
      onStep?.(
        "Cloudflare rejected this browser. Enable Manual sign-in in Project settings, refresh Chrome (Cmd+R), wait for Turnstile Success, sign in, then click Continue scan.",
      );
    }

    if (!gate.blocked) {
      await page.waitForNetworkIdle({ idleTime: 400, timeout: 8000 }).catch(() => {});
      return { passed: true };
    }

    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  throw new Error(
    "Human verification was not completed in time. Enable Manual sign-in in Project settings, complete Turnstile in Chrome, sign in, then click Continue scan.",
  );
}
