/**
 * Sends a monitoring run alert to a Slack, Discord or generic JSON webhook.
 */
import { appPublicUrl, postWebhook } from "../shared/webhook.js";

function buildText(monitor, run, appUrl) {
  const s = run.summary ?? {};
  const parts = [];
  if (run.status === "error") parts.push(`run failed: ${run.error}`);
  if (s.changed) parts.push(`${s.changed} visual change${s.changed === 1 ? "" : "s"}`);
  if (s.newConsoleErrors) parts.push(`${s.newConsoleErrors} new console error${s.newConsoleErrors === 1 ? "" : "s"}`);
  if (s.newBrokenLinks) parts.push(`${s.newBrokenLinks} new broken link${s.newBrokenLinks === 1 ? "" : "s"}`);
  if (s.errors) parts.push(`${s.errors} page${s.errors === 1 ? "" : "s"} failed to load`);

  const lines = [`AppLens: "${monitor.name}" — ${parts.join(", ") || "all checks passed"}`];
  if (run.ai?.headline) lines.push(`AI: ${run.ai.headline}`);
  if (run.ai?.summary) lines.push(run.ai.summary);
  const top = (run.ai?.findings ?? []).filter((f) => !f.likelyIntentional).slice(0, 3);
  for (const f of top) lines.push(`• [${f.severity}] ${f.title}${f.suggestedFix ? ` — fix: ${f.suggestedFix}` : ""}`);
  if (appUrl) lines.push(`Review: ${appUrl}/monitoring?monitor=${monitor.id}&run=${run.id}`);
  return lines.join("\n");
}

export function shouldAlert(run) {
  if (run.status === "error") return true;
  const s = run.summary ?? {};
  return Boolean(s.changed || s.newConsoleErrors || s.newBrokenLinks || s.errors);
}

export async function sendAlert(monitor, run, { force = false } = {}) {
  const url = monitor.webhookUrl;
  if (!url || (!force && !shouldAlert(run))) return { sent: false };
  const text = buildText(monitor, run, appPublicUrl());
  return postWebhook(url, text, {
    event: "applens.monitor.run",
    monitor: { id: monitor.id, name: monitor.name },
    run: { id: run.id, status: run.status, summary: run.summary, ai: run.ai },
  });
}
