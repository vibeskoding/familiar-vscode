'use strict';
// What the approval hook was asked, per session (no `vscode` import): the evidence that points the waiting card at the call a waiting
// session's dialog is about. Every permission dialog of a session the hook covers goes through the hook first, so a call the hook answered
// (`decided`) runs, and a call whose hook ended without a decision (`undecided`: its wait ran out, it was cancelled or lost) is now asked in
// the CLI's own dialog. The evidence only ever NAMES a call; it never hides one (security review KN-1: a hook that failed, an identical
// earlier call or a record that was pushed out make it ambiguous). A request that carries the call's `tool_use_id` is evidence about that call
// alone. CLI 2.1.357 sends none (checked live 2026-12-25: the PermissionRequest input has no `tool_use_id`, PreToolUse has one), so a
// request may be bound to its call ONCE, when it arrives (`bindAtArrival`, security review KB-1): to the one call of its agent with its tool
// and input whose tool_use was recorded before the request, with no twin that was open then; otherwise it stays unbound for good. One
// without a call is matched by tool and input, which identical calls share. Bounded: at most MAX_ASKED requests, decided ones go first.
const { fingerprint } = require('./pending-call');

const MAX_ASKED = 512;
const OUTCOMES = Object.freeze({ open: 'open', decided: 'decided', undecided: 'undecided' });

/** The time a request was made, from its id (`<epoch ns>-<pid>`, hook-protocol.js), in epoch ms; undefined for any other id. */
function arrivalOf(id) {
  const m = /^(\d{16,20})-\d+$/.exec(String(id));
  return m ? Number(BigInt(m[1]) / 1000000n) : undefined;
}

class HookAsked {
  constructor({ max = MAX_ASKED } = {}) {
    this.max = max;
    /** Request id to `{ sessionId, fingerprint, toolUseId?, outcome }`, oldest first. */
    this.byId = new Map();
  }

  /** A request file was read: `request` is `{ sessionId, toolName, toolInput, toolUseId? }`. */
  asked(id, request) {
    if (typeof id !== 'string' || !request || typeof request.sessionId !== 'string' || typeof request.toolName !== 'string') return;
    if (this.byId.has(id)) return;
    const record = { sessionId: request.sessionId.toLowerCase(), fingerprint: fingerprint(request.toolName, request.toolInput || {}), outcome: OUTCOMES.open, at: arrivalOf(id) };
    if (typeof request.agentId === 'string') record.agentId = request.agentId;
    if (typeof request.toolUseId === 'string') record.toolUseId = request.toolUseId;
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
    if (found) found.outcome = reason === 'decided' ? OUTCOMES.decided : OUTCOMES.undecided;
  }

  /**
   * Bind request `id` to its call, once, from the read made when it arrived (`{ calls, resolved, complete }` of OpenCalls with `resolved`).
   * It binds only when the read is complete, the request's time is known, exactly one open call of its own agent has its tool and input and
   * a tool_use recorded at or before that time, and no other call of that agent and input was open then (one resolved after the request came
   * counts: it may have been the request's). Whatever the outcome, the record is never bound later. O(calls + resolved).
   */
  bindAtArrival(id, read) {
    const record = this.byId.get(id);
    if (!record || record.bindTried) return;
    record.bindTried = true;
    if (record.toolUseId || !read || read.complete !== true || !Array.isArray(read.calls) || !Array.isArray(read.resolved) || !Number.isFinite(record.at)) return;
    const same = (c) => c && c.fingerprint === record.fingerprint && (c.agentId || undefined) === record.agentId;
    const recordedBefore = (c) => Number.isFinite(c.at) && c.at <= record.at;
    const open = read.calls.filter(same);
    const before = open.filter(recordedBefore);
    const timeless = open.filter((c) => !Number.isFinite(c.at));
    const twins = read.resolved.filter((c) => same(c) && (!Number.isFinite(c.at) || c.at <= record.at) && !(Number.isFinite(c.doneAt) && c.doneAt < record.at));
    if (before.length !== 1 || timeless.length || twins.length) return;
    const held = this.recordsOf(record.sessionId).some((r) => r !== record && r.toolUseId === before[0].id);
    if (!held) record.toolUseId = before[0].id;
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
      if (toolUseId && (!byCall.has(toolUseId) || byCall.get(toolUseId) === OUTCOMES.decided)) byCall.set(toolUseId, outcome);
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

module.exports = { HookAsked, likelyAsking, arrivalOf, OUTCOMES, MAX_ASKED };
