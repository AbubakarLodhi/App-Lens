/**
 * Runs plain-English tests in headless Chromium (Playwright) as background jobs.
 */
import path from "path";
import { closePage, gotoSettled, launchChromium, newDevicePage, waitForNetworkQuiet } from "../browser/playwright.js";
import { acquireLock, defineJob, useRedis } from "../queue/jobs.js";
import { attachConsoleListeners, createConsoleCollector } from "../uiCapture.js";
import { aiProvider, askClaude } from "../ai/claude.js";
import { planSteps } from "./planner.js";
import { collectCandidates, describeCandidates, resolveTarget } from "./resolver.js";
import {
  createRun,
  failStaleRuns,
  getRun,
  getTest,
  imageFile,
  latestRun,
  listRuns,
  listTests,
  saveImage,
  updateRun,
  updateTest,
} from "./store.js";
import { appPublicUrl, postWebhook, rebaseUrl } from "../shared/webhook.js";
import { recordCheck } from "../status/store.js";

const STEP_TIMEOUT_MS = 30_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const testJob = defineJob("nl-test-runs", async ({ testId, runId }) => {
  try {
    await executeRun(testId, runId);
  } catch (err) {
    await updateRun(runId, {
      status: "error",
      error: err instanceof Error ? err.message : String(err),
      finishedAt: new Date().toISOString(),
    });
  }
});

/** Busy while the latest run is still running (works across processes). */
export async function isTestBusy(testId) {
  return (await latestRun(testId))?.status === "running";
}

export async function enqueueTestRun(testId, trigger = "manual", { baseUrl = null, batchId = null } = {}) {
  const test = await getTest(testId);
  if (!test) throw new Error("Test not found.");
  if (await isTestBusy(testId)) throw new Error("This test is already running.");
  if (!test.steps.length && !test.instructions.trim()) throw new Error("Write some instructions first.");
  const run = await createRun(test, trigger, { baseUrl, batchId });
  try {
    await testJob.enqueue({ testId, runId: run.id });
  } catch (err) {
    await updateRun(run.id, { status: "error", error: `Could not queue the run: ${err.message}`, finishedAt: new Date().toISOString() });
    throw err;
  }
  return run;
}

function substitute(text, variables) {
  return String(text ?? "").replace(/\{\{\s*([\w-]+)\s*\}\}/g, (m, name) =>
    Object.prototype.hasOwnProperty.call(variables, name) ? variables[name] : m,
  );
}

function isSecretName(name) {
  return /pass|secret|token|key|pin|otp/i.test(name);
}

/** Text safe to store and show: secret variables are masked. */
function displayValue(raw, variables) {
  return String(raw ?? "").replace(/\{\{\s*([\w-]+)\s*\}\}/g, (m, name) =>
    isSecretName(name) ? "••••••" : Object.prototype.hasOwnProperty.call(variables, name) ? variables[name] : m,
  );
}

function maskSecrets(text, variables) {
  let out = String(text ?? "");
  for (const [k, v] of Object.entries(variables)) {
    if (isSecretName(k) && v && v.length >= 3) out = out.split(v).join("••••••");
  }
  return out;
}

async function settle(page) {
  await sleep(300);
  await waitForNetworkQuiet(page, { idleMs: 400, timeoutMs: 6000 });
}

async function pageText(page) {
  return page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
}

async function waitUntil(fn, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn().catch(() => false)) return true;
    await sleep(300);
  }
  return false;
}

async function performStep(page, step, ctx) {
  const value = substitute(step.value, ctx.variables);
  const target = substitute(step.target, ctx.variables);
  const resolved = { via: null, matched: null, reason: null, fingerprint: null };
  const resolve = async (opts = {}) => {
    const r = await resolveTarget(page, { ...step, target }, { cache: step.cache, allowAi: ctx.aiHealing, ...opts });
    if (!r.handle) throw new Error(`Element for "${target}" disappeared before it could be used.`);
    Object.assign(resolved, {
      via: r.via,
      reason: r.reason ?? null,
      fingerprint: r.fingerprint,
      matched: r.candidate
        ? {
            tag: r.candidate.tag,
            text: ["input", "select", "textarea"].includes(r.candidate.tag)
              ? r.candidate.label || r.candidate.placeholder || r.candidate.ariaLabel || r.candidate.name
              : r.candidate.text || r.candidate.label || r.candidate.ariaLabel || r.candidate.placeholder,
          }
        : null,
    });
    await r.handle.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" })).catch(() => {});
    return r.handle;
  };

  switch (step.action) {
    case "goto": {
      const url = new URL(value || "/", ctx.startUrl).toString();
      await gotoSettled(page, url);
      break;
    }
    case "click": {
      const h = await resolve();
      await h.click({ delay: 20 });
      await settle(page);
      break;
    }
    case "hover": {
      const h = await resolve();
      await h.hover();
      await sleep(400);
      break;
    }
    case "fill": {
      const h = await resolve();
      await h.click({ clickCount: 3 }).catch(() => h.focus());
      await h.evaluate((el) => {
        if ("value" in el) {
          el.value = "";
          el.dispatchEvent(new Event("input", { bubbles: true }));
        } else if (el.isContentEditable) {
          el.textContent = "";
        }
      });
      await h.type(value, { delay: 15 });
      break;
    }
    case "select": {
      const h = await resolve();
      const picked = await h.evaluate((el, want) => {
        if (!(el instanceof HTMLSelectElement)) return null;
        const w = want.trim().toLowerCase();
        const opt = [...el.options].find((o) => o.text.trim().toLowerCase() === w || o.value.toLowerCase() === w)
          ?? [...el.options].find((o) => o.text.toLowerCase().includes(w));
        if (!opt) return null;
        el.value = opt.value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return opt.text;
      }, value);
      if (!picked) throw new Error(`Option "${value}" not found in "${target}".`);
      await settle(page);
      break;
    }
    case "check":
    case "uncheck": {
      const h = await resolve();
      const want = step.action === "check";
      const state = await h.evaluate((el) => {
        const input = el instanceof HTMLInputElement ? el : el.control ?? el.querySelector?.("input[type=checkbox],input[type=radio]");
        if (input) return input.checked;
        const aria = el.getAttribute("aria-checked");
        return aria == null ? null : aria === "true";
      });
      if (state !== want) await h.click();
      await sleep(200);
      break;
    }
    case "press":
      await page.keyboard.press(value || "Enter");
      await settle(page);
      break;
    case "scroll":
      if (target) await resolve({ includeText: true });
      else await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await sleep(500);
      break;
    case "wait":
      await sleep(Math.min(30000, Math.max(0, Number(value) || 1000)));
      break;
    case "waitForText": {
      const want = value.toLowerCase();
      const ok = await waitUntil(async () => (await pageText(page)).toLowerCase().includes(want), 15000);
      if (!ok) throw new Error(`Text "${value}" did not appear within 15 seconds.`);
      break;
    }
    case "assertText": {
      const want = value.toLowerCase();
      const ok = await waitUntil(async () => (await pageText(page)).toLowerCase().includes(want), 5000);
      if (!ok) throw new Error(`Expected the page to show "${value}", but it doesn't.`);
      break;
    }
    case "assertNotText": {
      await sleep(500);
      if ((await pageText(page)).toLowerCase().includes(value.toLowerCase())) {
        throw new Error(`Expected the page NOT to show "${value}", but it does.`);
      }
      break;
    }
    case "assertVisible": {
      const ok = await waitUntil(async () => {
        await resolve({ includeText: true, allowAi: false });
        return true;
      }, 5000);
      if (!ok) await resolve({ includeText: true });
      break;
    }
    case "assertUrl": {
      const ok = await waitUntil(async () => page.url().toLowerCase().includes(value.toLowerCase()), 5000);
      if (!ok) throw new Error(`Expected the URL to contain "${value}", but it is ${page.url()}.`);
      break;
    }
    case "assertTitle": {
      const title = await page.title();
      if (!title.toLowerCase().includes(value.toLowerCase())) {
        throw new Error(`Expected the title to contain "${value}", but it is "${title}".`);
      }
      break;
    }
    default:
      throw new Error(`Unknown action "${step.action}".`);
  }
  return resolved;
}

function withTimeout(promise, ms) {
  let t;
  return Promise.race([
    promise.finally(() => clearTimeout(t)),
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`Step timed out after ${ms / 1000}s.`)), ms); }),
  ]);
}

const ANALYSIS_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["app_bug", "test_issue", "flaky", "unknown"] },
    explanation: { type: "string", description: "2-3 plain sentences on why the step failed." },
    suggestedFix: { type: "string", description: "What to change in the app or in the test instructions." },
    rewrittenStep: { type: "string", description: "A better plain-English line for the failing step, if the test wording is the problem; else empty." },
  },
  required: ["verdict", "explanation", "suggestedFix", "rewrittenStep"],
};

async function analyzeFailure({ test, steps, failed, screenshotPath, elementsText, consoleErrors }) {
  return askClaude({
    system:
      "You review failed browser tests written in plain English. Decide whether the failure is a real bug in the website (app_bug), " +
      "a problem with how the test was written (test_issue), timing/flakiness (flaky) or unknown. Be concrete and brief.",
    prompt: [
      `Test "${test.name}" starting at ${test.startUrl}`,
      "Steps and results:",
      ...steps.map((s) => `${s.index + 1}. [${s.status}] ${s.action} target="${s.target}" value="${s.value}"${s.error ? ` -> ${s.error}` : ""}`),
      "",
      `Failing step ${failed.index + 1}: ${failed.error}`,
      `Page URL at failure: ${failed.url}`,
      consoleErrors.length ? `Console errors: ${JSON.stringify(consoleErrors.slice(0, 10))}` : "",
      "",
      "Interactive elements on the page at failure:",
      elementsText,
    ].join("\n"),
    schema: ANALYSIS_SCHEMA,
    images: screenshotPath ? [{ label: "Screenshot at the failing step", path: screenshotPath }] : [],
    cwd: screenshotPath ? path.dirname(screenshotPath) : undefined,
    timeoutMs: 120_000,
  });
}

async function executeRun(testId, runId) {
  let test = await getTest(testId);
  if (!test) throw new Error("Test was deleted.");
  const variables = test.variables ?? {};
  const baseUrl = (await getRun(runId))?.baseUrl ?? null;
  const startUrl = rebaseUrl(test.startUrl, baseUrl);

  // Plan when there are no steps or the instructions changed since planning.
  if (!test.steps.length || test.plannedFrom !== test.instructions) {
    await updateRun(runId, { message: "Turning your instructions into steps…" });
    const plan = await planSteps({ instructions: test.instructions, startUrl: test.startUrl });
    if (!plan.steps.length) throw new Error(plan.notes || "No runnable steps found in the instructions.");
    test = await updateTest(testId, () => ({
      steps: plan.steps,
      plannedFrom: test.instructions,
      planner: plan.planner,
      planNotes: [plan.warning, plan.notes].filter(Boolean).join(" "),
    }));
    await updateRun(runId, { planner: plan.planner, planWarning: plan.warning ?? null });
  } else {
    await updateRun(runId, { planner: test.planner });
  }

  const results = test.steps.map((s, index) => ({
    index,
    action: s.action,
    target: displayValue(s.target, variables),
    value: displayValue(s.value, variables),
    description: s.description,
    status: "pending",
    error: null,
    durationMs: 0,
    screenshot: null,
    via: null,
    matched: null,
    healReason: null,
    url: null,
  }));
  await updateRun(runId, { steps: results, message: "Opening browser…" });

  const { consoleEntries, push } = createConsoleCollector();
  const browser = await launchChromium();
  const newCache = {};
  let failed = null;
  let elementsAtFailure = "";

  try {
    const page = await newDevicePage(browser, test.viewport);
    attachConsoleListeners(page, startUrl, push);
    page.on("dialog", (d) => d.accept().catch(() => {}));

    await updateRun(runId, { message: `Opening ${startUrl}` });
    await gotoSettled(page, startUrl);
    await sleep(500);

    for (const r of results) {
      const step = test.steps[r.index];
      if (failed) {
        r.status = "skipped";
        continue;
      }
      r.status = "running";
      await updateRun(runId, { steps: results, message: `Step ${r.index + 1}: ${r.description || `${r.action} ${r.target}`}` });
      const started = Date.now();
      try {
        const info = await withTimeout(
          performStep(page, step, { variables, startUrl, aiHealing: test.aiHealing }),
          STEP_TIMEOUT_MS,
        );
        r.status = "pass";
        r.via = info.via;
        r.matched = info.matched ? { ...info.matched, text: maskSecrets(info.matched.text, variables) } : null;
        r.healReason = info.reason;
        if (info.fingerprint) newCache[r.index] = info.fingerprint;
      } catch (err) {
        r.status = "fail";
        r.error = maskSecrets(err instanceof Error ? err.message : String(err), variables);
        failed = r;
      }
      r.durationMs = Date.now() - started;
      r.url = page.url();
      const file = `run-${runId}-${r.index}.jpg`;
      try {
        r.screenshot = await saveImage(testId, file, await page.screenshot({ type: "jpeg", quality: 70 }));
      } catch {
        // page may be mid-navigation; skip the screenshot
      }
      if (failed === r) {
        elementsAtFailure = describeCandidates(await collectCandidates(page).catch(() => []), 80);
      }
      await updateRun(runId, { steps: results });
    }
    await closePage(page);
  } finally {
    await browser.close().catch(() => {});
  }

  // Remember element fingerprints from steps that passed, for faster, stable re-runs.
  if (Object.keys(newCache).length) {
    await updateTest(testId, (t) => ({
      steps: t.steps.map((s, i) => (newCache[i] ? { ...s, cache: newCache[i] } : s)),
    }));
  }

  const consoleErrors = consoleEntries
    .filter((e) => e.level === "error")
    .map((e) => maskSecrets(e.message, variables))
    .slice(0, 30);
  await updateRun(runId, {
    steps: results,
    consoleErrors,
    message: failed && aiProvider() !== "off" ? "Claude is analysing the failure…" : "Done",
  });

  let analysis = null;
  if (failed && aiProvider() !== "off") {
    try {
      const shot = failed.screenshot ? await imageFile(testId, failed.screenshot) : null;
      analysis = await analyzeFailure({
        test,
        steps: results,
        failed,
        screenshotPath: shot,
        elementsText: maskSecrets(elementsAtFailure, variables),
        consoleErrors,
      });
    } catch (err) {
      analysis = { error: err instanceof Error ? err.message : String(err) };
    }
  }

  const finalRun = await updateRun(runId, {
    status: failed ? "failed" : "passed",
    analysis,
    message: "Done",
    finishedAt: new Date().toISOString(),
  });
  if (!baseUrl) await recordCheck("test", testId, failed ? "degraded" : "up");
  const alert = await sendTestAlert((await getTest(testId)) ?? test, finalRun);
  if (alert.sent || alert.error) await updateRun(runId, { alert });
}

/** Alert on failures, and once when a failing test recovers. */
export async function sendTestAlert(test, run, { force = false } = {}) {
  if (!test.webhookUrl) return { sent: false };
  const previous = (await listRuns(test.id)).find((r) => r.id !== run.id && r.status !== "running");
  const recovered = run.status === "passed" && previous && previous.status !== "passed";
  if (!force && run.status === "passed" && !recovered) return { sent: false };

  const failedStep = run.steps?.find((s) => s.status === "fail");
  const lines = [
    run.status === "passed"
      ? `AppLens: test "${test.name}" is passing again ✅`
      : `AppLens: test "${test.name}" ${run.status === "error" ? "could not run" : "failed"} ❌`,
  ];
  if (failedStep) lines.push(`Step ${failedStep.index + 1} (${failedStep.description || failedStep.action}): ${failedStep.error}`);
  if (run.error) lines.push(run.error);
  if (run.analysis?.explanation) lines.push(`Claude: ${run.analysis.explanation}`);
  if (run.analysis?.suggestedFix) lines.push(`Fix: ${run.analysis.suggestedFix}`);
  if (run.baseUrl) lines.push(`Preview: ${run.baseUrl}`);
  lines.push(`Review: ${appPublicUrl()}/plain-tests?test=${test.id}&run=${run.id}`);
  return postWebhook(test.webhookUrl, lines.join("\n"), {
    event: "applens.test.run",
    test: { id: test.id, name: test.name },
    run: { id: run.id, status: run.status, trigger: run.trigger, failedStep: failedStep ?? null },
  });
}

let schedulerTimer = null;

/** Starts this process's job worker (if it runs jobs) and the lock-guarded scheduler tick. */
export function startNlTests() {
  if (schedulerTimer) return;
  testJob.startWorker();
  if (!useRedis()) failStaleRuns({ all: true }).catch((err) => console.error("[nl-tests]", err.message));
  const tick = async () => {
    if (!(await acquireLock("nl-test-scheduler", 50_000))) return;
    if (useRedis()) await failStaleRuns();
    const now = Date.now();
    for (const t of await listTests()) {
      if (!t.schedule || t.schedule === "manual" || !t.nextRunAt) continue;
      if (new Date(t.nextRunAt).getTime() > now || (await isTestBusy(t.id))) continue;
      try {
        await enqueueTestRun(t.id, "schedule");
      } catch (err) {
        console.error(`[nl-tests] scheduled run failed to start for ${t.name}:`, err.message);
      }
    }
  };
  const safeTick = () => tick().catch((err) => console.error("[nl-tests] scheduler:", err.message));
  schedulerTimer = setInterval(safeTick, 60_000);
  schedulerTimer.unref?.();
  setTimeout(safeTick, 7_000).unref?.();
}

export { getRun };
