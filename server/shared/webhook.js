/**
 * Posts a message to a Slack, Discord or generic JSON webhook.
 */
export function appPublicUrl() {
  return (process.env.APP_PUBLIC_URL || "http://localhost:5173").replace(/\/+$/, "");
}

export async function postWebhook(url, text, extra = {}) {
  if (!url) return { sent: false };
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return { sent: false, error: "Invalid webhook URL." };
  }
  const payload = host.endsWith("slack.com")
    ? { text }
    : host.endsWith("discord.com") || host.endsWith("discordapp.com")
      ? { content: text.slice(0, 1990) }
      : { text, ...extra };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    return res.ok ? { sent: true } : { sent: false, error: `Webhook responded ${res.status}` };
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : "Webhook failed" };
  }
}

/** Swap a URL's origin for another base (used for preview deployments in CI). */
export function rebaseUrl(url, baseUrl) {
  if (!baseUrl) return url;
  try {
    const original = new URL(url);
    const base = new URL(baseUrl);
    const basePath = base.pathname.replace(/\/+$/, "");
    return `${base.origin}${basePath}${original.pathname}${original.search}${original.hash}`;
  } catch {
    return url;
  }
}
