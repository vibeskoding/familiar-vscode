'use strict';
// The answer gateway (no `vscode` import; decision D-9a, plan E5b section 3.4): the only code that asks the input channel to write an answer
// key into a session that waits. A card click arrives as a card the host built itself (`{ id, kind, callId, fingerprint }`) and a choice; the
// gateway plans one key from the closed table, runs the pre-flight against the live session (twice, the second time right before the byte),
// and in that second one requires the screen to show that call's own dialog (B5, dialog-signatures.js), lets the channel write it once, and confirms from the transcript or the row. It never receives text of the page or of the session as bytes.
// Every refusal writes 0 bytes. Complexity: O(records in the transcript tail) per pre-flight; the ledger holds at most MAX_LEDGER cards.
const { KINDS, ALLOW_LABEL, planAnswer, digitFor, rememberOption } = require('./answer-keys');
const { openCalls, hasResult, sameCall } = require('./pending-call');
const hint = require('./waiting-hint');

/** A listing at most this old will do for the read-only check that enables a card's buttons (AR-4: within 300 ms p95). */
const CHECK_AGE_MS = 300;
/** Cards remembered as answered or unconfirmed (a card id is never reused, so an old one falling out cannot be answered: its call is long gone). */
const MAX_LEDGER = 200;

/** The choices that need the live label layout of the dialog to pick their digit. */
const NEEDS_SIGNATURE = Object.freeze(['approve', 'answer']);

class AnswerGateway {
  /**
   * `channel` is the InputChannel; `enabled()` is the setting `familiar.cards.keyAnswers`; `needs(sessionId)` resolves the job file's `needs`
   * line or undefined; `cliVersion()` the installed CLI's version (the job file's lines were observed on one range; an unknown version identifies nothing); `signature(sessionId, call)` reads the screen and resolves the matched dialog signature or undefined
   * (dialog-reader.js): NO key is written without it; `readable()` says whether the screen can be read at all here; `open` is an OpenCalls reader over the session's transcript and its sub-agents'
   * (without it only the session's own transcript is read). `shown(sessionId, calls)` reads the screen once and resolves `{ call, signature }` when the
   * dialog on it is the own dialog of exactly one of `calls` (dialog-reader.js `readAny`), else undefined: with several open calls it is the only
   * way to tell which one the CLI asks about. Every dependency may reject: a failed read refuses the answer.
   */
  constructor({ channel, enabled = () => true, needs = async () => undefined, signature = async () => undefined, shown = async () => undefined, readable = () => true, cliVersion = () => undefined, open }) {
    this.channel = channel;
    this.open = open || {
      list: async (sessionId) => ({ calls: openCalls(await channel.records(sessionId)), complete: true }),
      answered: async (sessionId, callId) => hasResult(await channel.records(sessionId), callId),
    };
    this.enabled = enabled;
    this.needs = needs;
    this.signature = signature;
    this.shown = shown;
    this.readable = readable;
    this.cliVersion = cliVersion;
    this.ledger = new Map();
  }

  /**
   * The pre-flight (plan 3.4, steps 2 to 5): resolves `{ ok: true, jobId }` or `{ ok: false, reason }`. `pre` is the precondition of a planned
   * answer. Reasons: `unreadable`, `noLive`, `notWaiting` (the row says nothing waits: a stray key would become a draft), `kind` (it waits for
   * something else), `call` (no single unresolved call, or not the one the card shows), `identity` (the key grants and the job file does not confirm which request is open),
   * `signature`, `screen` (right before a write: the screen does not show that call's dialog, or cannot be read). On success `identified` says whether the open request was confirmed (the card offers Allow only then).
   */
  async preflight(sessionId, pre, { maxAgeMs, fresh }) {
    let row;
    try {
      row = await this.channel.row(sessionId, { maxAgeMs, fresh });
    } catch {
      return { ok: false, reason: 'unreadable' };
    }
    if (!row || !row.jobId) return { ok: false, reason: 'noLive' };
    const raw = row.row || row;
    const situation = hint.classify(raw);
    if (situation === 'none') return { ok: false, reason: 'notWaiting' };
    if (!hint.agrees(situation, pre.kind) || raw.waitingFor !== pre.waitingFor || raw.status !== 'waiting') return { ok: false, reason: 'kind' };
    // One open call of the whole session, sub-agents included, is the prompt. With several, only the screen tells them apart (below).
    const { calls, complete } = await this.open.list(sessionId, { since: raw.startedAt || 0 });
    const several = calls.length > 1;
    if (!complete || !calls.length || (!several && !sameCall(calls[0], pre))) return { ok: false, reason: 'call' };
    // Which request is open, from the CLI's own job file. A line that is missing, unreadable or of another shape means "not identified": Esc may still go, nothing that grants may.
    let needsLine;
    try {
      needsLine = await this.needs(sessionId);
    } catch {
      needsLine = undefined;
    }
    // The screen is read last, right before the write when `fresh` (every key needs it, Esc included). With several open calls it is read for
    // every pre-flight, after everything else: the dialog on it must be the own dialog of exactly one of them, and that one must be the card's
    // (security review KR-1: a look taken earlier may show A while B's queued dialog is up by the time the key goes).
    let call = several ? undefined : calls[0];
    let signature;
    if (several) {
      const seen = await this.whichShown(sessionId, calls);
      if (!seen || !sameCall(seen.call, pre)) return { ok: false, reason: 'call' };
      ({ call, signature } = seen);
      if (signature.tool !== call.name) return { ok: false, reason: 'screen' };
    } else if (pre.signed || fresh) {
      try {
        signature = await this.signature(sessionId, call);
      } catch {
        signature = undefined;
      }
      if (fresh && (!signature || signature.tool !== call.name)) return { ok: false, reason: 'screen' };
    }
    const confirmed = hint.needsConfirms(needsLine, call, this.cliVersion()) || hint.signatureConfirms(signature, call);
    // Among several calls a key that grants also needs proof that every other open call is not asking (hook evidence by tool_use id): when the
    // CLI shows B's dialog the moment A is answered elsewhere, only Esc may land on the wrong one.
    const identified = confirmed && (!several || this.othersSettled(sessionId, calls, call));
    if (pre.identified && !identified) return { ok: false, reason: 'identity' };
    if (pre.signed && digitFor(signature, pre.label) !== pre.digit) return { ok: false, reason: 'signature' };
    // Allow writes "1": option 1 of the dialog on the screen must be the plain "Yes".
    if (fresh && !pre.signed && pre.identified && digitFor(signature, ALLOW_LABEL) !== 1) return { ok: false, reason: 'screen' };
    return { ok: true, jobId: row.jobId, identified, ...(several ? { several: calls.map((c) => c.id) } : {}) };
  }

  /**
   * `settled(sessionId, callIds)` resolves true only when the hook evidence (by tool_use id) says each of those calls was decided, so none of
   * them can be asking. Set by the host that keeps that evidence; without it no key that grants goes among several calls.
   */
  setEvidence(settled) {
    this.settled = settled;
  }

  othersSettled(sessionId, calls, call) {
    if (typeof this.settled !== 'function') return false;
    try {
      return this.settled(sessionId, calls.filter((c) => c !== call).map((c) => c.id)) === true;
    } catch {
      return false;
    }
  }

  /** For a card: which of several open `calls` the dialog on the screen asks about, `{ call, signature }`, or undefined. Off with the setting. */
  which(sessionId, calls) {
    if (!this.enabled() || !Array.isArray(calls) || calls.length < 2) return Promise.resolve(undefined);
    return this.whichShown(sessionId, calls);
  }

  /** `{ call, signature }` of the one call of `calls` whose own dialog the screen shows, or undefined (none, two, or a read that failed). */
  async whichShown(sessionId, calls) {
    try {
      const seen = await this.shown(sessionId, calls);
      return seen && seen.call && seen.signature && calls.includes(seen.call) ? seen : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * The read-only check that enables a card's buttons: the same pre-flight with no key. Writes nothing; with several open calls it reads the screen
   * (a read-only attach at the session's own size, as `offer` does).
   */
  check(sessionId, card) {
    if (!card || !Object.prototype.hasOwnProperty.call(KINDS, card.kind) || !card.callId || !card.fingerprint) return Promise.resolve({ ok: false, reason: 'call' });
    const pre = { kind: card.kind, waitingFor: KINDS[card.kind], callId: card.callId, fingerprint: card.fingerprint, identified: false, signed: false };
    return this.preflight(sessionId, pre, { maxAgeMs: CHECK_AGE_MS });
  }

  /**
   * The "don't ask again" row that the dialog on the screen shows for card `card`'s own call, as `{ n, label, local }` (answer-keys.js
   * `rememberOption`), or undefined: another open call, a screen that does not match, or no such row. Reads the screen; writes nothing.
   */
  async offer(sessionId, card, { since = 0 } = {}) {
    if (!this.enabled() || !card || card.kind !== 'permission') return undefined;
    const { calls, complete } = await this.open.list(sessionId, { since });
    const [call] = calls;
    if (!complete || calls.length !== 1 || !sameCall(call, card)) return undefined;
    const signature = await this.signature(sessionId, call);
    return signature && signature.tool === call.name ? rememberOption(signature) : undefined;
  }

  /** True when, after the key, `callId` is still open and another of the calls open before it (`before`, ids) is not: that call took the key. A failed read is false. */
  async otherResolved(sessionId, callId, before) {
    try {
      const { calls, complete } = await this.open.list(sessionId, {});
      const open = new Set(calls.map((c) => c.id));
      return complete && open.has(callId) && before.some((id) => id !== callId && !open.has(id));
    } catch {
      return false;
    }
  }

  /** True once the prompt of `callId` is gone: its result is in the transcript, or the row no longer waits. A failed read is never proof. */
  async resolved(sessionId, callId) {
    if (await this.open.answered(sessionId, callId)) return true;
    try {
      const row = await this.channel.row(sessionId, { maxAgeMs: CHECK_AGE_MS });
      return Boolean(row) && hint.classify(row.row || row) === 'none';
    } catch {
      return false;
    }
  }

  remember(cardId, state) {
    this.ledger.delete(cardId);
    if (state) this.ledger.set(cardId, state);
    for (const old of [...this.ledger.keys()].slice(0, Math.max(0, this.ledger.size - MAX_LEDGER))) this.ledger.delete(old);
  }

  /**
   * Answer card `card` with `choice` (`{ choice, label? }`, built by the host from its own stored card; `label` is the stored label of the picked
   * option, never page text). ONE key per card id, for good (plan R-3, security review F-3): a second click while one is in flight is `busy`, and a click on a card that was
   * answered or ended `unconfirmed` is `used`. Another key for the same prompt needs a new card, which the host draws only after a new pre-flight
   * confirmed that the prompt is still open, and which the user clicks again. Resolves the channel's `{ status, reason? }` (`answered`, `unconfirmed`, `refused`, `noLive`, `failed`).
   */
  async answer(sessionId, card, choice) {
    if (!this.enabled()) return { status: 'refused', reason: 'off' };
    const state = this.ledger.get(card.id);
    if (state === 'inflight') return { status: 'refused', reason: 'busy' };
    if (state === 'answered' || state === 'unconfirmed') return { status: 'refused', reason: 'used' };
    let signature;
    if (NEEDS_SIGNATURE.includes(choice.choice)) {
      try {
        signature = await this.signature(sessionId, undefined);
      } catch {
        return { status: 'refused', reason: 'unreadable' };
      }
    }
    const planned = planAnswer(card, choice, signature);
    if (!planned) return { status: 'refused', reason: 'nokey' };
    if (this.ledger.get(card.id) === 'inflight') return { status: 'refused', reason: 'busy' };
    this.remember(card.id, 'inflight');
    let result;
    try {
      let several;
      result = await this.channel.answer(sessionId, planned, {
        preflight: async (options) => {
          const checked = await this.preflight(sessionId, planned.precondition, options);
          if (checked.several) several = checked.several;
          return checked;
        },
        // Among several calls only the card's own call getting its result is proof: the row leaving the prompt may be another call's doing.
        confirm: () => (several ? this.open.answered(sessionId, card.callId) : this.resolved(sessionId, card.callId)),
      });
      if (several && result.status === 'unconfirmed' && await this.otherResolved(sessionId, card.callId, several)) result = { status: 'misdirected' };
    } catch {
      result = { status: 'failed' };
    }
    this.remember(card.id, result.status === 'answered' ? 'answered' : ['unconfirmed', 'misdirected'].includes(result.status) ? 'unconfirmed' : undefined);
    return result;
  }
}

module.exports = { AnswerGateway, CHECK_AGE_MS, MAX_LEDGER };
