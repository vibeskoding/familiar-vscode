'use strict';
// Route K of the approval cards (plan E5b, decision D-9a): a card for a prompt that is open in the session but has no hook request. The
// card is built from the session's own transcript (the one unresolved call) and drawn as soon as the agents row says the session waits;
// its buttons stay off ("Checking the session") until the answer gateway's read-only pre-flight confirms the same prompt is still open.
// A click asks the gateway for ONE key from the closed table (src/core/answer-keys.js); this class writes nothing itself and turns the
// gateway's result into the card's state. Every card here is `source: 'waiting'`, has no spool and no hook; it never exists while a hook card
// of the session is open. The page sends a choice from `keys` only. No `vscode` import: the caller injects the gateway and the readers.
// Complexity: O(records in the transcript tail) per read; one read per row refresh while a card is open, and none otherwise.
const card = require('../core/card-model');
const { pendingCall, hasResult } = require('../core/pending-call');
const hint = require('../core/waiting-hint');

/** A pre-flight that cannot confirm yet (the transcript may lag the dialog by a moment) is tried this often before the card says "Not confirmed". */
const CHECK_TRIES = 3;
const CHECK_RETRY_MS = 200;
/**
 * The choices a card of each dialog kind offers: only those the key table can answer without a verified label layout. A tool permission offers
 * Allow only while the job file confirms which request is open (`identified`); until then, and always for a plan and a question, Esc is the only key.
 */
const KEYS = Object.freeze({ permission: ['once', 'no'], plan: ['revise'], question: ['skip'] });
const DENY_ONLY = Object.freeze(['no']);
/** Reasons that say the prompt is no longer the one the card shows. */
const DEFINITIVE = new Set(['notWaiting', 'kind', 'call', 'noLive', 'session']);

/** The row of the session's background job from the rows of its listing: the one with a process, else the first. */
function jobRow(rows) {
  const jobs = (Array.isArray(rows) ? rows : []).filter((r) => r && r.kind === 'background');
  return jobs.find((r) => r.pid) || jobs[0];
}

class WaitingCards {
  /**
   * `gateway` is the AnswerGateway; `records(sessionId)` resolves the parsed transcript tail; `enabled()` is the setting; `push(rec, item)` posts a
   * card to the page; `foldersOf(rec, request)` the folders for the risk hints; `life` has `setTimeout` and `clearTimeout`.
   */
  constructor({ gateway, records, enabled, life, push, foldersOf, now = Date.now }) {
    this.gateway = gateway;
    this.records = records;
    this.enabled = enabled;
    this.life = life;
    this.push = push;
    this.foldersOf = foldersOf;
    this.now = now;
    this.seq = 0;
  }

  /** The cards of the key route of `rec` that are still open. */
  openOf(rec) {
    return rec.store.pending().filter((item) => item.source === 'waiting');
  }

  /** The identity the gateway compares with the live session. Built here from the stored card, never from page text. */
  ident(item) {
    return { id: item.id, kind: item.dialog, callId: item.callId, fingerprint: item.fingerprint };
  }

  /**
   * The session's rows were read: draw a card when it waits for a tool permission, a question or a plan and nothing explains it yet; check the
   * identity of an open card; retire one whose prompt has gone. Never awaited by the caller; every failure leaves the cards as they are.
   */
  consider(rec, rows) {
    if (!this.enabled() || rec.disposed) return;
    const sessionId = rec.sessionId || rec.entry.state.sessionId;
    if (!sessionId) return;
    const situation = hint.classify(jobRow(rows));
    const open = this.openOf(rec);
    if (situation !== 'permission' && situation !== 'question') {
      for (const item of open.filter((c) => c.state !== 'sending')) this.retire(rec, item).catch(() => undefined);
      return;
    }
    // A prompt that a hook card explains is answered through the hook.
    if (rec.store.pending().some((item) => item.source !== 'waiting')) return;
    const pending = open.filter((item) => item.state === 'pending');
    if (pending.length) {
      this.verify(rec, pending[0]).catch(() => undefined);
      return;
    }
    if (!open.length && !rec.building) this.build(rec, sessionId, situation).catch(() => undefined);
  }

  /** Draw the card of the one unresolved call. Several calls, none, or a call of another kind than the row's: no card (fail closed). */
  async build(rec, sessionId, situation, { again } = {}) {
    rec.building = true;
    try {
      const call = pendingCall(await this.records(sessionId));
      if (!call || call.ambiguous || !hint.agrees(situation, call.kind)) return;
      if (rec.store.all().some((c) => c.source === 'waiting' && c !== again && c.callId === call.id && c.fingerprint === call.fingerprint)) return;
      if (rec.disposed || rec.store.pending().length) return;
      const request = { sessionId, cwd: rec.entry.state.cwd, toolName: call.name, toolInput: call.input };
      const item = card.build({ id: `${BigInt(this.now()) * 1000000n}-k${++this.seq}`, request, folders: this.foldersOf(rec, request) });
      Object.assign(item, { source: 'waiting', dialog: call.kind, callId: call.id, fingerprint: call.fingerprint, keys: call.kind === 'permission' ? DENY_ONLY : KEYS[call.kind], unverified: call.kind === 'permission', state: 'checking' });
      rec.store.add(item);
      this.push(rec, item);
      await this.settle(rec, item, 0);
    } finally {
      rec.building = false;
    }
  }

  /** The read-only pre-flight that enables the buttons (within 300 ms p95: one listing and one tail read). */
  async settle(rec, item, tries) {
    const result = await this.gateway.check(item.sessionId, this.ident(item));
    if (item.state !== 'checking') return;
    if (result.ok) {
      this.identify(item, result.identified);
      this.move(rec, item, 'pending');
    } else if (DEFINITIVE.has(result.reason) && result.reason !== 'call') {
      await this.retire(rec, item);
    } else if (tries + 1 < CHECK_TRIES) {
      const timer = this.life.setTimeout(() => {
        rec.timers.delete(`chk:${item.id}`);
        this.settle(rec, item, tries + 1).catch(() => this.move(rec, item, 'unconfirmed'));
      }, CHECK_RETRY_MS);
      if (timer) rec.timers.set(`chk:${item.id}`, timer);
    } else if (result.reason === 'call') {
      await this.retire(rec, item);
    } else {
      this.move(rec, item, 'unconfirmed');
    }
  }

  /** An open card is still the prompt that waits: a read-only check on each row refresh; a prompt that moved on retires the card. */
  async verify(rec, item) {
    const result = await this.gateway.check(item.sessionId, this.ident(item));
    if (item.state !== 'pending') return;
    if (!result.ok && DEFINITIVE.has(result.reason)) await this.retire(rec, item);
    else if (result.ok && this.identify(item, result.identified)) this.push(rec, item);
  }

  /** Allow is offered only while the open request is positively identified (the job file may lag a moment behind the dialog, so a later read can add it, and an earlier one can take it away). True when the keys changed. */
  identify(item, identified) {
    if (item.dialog !== 'permission') return false;
    const keys = identified ? KEYS.permission : DENY_ONLY;
    if (keys === item.keys) return false;
    Object.assign(item, { keys, unverified: !identified });
    return true;
  }

  /** The prompt of an open card is gone: `gone` when its call has a result in the transcript, else `stale`. A failed read counts as stale. */
  async retire(rec, item) {
    if (!card.PENDING_STATES.includes(item.state)) return;
    let done = false;
    try {
      done = hasResult(await this.records(item.sessionId), item.callId);
    } catch {
      done = false;
    }
    this.move(rec, item, done ? 'gone' : 'stale');
  }

  move(rec, item, state) {
    const moved = rec.store.move(item.id, state);
    if (moved) this.push(rec, moved);
    return moved;
  }

  /** The page's `card.answer`: a choice from the card's own `keys`, never a locked grant; one key through the gateway. */
  async answer(rec, item, msg) {
    if (item.state !== 'pending' || !item.keys.includes(msg.choice) || card.grantLocked(item, msg.choice)) return;
    item.attempted = msg.choice;
    this.move(rec, item, 'sending');
    await this.apply(rec, item, await this.gateway.answer(item.sessionId, this.ident(item), { choice: msg.choice }).catch(() => ({ status: 'failed' })));
  }

  /**
   * The page's `card.retry` on a card that ended "Not confirmed". A card gets ONE key, for good (security review F-3): when a key was written for it,
   * the old card is closed and a new card is drawn for the same prompt after a fresh pre-flight, and the user must click that one; when no key was
   * written (the check could not confirm), the same card is checked again. Nothing is written here.
   */
  async retry(rec, item) {
    if (item.state !== 'unconfirmed') return;
    if (!item.attempted) {
      this.move(rec, item, 'checking');
      await this.settle(rec, item, 0).catch(() => this.move(rec, item, 'unconfirmed'));
      return;
    }
    this.move(rec, item, 'expired');
    if (!rec.building && !rec.disposed) await this.build(rec, item.sessionId, item.dialog === 'question' ? 'question' : 'permission', { again: item });
  }

  /** Turn the gateway's result into the card's state. `busy` and `used` belong to a click that is still running or done: nothing changes. */
  async apply(rec, item, result) {
    if (result.status === 'answered') {
      this.finish(rec, item, () => rec.store.answered(item.id, item.attempted));
    } else if (result.status === 'unconfirmed') {
      this.move(rec, item, 'unconfirmed');
    } else if (result.status === 'refused' && (result.reason === 'busy' || result.reason === 'used')) {
      return;
    } else if (result.status === 'refused' && result.reason === 'identity') {
      this.identify(item, false);
      this.move(rec, item, 'checking');
      await this.settle(rec, item, 0);
    } else if (result.status === 'refused' && (DEFINITIVE.has(result.reason) || result.reason === 'nokey' || result.reason === 'off')) {
      await this.retire(rec, item);
    } else {
      this.move(rec, item, 'unconfirmed');
    }
  }

  finish(rec, item, move) {
    const moved = move();
    if (moved) this.push(rec, moved);
  }
}

module.exports = { WaitingCards, KEYS, CHECK_TRIES, CHECK_RETRY_MS, jobRow };
