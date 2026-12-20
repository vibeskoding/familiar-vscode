'use strict';
// CI gate: a release may only publish a commit whose CI on main is green. 0.1.4 shipped while the push run of ci.yml on
// its SHA was red (the pull request run of the same SHA was green), so the rule looks at the push run on main.
//
// Rule. R = the ci.yml runs whose head SHA is the tagged commit, any event. The gate passes iff
//   (a) no run in R is unfinished (queued, in progress, waiting), and
//   (b) R holds a run with event "push" on branch "main" that concluded "success" (the post-merge CI), and
//   (c) no run in R that finished after the newest such success concluded "failure", "timed_out" or "startup_failure".
// "Cancelled", "skipped", "neutral", "stale" and "action_required" runs are ignored (a pull request run replaced by a
// newer push is cancelled by ci.yml's concurrency group). A run re-run after a red result counts with its last attempt,
// which GitHub reports as the run's conclusion. "Finished after" compares updated_at, then the run id.
// While (a) fails, or no push run on main exists yet (the tag was pushed seconds after the merge), the gate waits and
// polls; it fails after TIMEOUT_S (30 min) of waiting, or NO_RUN_GRACE_S (5 min) when no push run on main exists at all.
// Every other outcome (a red or missing success) fails at once with the run URL.
//
// CLI: `node tools/release/ci-gate.js --sha <40 hex> --repo <owner/name> [--dry]`, token in GH_TOKEN (needs `actions: read`).
// --dry (a manual dispatch of the release workflow, no tag): one query, no waiting, and the verdict (pass, fail or wait)
// is reported as a notice or warning without failing; an unreadable API (missing permission, 5xx) still fails, because
// the dry run exists to show that the real gate can read the runs.
// Time O(polls x runs), space O(runs). Every request has a 15 s timeout.
const { parseArgs } = require('util');

const WORKFLOW = 'ci.yml';
const BRANCH = 'main';
const EVENT = 'push';
const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
const REQUEST_TIMEOUT_MS = 15000;
const MAX_RUNS = 100;
const MAX_CONSECUTIVE_API_ERRORS = 5;
const DEFAULTS = { timeoutS: 1800, intervalS: 30, noRunGraceS: 300 };

const finishedAt = (run) => Date.parse(run.updated_at || run.created_at || 0) || 0;
const byFinish = (a, b) => finishedAt(a) - finishedAt(b) || a.id - b.id;
const describe = (run) => `run ${run.id} (${run.event} on ${run.head_branch}, ${run.conclusion || run.status}) ${run.html_url || ''}`.trim();

/**
 * One look at the runs: { state: 'pass' | 'fail' | 'wait', reason, none }. `none` marks "no push run on main yet", which
 * waits only for the short grace period.
 */
function evaluateRuns(runs, sha) {
  const mine = runs.filter((r) => r.head_sha === sha);
  const unfinished = mine.filter((r) => r.status !== 'completed');
  if (unfinished.length > 0) return { state: 'wait', reason: `${unfinished.length} ${WORKFLOW} run(s) still unfinished: ${unfinished.map((r) => `${r.id} ${r.status}`).join(', ')}` };
  const pushRuns = mine.filter((r) => r.event === EVENT && r.head_branch === BRANCH);
  if (pushRuns.length === 0) return { state: 'wait', none: true, reason: `no ${WORKFLOW} push run on ${BRANCH} exists for ${sha} yet` };
  const successes = pushRuns.filter((r) => r.conclusion === 'success').sort(byFinish);
  if (successes.length === 0) {
    return { state: 'fail', reason: `${WORKFLOW} on ${BRANCH} has no green push run for ${sha}: ${pushRuns.sort(byFinish).map(describe).join('; ')}. Fix main, or re-run the failed jobs of that run, then tag again` };
  }
  const newest = successes[successes.length - 1];
  const later = mine.filter((r) => FAILED.has(r.conclusion) && byFinish(r, newest) > 0);
  if (later.length > 0) return { state: 'fail', reason: `${WORKFLOW} failed after its last green push run ${newest.id} on ${sha}: ${later.sort(byFinish).map(describe).join('; ')}` };
  return { state: 'pass', reason: `${WORKFLOW} is green for ${sha}: ${describe(newest)}` };
}

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** All ci.yml runs of `sha` (one page; more than a page is refused rather than guessed). */
async function fetchRuns({ apiUrl, repo, sha, token }) {
  const url = `${apiUrl}/repos/${repo}/actions/workflows/${WORKFLOW}/runs?head_sha=${sha}&per_page=${MAX_RUNS}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new ApiError(`GitHub answered ${res.status} for the ${WORKFLOW} runs of ${sha}${res.status === 403 || res.status === 404 ? ' (the job token needs "actions: read")' : ''}`, res.status);
  const body = await res.json();
  if (body.total_count > body.workflow_runs.length) throw new ApiError(`${body.total_count} ${WORKFLOW} runs exist for ${sha}; the gate reads at most ${MAX_RUNS}`, 0);
  return body.workflow_runs;
}

/**
 * Polls until the rule passes; throws with the reason when it fails or the wait runs out. `fetchRunsOf(sha)`, `now()` and
 * `sleep(ms)` are injectable. A network error or 5xx is retried; 4xx and an over-full page fail at once.
 */
async function waitForCi({ sha, fetchRunsOf, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {}, ...limits }) {
  const { timeoutS, intervalS, noRunGraceS } = { ...DEFAULTS, ...limits };
  const start = now();
  let apiErrors = 0;
  for (;;) {
    let verdict;
    try {
      verdict = evaluateRuns(await fetchRunsOf(sha), sha);
      apiErrors = 0;
    } catch (e) {
      const transient = e.status === undefined || e.status >= 500;
      if (!transient || ++apiErrors >= MAX_CONSECUTIVE_API_ERRORS) throw new Error(`could not read the ${WORKFLOW} runs: ${e.message}`);
      verdict = { state: 'wait', reason: `GitHub API error (${e.message}), retrying` };
    }
    if (verdict.state === 'pass') return verdict.reason;
    if (verdict.state === 'fail') throw new Error(verdict.reason);
    const waited = (now() - start) / 1000;
    const budget = verdict.none ? Math.min(noRunGraceS, timeoutS) : timeoutS;
    if (waited + intervalS > budget) throw new Error(`${verdict.reason}; gave up after ${Math.round(waited)} s (limit ${budget} s). Re-run this workflow once CI has finished`);
    log(`waiting: ${verdict.reason}`);
    await sleep(intervalS * 1000);
  }
}

/** The dry-run report for `sha`: one look at the runs, never throws for a red or missing result. */
async function dryRun(sha, fetchRunsOf) {
  const verdict = evaluateRuns(await fetchRunsOf(sha), sha);
  return `::${verdict.state === 'pass' ? 'notice' : 'warning'}::CI gate (dry run, not enforced) would ${verdict.state === 'pass' ? 'PASS' : verdict.state === 'wait' ? 'WAIT' : 'FAIL'}: ${verdict.reason}`;
}

async function main(argv, env) {
  const { values } = parseArgs({ args: argv, options: { sha: { type: 'string' }, repo: { type: 'string' }, 'timeout-s': { type: 'string' }, 'interval-s': { type: 'string' }, 'no-run-grace-s': { type: 'string' }, dry: { type: 'boolean' } } });
  if (!/^[0-9a-f]{40}$/.test(values.sha || '')) throw new Error('--sha must be a full 40-character commit SHA');
  if (!/^[\w.-]+\/[\w.-]+$/.test(values.repo || '')) throw new Error('--repo must be owner/name');
  if (!env.GH_TOKEN) throw new Error('GH_TOKEN is not set');
  const limits = {};
  for (const [flag, key] of [['timeout-s', 'timeoutS'], ['interval-s', 'intervalS'], ['no-run-grace-s', 'noRunGraceS']]) {
    if (values[flag] !== undefined) limits[key] = Number(values[flag]);
    if (key in limits && !(limits[key] > 0)) throw new Error(`--${flag} must be a positive number`);
  }
  const fetchRunsOf = (sha) => fetchRuns({ apiUrl: env.GITHUB_API_URL || 'https://api.github.com', repo: values.repo, sha, token: env.GH_TOKEN });
  if (values.dry) {
    console.log(await dryRun(values.sha, fetchRunsOf));
    return;
  }
  console.log(await waitForCi({ sha: values.sha, fetchRunsOf, log: console.log, ...limits }));
}

module.exports = { evaluateRuns, waitForCi, dryRun, fetchRuns, DEFAULTS };

if (require.main === module) {
  main(process.argv.slice(2), process.env).catch((e) => {
    console.error(`::error::CI gate: ${e.message}`);
    process.exit(1);
  });
}
