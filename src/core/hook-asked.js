'use strict';
// What the approval hook was asked, per session (no `vscode` import): the evidence that tells the call a waiting session's dialog is about from
// the calls that simply run. Every permission dialog of a session the hook covers goes through the hook first, so a call the hook answered
// (`decided`) runs, and a call whose hook ended without a decision (`undecided`: its wait ran out, it was cancelled or lost) is now asked in
// the CLI's own dialog. Bounded: at most MAX_ASKED requests are kept, the oldest go first. O(1) per request and end.
const { fingerprint } = require('./pending-call');

const MAX_ASKED = 512;
const OUTCOMES = Object.freeze({ open: 'open', decided: 'decided', undecided: 'undecided' });

class HookAsked {
  constructor({ max = MAX_ASKED } = {}) {
    this.max = max;
    /** Request id to `{ sessionId, fingerprint, outcome }`, oldest first. */
    this.byId = new Map();
  }

  /** A request file was read: `request` is `{ sessionId, toolName, toolInput }`. */
  asked(id, request) {
    if (typeof id !== 'string' || !request || typeof request.sessionId !== 'string' || typeof request.toolName !== 'string') return;
    if (this.byId.has(id)) return;
    this.byId.set(id, { sessionId: request.sessionId.toLowerCase(), fingerprint: fingerprint(request.toolName, request.toolInput || {}), outcome: OUTCOMES.open });
    if (this.byId.size > this.max) this.byId.delete(this.byId.keys().next().value);
  }

  /** The hook of request `id` ended for `reason` (`decided`, `timeout`, `cancelled`, ...). */
  ended(id, reason) {
    const found = this.byId.get(id);
    if (found) found.outcome = reason === 'decided' ? OUTCOMES.decided : OUTCOMES.undecided;
  }

  /**
   * Fingerprint to outcome for the requests of `sessionId`; when one call was asked twice, a request that is open or undecided wins over a
   * decided one (that call may still be asked). O(kept requests).
   */
  of(sessionId) {
    const out = new Map();
    if (typeof sessionId !== 'string') return out;
    const wanted = sessionId.toLowerCase();
    for (const { sessionId: s, fingerprint: fp, outcome } of this.byId.values()) {
      if (s !== wanted) continue;
      if (out.get(fp) !== OUTCOMES.decided && out.has(fp)) continue;
      out.set(fp, outcome);
    }
    return out;
  }
}

/**
 * The calls of `calls` that may be the one the CLI's dialog asks about, in a session the hook covers: a call whose hook request is open or
 * ended undecided, a call that was already open before this window was watching (`before`, a set of call ids: its request may have come and
 * gone unseen), and every call that is not a tool permission. A call the hook decided runs, and so does a tool call (a command, a sub-agent)
 * that opened while the hook was watching and never asked. O(calls).
 */
function candidates(calls, asked, before) {
  return calls.filter((call) => {
    const outcome = asked.get(call.fingerprint);
    if (outcome) return outcome !== OUTCOMES.decided;
    // Only a tool permission is asked through the hook for certain; a question or a plan may reach the user another way.
    return call.kind !== 'permission' || before.has(call.id);
  });
}

module.exports = { HookAsked, candidates, OUTCOMES, MAX_ASKED };
