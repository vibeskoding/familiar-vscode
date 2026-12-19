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
      last = await probe();
      if (last) return last;
    } catch (e) {
      last = `probe error: ${e.message}`;
    }
    if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}; last seen: ${JSON.stringify(last)}`);
    await pause(POLL_MS);
  }
}

module.exports = { waitFor, pause, DEFAULT_TIMEOUT_MS };
