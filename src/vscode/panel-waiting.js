'use strict';
// Route K of the approval cards (plan E5b, decision D-9a): a card for a prompt that is open in the session but has no hook request. The
// card is built from the session's own transcript (the one unresolved call) and drawn as soon as the agents row says the session waits;
// its buttons stay off ("Checking the session") until the answer gateway's read-only pre-flight confirms the same prompt is still open.
// A click asks the gateway for ONE key from the closed table (src/core/answer-keys.js); this class writes nothing itself and turns the
// gateway's result into the card's state. Every card here is `source: 'waiting'`, has no spool and no hook; it never exists while a hook card
// of the session is open. The page sends a choice from `keys` only. No `vscode` import: the caller injects the gateway and the readers.
// Complexity: per row refresh while the session waits, one read of the open calls (one stat per sub-agent file, a tail read of the changed ones); none otherwise.
const card = require('../core/card-model');
const { openCalls, hasResult, fingerprint } = require('../core/pending-call');
const hint = require('../core/waiting-hint');
const waitingRequest = require('../core/waiting-request');
const { likelyAsking } = require('../core/hook-asked');

/** A pre-flight that cannot confirm yet (the transcript may lag the dialog by a moment) is tried this often before the card says "Not confirmed". */
const CHECK_TRIES = 3;
const CHECK_RETRY_MS = 200;
/**
 * The choices a card of each dialog kind offers: only those the key table can answer without a verified label layout. A tool permission offers
 * Allow only while the job file confirms which request is open (`identified`); until then, and always for a plan and a question, Esc is the only key.
 */
const KEYS = Object.freeze({ permission: ['once', 'no'], plan: ['revise'], question: ['skip'] });
const DENY_ONLY = Object.freeze(['no']);
/** Allow once, the dialog's own "don't ask again" row (only when the screen shows one, gateway `offer`), Deny. */
const WITH_ALWAYS = Object.freeze(['once', 'always', 'no']);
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
   * card to the page; `foldersOf(rec, request)` the folders for the risk hints; `life` has `setTimeout` and `clearTimeout`; `plan(sessionId)`
   * reads the session's plan file (src/core/waiting-plan.js). `held(rec)` gives the fingerprints of the calls whose hook request is held (request-gate.js): they are not drawn from here.
   */
  constructor({ gateway, records, enabled, life, push, foldersOf, needs = async () => undefined, plan = async () => undefined, open, evidence = () => undefined, held = () => new Set(), now = Date.now }) {
    this.held = held;
    this.gateway = gateway;
    /** `evidence(rec)`: `{ covered, asked }`, whether the approval hook covers the session and what it was asked (hook-asked.js), or undefined. */
    this.evidence = evidence;
    this.needs = needs;
    this.plan = plan;
    /** Reads every open call of a session, its sub-agents' included (src/core/open-calls.js); by default only the session's own transcript. */
    this.open = open || {
      list: async (sessionId) => ({ calls: openCalls(await records(sessionId)), complete: true }),
      answered: async (sessionId, callId) => hasResult(await records(sessionId), callId),
    };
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
   * The session's rows were read: while it waits, keep ONE card that shows the open request (with buttons only when its identity can be
   * proven), check an answerable one, and retire it when nothing waits any more. Never awaited by the caller; a failure leaves the cards.
   */
  consider(rec, rows) {
    if (rec.disposed) return;
    const sessionId = rec.sessionId || rec.entry.state.sessionId;
    if (!sessionId) return;
    const row = jobRow(rows);
    const situation = hint.classify(row);
    const open = this.openOf(rec);
    // `blocked` with no process is also how the listing shows every finished job whose process was reaped: not a request (no card, no row).
    if (situation === 'none' || situation === 'blocked') {
      rec.unreadable = 0;
      for (const item of open.filter((c) => c.state !== 'sending')) this.retire(rec, item).catch(() => undefined);
      return;
    }
    // A prompt that a hook card explains is answered through the hook.
    if (rec.store.pending().some((item) => item.source !== 'waiting')) return;
    // A card that has a key on its way, or is being checked, is left as it is.
    if (open.some((item) => item.state !== 'pending')) return;
    if (!rec.building) this.build(rec, sessionId, situation, { since: row.startedAt }).catch(() => undefined);
  }

  /** Read what is open and draw, keep or replace the card of the waiting prompt. */
  async build(rec, sessionId, situation, { since = 0, again } = {}) {
    rec.building = true;
    try {
      const listed = await this.open.list(sessionId, { since });
      const { complete } = listed;
      const needs = await this.needs(sessionId).catch(() => undefined);
      // Every open call stays listed; the hook's evidence only puts the one it points at first, to be named (security review KN-1).
      const calls = this.pointedFirst(rec, listed.calls);
      const narrowed = calls !== listed.calls;
      const found = await this.onScreen(sessionId, situation, listed.calls, waitingRequest.pick({ situation, calls, complete, needs, narrowed }));
      // The hook's card is on its way for this request, or none is needed: the next look draws what is left.
      const held = this.held(rec);
      if ((found.call ? [found.call] : found.calls).some((c) => held.has(c.fingerprint))) return;
      // A plan approval the transcript does not hold yet is shown from the plan file, for review only.
      const unrecorded = situation === 'permission' && complete && !found.calls.length && String(needs).trim() === hint.PLAN_LINE;
      const plan = unrecorded ? await this.plan(sessionId).catch(() => undefined) : undefined;
      let why = this.enabled() ? found.why || (this.gateway.readable && !this.gateway.readable() ? 'screen' : undefined) : 'off';
      if (plan) why = 'planfile';
      const signature = JSON.stringify([why, found.call && found.call.id, found.calls.map((c) => [c.id, c.fingerprint]), plan && fingerprint('ExitPlanMode', { plan })]);
      const [shown] = this.openOf(rec);
      if (rec.disposed || rec.store.pending().some((c) => c.source !== 'waiting')) return;
      if (shown && shown.signature === signature) {
        if (shown.keys.length) await this.verify(rec, shown);
        return;
      }
      const call = found.call;
      // A retry is only about the card's own prompt.
      if (again && (!call || call.id !== again.callId)) return;
      // Nothing to show on the first look is usually the transcript or the listing lagging behind: say so only when it stays.
      rec.unreadable = found.calls.length ? 0 : (rec.unreadable || 0) + 1;
      if (rec.unreadable === 1 && !shown) return;
      // A card that had a key was answered or retired for good; the same prompt is not drawn again.
      if (call && rec.store.all().some((c) => c.source === 'waiting' && c !== again && c !== shown && c.hadKeys && c.callId === call.id && c.fingerprint === call.fingerprint)) return;
      // A click may still be on its way for a card with keys, so another request never takes over its id.
      const reuse = shown && (!shown.keys.length || (call && shown.callId === call.id));
      if (shown && !reuse) await this.retire(rec, shown);
      const item = this.cardOf(rec, sessionId, { ...found, plan }, reuse ? shown.id : `${BigInt(this.now()) * 1000000n}-k${++this.seq}`);
      const keys = why ? [] : call.kind === 'permission' ? DENY_ONLY : KEYS[call.kind];
      Object.assign(item, { since, prompt: !card.NO_REQUEST.includes(situation), screen: situation === 'dialog', source: 'waiting', signature, why, keys, hadKeys: keys.length > 0, unverified: !why && call.kind === 'permission', state: why ? 'pending' : 'checking' });
      rec.store.add(item);
      this.push(rec, item);
      if (!why) await this.settle(rec, item, 0);
    } finally {
      rec.building = false;
    }
  }

  /**
   * `calls` with the one call the approval hook's evidence points at as asking (hook-asked.js) first, in a session the hook covers; `calls`
   * itself when there is no such single call. O(calls).
   */
  pointedFirst(rec, calls) {
    const evidence = this.evidence(rec);
    if (!evidence || !evidence.covered || calls.length < 2) return calls;
    const pointed = likelyAsking(calls, evidence.asked);
    return pointed.length === 1 ? [pointed[0], ...calls.filter((c) => c !== pointed[0])] : calls;
  }

  /**
   * Several calls are open: the dialog on the screen may be the own dialog of exactly one of them (dialog signatures, read by the gateway), and
   * then the card is that call's, checked like any other before a button comes on. Anything else leaves `found` as it is: no key.
   */
  async onScreen(sessionId, situation, calls, found) {
    if (found.why !== 'several' || !this.enabled() || typeof this.gateway.which !== 'function') return found;
    const seen = await this.gateway.which(sessionId, calls).catch(() => undefined);
    return seen && seen.call && hint.agrees(situation, seen.call.kind) ? { call: seen.call, calls: found.calls } : found;
  }

  /** The card of the call that was picked, else the notice that lists what is open. */
  cardOf(rec, sessionId, { call, calls, plan }, id) {
    if (!call && !plan) return card.notice({ id, sessionId, calls });
    const request = { sessionId, cwd: rec.entry.state.cwd, toolName: call ? call.name : 'ExitPlanMode', toolInput: call ? call.input : { plan } };
    const item = card.build({ id, request, folders: this.foldersOf(rec, request) });
    // A plan from the file has no call: it can be read and commented, never answered from here.
    if (!call) return Object.assign(item, { dialog: 'plan' });
    return Object.assign(item, { dialog: call.kind, callId: call.id, fingerprint: call.fingerprint, agent: call.agent });
  }

  /** The read-only pre-flight that enables the buttons (within 300 ms p95: one listing and one tail read). */
  async settle(rec, item, tries) {
    const result = await this.gateway.check(item.sessionId, this.ident(item));
    if (item.state !== 'checking') return;
    if (result.ok) {
      // Looked for before the buttons come on, so no button moves under the pointer or changes its number.
      await this.lookForAlways(item, result.identified);
      if (item.state !== 'checking') return;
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
    else if (result.ok) {
      await this.lookForAlways(item, result.identified);
      if (item.state === 'pending' && this.identify(item, result.identified)) this.push(rec, item);
    }
  }

  /** Read the screen once per card for a "don't ask again" row, only for a permission card that offers Allow. A failed read offers none. */
  async lookForAlways(item, identified) {
    if (!identified || item.dialog !== 'permission' || item.why === 'screen' || item.always !== undefined || !this.gateway.offer) return;
    item.always = null;
    item.always = (await this.gateway.offer(item.sessionId, this.ident(item), { since: item.since }).catch(() => undefined)) || null;
  }

  /** Allow is offered only while the open request is positively identified (the job file may lag a moment behind the dialog, so a later read can add it, and an earlier one can take it away). True when the keys changed. */
  identify(item, identified) {
    if (item.dialog !== 'permission' || item.why === 'screen') return false;
    const allow = item.always ? WITH_ALWAYS : KEYS.permission;
    const keys = identified ? allow : DENY_ONLY;
    if (keys === item.keys) return false;
    Object.assign(item, { keys, unverified: !identified });
    return true;
  }

  /** The prompt of an open card is gone: `gone` when its call has a result in the transcript, else `stale`. A failed read counts as stale. */
  async retire(rec, item) {
    if (!card.PENDING_STATES.includes(item.state)) return;
    let done = false;
    try {
      done = Boolean(item.callId) && await this.open.answered(item.sessionId, item.callId);
    } catch {
      done = false;
    }
    const closed = rec.store.close(item.id, done ? 'gone' : 'stale');
    if (closed) this.push(rec, closed);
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
    const choice = msg.choice === 'always' ? { choice: 'always', label: item.always.label, digit: item.always.n } : { choice: msg.choice };
    await this.apply(rec, item, await this.gateway.answer(item.sessionId, this.ident(item), choice).catch(() => ({ status: 'failed' })));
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
    if (!rec.building && !rec.disposed) await this.build(rec, item.sessionId, item.dialog === 'question' ? 'question' : 'permission', { since: item.since, again: item });
  }

  /** Turn the gateway's result into the card's state. `busy` and `used` belong to a click that is still running or done: nothing changes. */
  async apply(rec, item, result) {
    if (result.status === 'answered') {
      this.finish(rec, item, () => rec.store.answered(item.id, item.attempted));
    } else if (result.status === 'unconfirmed') {
      this.move(rec, item, 'unconfirmed');
    } else if (result.status === 'refused' && (result.reason === 'busy' || result.reason === 'used')) {
      return;
    } else if (result.status === 'refused' && result.reason === 'screen') {
      // The dialog on the screen could not be matched: no key at all for this card, and the terminal is the way to answer.
      Object.assign(item, { keys: [], why: 'screen', unverified: false });
      this.move(rec, item, 'checking');
      this.move(rec, item, 'pending');
    } else if (result.status === 'refused' && result.reason === 'signature' && item.attempted === 'always') {
      // The row is no longer the one the card showed: the card goes back without it, and nothing was written.
      item.always = null;
      this.move(rec, item, 'checking');
      await this.settle(rec, item, 0);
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
