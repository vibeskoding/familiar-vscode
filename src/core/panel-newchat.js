'use strict';
// Starting the background session behind a New session tab (no `vscode` import): `claude --bg` in the chosen folder, then the wait
// until `claude agents --json` lists it. The CLI, the listing and the clock are injected, so a test never starts a real session.
const ids = require('./ids');
const model = require('./model');

/** How long the listing is polled for the new job: ATTEMPTS reads, INTERVAL_MS apart (the row showed up on the first read in the check of 2026-12-22). */
const LIST_ATTEMPTS = 10;
const LIST_INTERVAL_MS = 500;
/** A row that started this much before the launch still counts for the fallback match (clock and rounding slack). */
const START_SLACK_MS = 2000;

/** Why a start did not finish; the host maps each to one sentence. */
const FAILURES = Object.freeze({ folder: 'folder', cli: 'cli', unlisted: 'unlisted', cancelled: 'cancelled' });

/** True for a row of the agent view that is a background job with a valid job id and session id. O(1). */
const isJobRow = (row) => Boolean(row) && row.kind === 'background' && ids.isJobId(row.id) && ids.isSessionId(row.sessionId);

/** The row of the job `jobId`, or, when the CLI did not print an id, the newest background row of `cwd` that started at or after `since`. O(rows). */
function findStarted(rows, { jobId, cwd, since }) {
  const jobs = rows.filter(isJobRow);
  if (jobId) return jobs.find((r) => String(r.id).toLowerCase() === jobId.toLowerCase());
  const fresh = jobs.filter((r) => r.cwd === cwd && Number.isFinite(r.startedAt) && r.startedAt >= since - START_SLACK_MS);
  return fresh.sort((a, b) => b.startedAt - a.startedAt)[0];
}

/**
 * Wait until the agent view lists the job `jobId` (without one: see `findStarted`). `isCancelled(jobId)` is asked before each read, so a caller
 * learns at once which job it waits for. Resolves as `startSession` does (`cancelled` or `unlisted` when there is no row) and never rejects.
 * Time: at most `attempts` listings; space O(rows).
 */
async function waitForJob({ jobId, cwd, since, list, sleep, isCancelled = () => false, attempts = LIST_ATTEMPTS, intervalMs = LIST_INTERVAL_MS }) {
  for (let i = 0; i < attempts; i += 1) {
    if (isCancelled(jobId)) return { ok: false, reason: FAILURES.cancelled, jobId };
    let rows = [];
    try {
      rows = await list();
    } catch {
      // A failed listing is tried again: the job exists, only the view of it is late.
    }
    const row = findStarted(rows, { jobId, cwd, since });
    if (row) return { ok: true, jobId: row.id, sessionId: row.sessionId, row };
    if (i + 1 < attempts) await sleep(intervalMs);
  }
  return { ok: false, reason: FAILURES.unlisted, jobId };
}

/**
 * Start a new background session in `cwd` and wait for its row. `deps`: `run(args, cwd)` (the CLI, resolves its output), `list()` (the
 * agent view's rows), `args` (more CLI arguments, e.g. `--settings <file>`), `isDirectory(path)`, `sleep(ms)`, `isCancelled(jobId)` (see `waitForJob`) and `now()`. Resolves `{ ok: true, jobId, sessionId, row }` or
 * `{ ok: false, reason }` (a key of FAILURES) and never rejects; a CLI error is returned as `error` so the caller can word it.
 * Time: one CLI call and at most LIST_ATTEMPTS listings; space O(rows).
 */
async function startSession({ cwd, run, list, isDirectory, args = [], now = Date.now, ...waiting }) {
  if (!ids.isAbsolutePath(cwd) || !await isDirectory(cwd)) return { ok: false, reason: FAILURES.folder };
  const since = now();
  let out;
  try {
    out = await run([...model.newSessionArgs(), ...args], cwd);
  } catch (error) {
    return { ok: false, reason: FAILURES.cli, error };
  }
  return waitForJob({ ...waiting, jobId: model.attachIdFrom(out), cwd, since, list });
}

module.exports = { startSession, waitForJob, findStarted, isJobRow, FAILURES, LIST_ATTEMPTS, LIST_INTERVAL_MS };
