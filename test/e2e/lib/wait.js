'use strict';
// Condition waits: every wait polls a condition until it holds or a bound is reached; there are no fixed sleeps.
const POLL_MS = 200;
const DEFAULT_TIMEOUT_MS = 20000;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Calls `probe` until it returns a truthy value and returns that value. On timeout it throws with `what` and the last
 * value or error the probe produced, so a failure says what the screen showed instead of only "timed out".
 */
async function waitFor(what, probe, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  for (;;) {
    try {
      // A probe may return a promise that never settles (a terminal's process id, an editor API): the bound holds for it too.
      last = await bounded(what, Promise.resolve(probe()), Math.max(POLL_MS, deadline - Date.now()));
      if (last) return last;
    } catch (e) {
      last = `probe error: ${e.message}`;
    }
    if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}; last seen: ${JSON.stringify(last)}`);
    await pause(POLL_MS);
  }
}

/**
 * Returns once `ms` have passed. Only for an absence: nothing can show that a timer which would do something did not fire
 * except outwaiting it, so the test says how long the timer is and why this waits that long. Never for something that appears.
 */
function waitPast(ms, why) {
  if (!why) throw new Error('waitPast needs the reason for the wait');
  return pause(ms);
}

/** Settles with `promise`, or rejects after `ms` saying what `what` was still waiting for: nothing may hang without a bound. */
function bounded(what, promise, ms) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms: ${what}`)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

module.exports = { waitFor, waitPast, bounded, pause, DEFAULT_TIMEOUT_MS };
