import { Router } from "express";
import { verifyToken } from "../auth.js";
import * as monitorStore from "../monitoring/store.js";
import * as testStore from "../nlTests/store.js";
import { enqueueRun } from "../monitoring/runner.js";
import { enqueueTestRun } from "../nlTests/executor.js";
import { createShare, deleteShare } from "../shares/store.js";
import { appPublicUrl } from "../shared/webhook.js";
import { createBatch, createToken, deleteToken, getBatch, listTokens, updateBatch, verifyCiToken } from "../ci/store.js";

const router = Router();

function bearer(req) {
  const header = req.headers.authorization ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : null;
}

function userIdFrom(req) {
  const t = bearer(req);
  return t && !t.startsWith("alci_") ? verifyToken(t)?.sub ?? null : null;
}

const bad = (res, err, code = 400) =>
  res.status(code).json({ error: err instanceof Error ? err.message : String(err) });

/* ---------- Token management (signed-in users) ---------- */

router.get("/ci/tokens", async (req, res) => {
  res.json({ tokens: await listTokens(userIdFrom(req)) });
});

router.post("/ci/tokens", async (req, res) => {
  const { token, plain } = await createToken(req.body?.name, userIdFrom(req));
  res.status(201).json({ token, secret: plain });
});

router.delete("/ci/tokens/:id", async (req, res) => {
  if (!(await deleteToken(req.params.id, userIdFrom(req)))) return bad(res, "Token not found.", 404);
  res.json({ ok: true });
});

/* ---------- CI runs (CI token) ---------- */

async function requireCi(req, res) {
  const token = await verifyCiToken(bearer(req));
  if (!token) {
    bad(res, "Missing or invalid CI token. Send 'Authorization: Bearer alci_…'.", 401);
    return null;
  }
  return token;
}

function pick(list, wanted) {
  if (wanted === "all" || wanted === undefined) return list;
  const ids = new Set(Array.isArray(wanted) ? wanted : String(wanted).split(","));
  return list.filter((x) => ids.has(x.id) || ids.has(x.name));
}

/**
 * Start a batch. Body: { monitors?: "all"|ids|names, tests?: "all"|ids|names, baseUrl?, repo?, sha?, pr?, ref? }
 * Defaults to all monitors and tests owned by the token's user.
 */
router.post("/ci/runs", async (req, res) => {
  const token = await requireCi(req, res);
  if (!token) return;
  const body = req.body ?? {};
  const baseUrl = typeof body.baseUrl === "string" && /^https?:\/\//.test(body.baseUrl) ? body.baseUrl : null;
  const monitors = body.monitors === "none" ? [] : pick(await monitorStore.listMonitors(token.userId), body.monitors);
  const tests = body.tests === "none" ? [] : pick(await testStore.listTests(token.userId), body.tests);
  if (!monitors.length && !tests.length) return bad(res, "No monitors or tests matched. Create some in AppLens first.");

  const items = [];
  const errors = [];
  for (const m of monitors) {
    try {
      const run = await enqueueRun(m.id, "ci", { baseUrl });
      items.push({ kind: "monitor", id: m.id, name: m.name, runId: run.id });
    } catch (err) {
      errors.push(`${m.name}: ${err.message}`);
    }
  }
  for (const t of tests) {
    try {
      const run = await enqueueTestRun(t.id, "ci", { baseUrl });
      items.push({ kind: "test", id: t.id, name: t.name, runId: run.id });
    } catch (err) {
      errors.push(`${t.name}: ${err.message}`);
    }
  }
  const batch = await createBatch({
    tokenId: token.id,
    userId: token.userId,
    baseUrl,
    repo: String(body.repo ?? "").slice(0, 200),
    sha: String(body.sha ?? "").slice(0, 64),
    pr: body.pr ? String(body.pr).slice(0, 20) : null,
    ref: String(body.ref ?? "").slice(0, 200),
    items,
    startErrors: errors,
    finishedAt: null,
  });
  res.status(202).json({ batchId: batch.id, items: items.length, startErrors: errors });
});

async function itemState(item) {
  const run = item.kind === "monitor" ? await monitorStore.getRun(item.runId) : await testStore.getRun(item.runId);
  if (!run) return { ...item, status: "error", detail: "Run was removed." };
  let detail = "";
  if (item.kind === "monitor" && run.summary) {
    const s = run.summary;
    const bits = [];
    if (s.changed) bits.push(`${s.changed} visual change${s.changed === 1 ? "" : "s"}`);
    if (s.newConsoleErrors) bits.push(`${s.newConsoleErrors} new console error${s.newConsoleErrors === 1 ? "" : "s"}`);
    if (s.newBrokenLinks) bits.push(`${s.newBrokenLinks} new broken link${s.newBrokenLinks === 1 ? "" : "s"}`);
    if (s.errors) bits.push(`${s.errors} page${s.errors === 1 ? "" : "s"} failed`);
    detail = bits.join(", ") || `${s.total} screen${s.total === 1 ? "" : "s"} match`;
    if (run.ai?.headline) detail += ` — ${run.ai.headline}`;
  } else if (item.kind === "test") {
    const steps = run.steps ?? [];
    const failed = steps.find((s) => s.status === "fail");
    detail = failed
      ? `Step ${failed.index + 1} failed: ${failed.error}`
      : `${steps.filter((s) => s.status === "pass").length}/${steps.length} steps passed`;
  }
  if (run.error) detail = run.error;
  return { ...item, status: run.status, detail };
}

function markdown(batch, states) {
  const icon = { passed: "✅", failed: "❌", error: "⚠️", running: "⏳" };
  const failed = states.filter((s) => s.status === "failed" || s.status === "error").length;
  const lines = [
    "<!-- applens-ci -->",
    `### AppLens checks — ${failed ? `${failed} problem${failed === 1 ? "" : "s"} found` : "all passed"}`,
    batch.baseUrl ? `Tested preview: ${batch.baseUrl}` : "Tested the configured URLs.",
    "",
    "| | Check | Result | Report |",
    "|---|---|---|---|",
    ...states.map((s) => {
      const report = s.shareToken ? `[View](${appPublicUrl()}/share/${s.shareToken})` : "";
      const detail = String(s.detail || "").replace(/\|/g, "\\|").replace(/\n/g, " ").slice(0, 220);
      return `| ${icon[s.status] ?? "•"} | ${s.kind === "monitor" ? "Visual" : "Test"}: ${s.name} | ${detail} | ${report} |`;
    }),
  ];
  if (batch.startErrors?.length) lines.push("", `Not started: ${batch.startErrors.join("; ")}`);
  return lines.join("\n");
}

router.get("/ci/runs/:batchId", async (req, res) => {
  const token = await requireCi(req, res);
  if (!token) return;
  let batch = await getBatch(req.params.batchId);
  if (!batch || batch.tokenId !== token.id) return bad(res, "Batch not found.", 404);

  let states = await Promise.all(batch.items.map(itemState));
  const running = states.some((s) => s.status === "running");

  // When everything finished, create public report links once (30 days) for PR readers.
  if (!running && !batch.finishedAt) {
    const items = [];
    for (const item of batch.items) {
      const exists = item.kind === "monitor" ? await monitorStore.getRun(item.runId) : await testStore.getRun(item.runId);
      if (!exists) {
        items.push(item);
        continue;
      }
      const share = await createShare({
        type: item.kind === "monitor" ? "monitor-run" : "test-run",
        runId: item.runId,
        userId: batch.userId,
        expiresInDays: 30,
      });
      items.push({ ...item, shareToken: share.token });
    }
    // Only the first poll that sees the batch finished stores the links.
    let won = false;
    batch = await updateBatch(batch.id, (cur) => {
      if (cur.finishedAt) return {};
      won = true;
      return { items, finishedAt: new Date().toISOString() };
    });
    if (!won) {
      // Another poll already finished it; drop our extra share links.
      for (const it of items) if (it.shareToken) await deleteShare(it.shareToken);
    }
    states = await Promise.all(batch.items.map(itemState));
  }

  const failed = states.filter((s) => s.status === "failed" || s.status === "error").length;
  res.json({
    batchId: batch.id,
    status: running ? "running" : failed ? "failed" : "passed",
    done: states.filter((s) => s.status !== "running").length,
    total: states.length,
    items: states,
    markdown: markdown(batch, states),
  });
});

/** GitHub Actions workflow template. */
router.get("/ci/workflow", (_req, res) => {
  res.type("text/yaml").send(WORKFLOW);
});

export const WORKFLOW = `# .github/workflows/applens.yml
# Runs your AppLens monitors and plain-English tests on every pull request
# (or against the preview URL after a successful deployment) and comments the results on the PR.
#
# Repository secrets needed:
#   APPLENS_URL    e.g. https://your-applens-api.up.railway.app
#   APPLENS_TOKEN  a CI token from AppLens > Integrations
name: AppLens checks

on:
  pull_request:
  deployment_status:

permissions:
  contents: read
  pull-requests: write
  issues: write

jobs:
  applens:
    if: github.event_name == 'pull_request' || github.event.deployment_status.state == 'success'
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - name: Run AppLens
        id: applens
        env:
          APPLENS_URL: \${{ secrets.APPLENS_URL }}
          APPLENS_TOKEN: \${{ secrets.APPLENS_TOKEN }}
          PREVIEW_URL: \${{ github.event.deployment_status.environment_url }}
          SHA: \${{ github.event.pull_request.head.sha || github.sha }}
          PR: \${{ github.event.pull_request.number }}
        run: |
          set -euo pipefail
          body=$(jq -n --arg base "\${PREVIEW_URL:-}" --arg repo "$GITHUB_REPOSITORY" --arg sha "$SHA" --arg pr "\${PR:-}" \\
            '{monitors:"all", tests:"all", repo:$repo, sha:$sha} + (if $base != "" then {baseUrl:$base} else {} end) + (if $pr != "" then {pr:$pr} else {} end)')
          start=$(curl -fsS -X POST "$APPLENS_URL/api/ci/runs" -H "Authorization: Bearer $APPLENS_TOKEN" -H "Content-Type: application/json" -d "$body")
          batch=$(printf '%s' "$start" | jq -r .batchId)
          echo "AppLens batch $batch"
          for i in $(seq 1 170); do
            sleep 10
            result=$(curl -fsS "$APPLENS_URL/api/ci/runs/$batch" -H "Authorization: Bearer $APPLENS_TOKEN")
            status=$(printf '%s' "$result" | jq -r .status)
            printf '%s' "$result" | jq -r '"\\(.done)/\\(.total) done"'
            [ "$status" != "running" ] && break
          done
          printf '%s' "$result" | jq -r .markdown > applens.md
          cat applens.md >> "$GITHUB_STEP_SUMMARY"
          echo "status=$status" >> "$GITHUB_OUTPUT"

      - name: Comment on the pull request
        if: always() && steps.applens.outputs.status != ''
        uses: actions/github-script@v7
        with:
          script: |
            const fs = require('fs');
            const body = fs.readFileSync('applens.md', 'utf8');
            let prs = [];
            if (context.payload.pull_request) prs = [context.payload.pull_request.number];
            else {
              const { data } = await github.rest.repos.listPullRequestsAssociatedWithCommit({
                owner: context.repo.owner, repo: context.repo.repo, commit_sha: context.sha });
              prs = data.filter((p) => p.state === 'open').map((p) => p.number);
            }
            for (const issue_number of prs) {
              const { data: comments } = await github.rest.issues.listComments({ ...context.repo, issue_number, per_page: 100 });
              const mine = comments.find((c) => c.body && c.body.includes('<!-- applens-ci -->'));
              if (mine) await github.rest.issues.updateComment({ ...context.repo, comment_id: mine.id, body });
              else await github.rest.issues.createComment({ ...context.repo, issue_number, body });
            }

      - name: Fail the check when AppLens found problems
        if: steps.applens.outputs.status == 'failed'
        run: exit 1
`;

export default router;
