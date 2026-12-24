/**
 * Project health score (0-100) from monitoring runs and plain-English test runs,
 * plus a daily history for the trend chart.
 */
import { listMonitors, listRuns as listMonitorRuns } from "../monitoring/store.js";
import { listRuns as listTestRuns, listTests } from "../nlTests/store.js";

const DAY = 86_400_000;

export const WEIGHTS = {
  tests: 35,
  visual: 25,
  availability: 15,
  links: 15,
  console: 10,
};

/** Latest finished run per entity, as of `asOf` (ms). */
function latestBefore(runs, asOf) {
  return runs.find((r) => r.status !== "running" && new Date(r.finishedAt ?? r.startedAt).getTime() <= asOf) ?? null;
}

function componentsAt(monitorRuns, testRuns, asOf) {
  const c = {};
  const tests = testRuns.map((runs) => latestBefore(runs, asOf)).filter(Boolean);
  if (tests.length) {
    const passed = tests.filter((r) => r.status === "passed").length;
    c.tests = { score: passed / tests.length, detail: `${passed}/${tests.length} tests passing` };
  }

  const results = monitorRuns
    .map((runs) => latestBefore(runs, asOf))
    .filter(Boolean)
    .flatMap((r) => r.results ?? []);
  if (results.length) {
    const compared = results.filter((r) => r.status !== "error");
    const visualOk = compared.filter((r) => r.status !== "changed" || r.review === "approved").length;
    if (compared.length) {
      c.visual = { score: visualOk / compared.length, detail: `${visualOk}/${compared.length} screens match their baseline` };
    }
    const loaded = results.filter((r) => r.status !== "error").length;
    c.availability = { score: loaded / results.length, detail: `${loaded}/${results.length} pages loaded` };
    const broken = new Set(results.flatMap((r) => (r.brokenLinks ?? []).map((l) => l.url))).size;
    c.links = { score: 1 / (1 + broken / 3), detail: broken ? `${broken} broken link${broken === 1 ? "" : "s"}` : "No broken links" };
    const errors = new Set(results.flatMap((r) => r.consoleErrors ?? [])).size;
    c.console = { score: 1 / (1 + errors / 5), detail: errors ? `${errors} console error${errors === 1 ? "" : "s"}` : "No console errors" };
  }
  return c;
}

export function scoreFrom(components, weights = WEIGHTS) {
  let total = 0;
  let weight = 0;
  for (const [key, comp] of Object.entries(components)) {
    const w = weights[key] ?? 0;
    if (!w || comp == null) continue;
    total += comp.score * w;
    weight += w;
  }
  return weight ? Math.round((total / weight) * 100) : null;
}

const localDate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export async function healthSummary(userId, days = 14) {
  const [monitors, tests] = await Promise.all([listMonitors(userId), listTests(userId)]);
  const [monitorRuns, testRuns] = await Promise.all([
    Promise.all(monitors.map((m) => listMonitorRuns(m.id))),
    Promise.all(tests.map((t) => listTestRuns(t.id))),
  ]);

  const now = Date.now();
  const components = componentsAt(monitorRuns, testRuns, now);
  const history = [];
  for (let i = days - 1; i >= 0; i--) {
    const end = new Date(now - i * DAY);
    end.setHours(23, 59, 59, 999);
    const asOf = Math.min(end.getTime(), now);
    const score = scoreFrom(componentsAt(monitorRuns, testRuns, asOf));
    history.push({ date: localDate(end), score });
  }

  const failingTests = tests
    .map((t, i) => ({ t, run: latestBefore(testRuns[i], now) }))
    .filter(({ run }) => run && run.status !== "passed")
    .map(({ t, run }) => ({ id: t.id, name: t.name, runId: run.id }));
  const changedMonitors = monitors
    .map((m, i) => ({ m, run: latestBefore(monitorRuns[i], now) }))
    .filter(({ run }) => run && run.status !== "passed")
    .map(({ m, run }) => ({ id: m.id, name: m.name, runId: run.id }));

  return {
    score: scoreFrom(components),
    weights: WEIGHTS,
    components,
    history,
    counts: { monitors: monitors.length, tests: tests.length },
    attention: { failingTests, changedMonitors },
  };
}
