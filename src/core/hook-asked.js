'use strict';
// What the approval hook was asked, per session (no `vscode` import): the evidence that points the waiting card at the call a waiting
// session's dialog is about. Every permission dialog of a session the hook covers goes through the hook first, so a call the hook answered
// (`decided`) runs, and a call whose hook ended without a decision (`undecided`: its wait ran out, it was cancelled or lost) is now asked in
// the CLI's own dialog. The evidence only ever NAMES a call; it never hides one (security review KN-1: a hook that failed, an identical
// earlier call or a record that was pushed out make it ambiguous). A request that carries the call's `tool_use_id` is evidence about that call
// alone; one without it is matched by tool and input, which identical calls share. Bounded: at most MAX_ASKED requests, decided ones go first.
const { fingerprint } = require('./pending-call');
const { idMs } = require('./card-model');

const MAX_ASKED = 512;
/** Two hooks of ONE prompt start this close together. */
const TWIN_MS = 100;
const OUTCOMES = Object.freeze({ open: 'open', decided: 'decided', undecided: 'undecided' });

class HookAsked {
  constructor({ max = MAX_ASKED, now = Date.now } = {}) {
    this.max = max;
    this.now = now;
    /** Request id to `{ sessionId, fingerprint, command?, agentId?, since, toolUseId?, outcome, settledAt?, callId? }`, oldest first; `command` is the hash of a Bash command. */
    this.byId = new Map();
  }

  /** A request file was read: `request` is `{ sessionId, toolName, toolInput, toolUseId? }`. */
  asked(id, request) {
    if (typeof id !== 'string' || !request || typeof request.sessionId !== 'string' || typeof request.toolName !== 'string') return;
    if (this.byId.has(id)) return;
    const record = { sessionId: request.sessionId.toLowerCase(), fingerprint: fingerprint(request.toolName, request.toolInput || {}), agentId: request.agentId, since: idMs(id), outcome: OUTCOMES.open };
    if (typeof request.toolUseId === 'string') record.toolUseId = request.toolUseId;
    if (request.toolName === 'Bash') record.command = fingerprint('Bash', { command: (request.toolInput || {}).command });
    this.byId.set(id, record);
    if (this.byId.size > this.max) this.evict();
  }

  /** One record goes: the oldest decided one, so an open or undecided record (a call that may be asking) is kept the longest. O(kept). */
  evict() {
    for (const [id, record] of this.byId) {
      if (record.outcome === OUTCOMES.decided) {
        this.byId.delete(id);
        return;
      }
    }
    this.byId.delete(this.byId.keys().next().value);
  }

  /** The hook of request `id` ended for `reason` (`decided`, `timeout`, `cancelled`, ...). */
  ended(id, reason) {
    const found = this.byId.get(id);
    // A hook we cancelled because its call was decided elsewhere ends "cancelled": what decided the call still stands.
    if (!found || found.outcome === OUTCOMES.decided) return;
    if (reason === 'decided') this.settle(id);
    else found.outcome = OUTCOMES.undecided;
  }

  /** Request `id` was decided: through its hook, or elsewhere, and then `callId` is the call it was about when the evidence named one (decided-calls.js). */
  settle(id, callId) {
    const found = this.byId.get(id);
    if (found) Object.assign(found, { outcome: OUTCOMES.decided, settledAt: this.now(), callId });
  }

  get(id) {
    return this.byId.get(id);
  }

  /** The other requests of the same thread with the same tool and input. O(kept). */
  equalTo(id) {
    const own = this.byId.get(id);
    return own ? this.recordsOf(own.sessionId).filter((r) => r !== own && r.agentId === own.agentId && r.fingerprint === own.fingerprint) : [];
  }

  /** The other requests of the session, any thread, that ask to run request `id`'s Bash command, whatever else their input says. O(kept). */
  sameCommand(id) {
    const own = this.byId.get(id);
    return own && own.command ? this.recordsOf(own.sessionId).filter((r) => r !== own && r.command === own.command) : [];
  }

  /** The records of `sessionId`, oldest first. O(kept). */
  recordsOf(sessionId) {
    if (typeof sessionId !== 'string') return [];
    const wanted = sessionId.toLowerCase();
    return [...this.byId.values()].filter((r) => r.sessionId === wanted);
  }

  /**
   * `{ byCall, byPrint }` for `sessionId`: the outcome of each request that named its call (tool_use id), and per tool and input the outcome
   * that matters most (open or undecided over decided: an identical call may still be asking). O(kept).
   */
  of(sessionId) {
    const byCall = new Map();
    const byPrint = new Map();
    for (const { fingerprint: fp, toolUseId, outcome } of this.recordsOf(sessionId)) {
      if (toolUseId) byCall.set(toolUseId, outcome);
      if (!byPrint.has(fp) || byPrint.get(fp) === OUTCOMES.decided) byPrint.set(fp, outcome);
    }
    return { byCall, byPrint };
  }

  /** True only when every call of `callIds` has a request that named it by tool_use id and was decided: none of them can be asking. O(kept). */
  settled(sessionId, callIds) {
    if (!Array.isArray(callIds)) return false;
    const { byCall } = this.of(sessionId);
    return callIds.every((id) => byCall.get(id) === OUTCOMES.decided);
  }
}

/**
 * The calls of `calls` the evidence points at as asking now: a request for it (by tool_use id, else by tool and input) that is open or ended
 * undecided. Calls with no such evidence are not pointed at, and nothing is taken off the list: this only chooses what the card names. O(calls).
 */
function likelyAsking(calls, asked) {
  return calls.filter((call) => {
    const outcome = asked.byCall.get(call.id) || asked.byPrint.get(call.fingerprint);
    return outcome === OUTCOMES.open || outcome === OUTCOMES.undecided;
  });
}

module.exports = { HookAsked, likelyAsking, OUTCOMES, MAX_ASKED, TWIN_MS };
