'use strict';
// The one place that stops a background job and waits until it has really ended. Every flow that ends a job's process for a
// hand-off (Open in the chat panel, Move, Stop All, Delete, Rename) goes through this function, so a guard for work that
// must not be interrupted has a single spot to hook into.
const { host, model } = require('../core');

const POLL_MS = 500;

/**
 * A `stopJob(row)` that runs `claude stop <job id>` for the background row and resolves true once the job has ended: its
 * process id exits, or, when the listing gave none, the listing no longer shows the session working or blocked. False when it
 * has not ended within `timeoutMs`. `deps`: runJob(verb, id, cwd), cwdFor(row), agents (AgentsSource), life, timeoutMs.
 */
function createStopJob({ runJob, cwdFor, agents, life, timeoutMs }) {
  return async function stopJob(row) {
    await runJob('stop', row.id, cwdFor(row));
    if (model.hasPid(row)) return host.waitForExit(row.pid, timeoutMs);
    const end = Date.now() + timeoutMs;
    for (;;) {
      const rows = (await agents.list()).filter((r) => r.sessionId === row.sessionId);
      if (!rows.some(model.isLiveJob)) return true;
      if (life.disposed || Date.now() >= end) return false;
      await life.sleep(POLL_MS);
    }
  };
}

module.exports = { createStopJob };
