'use strict';
// The host side of the held queue of the Familiar chat panel (core: send-queue.js; page: webview/queue.js). While a session works, a message is not
// written into the CLI: it is held here as its own item, kept in the editor's saved state so a reload keeps it, and drawn above the box. When the
// turn ends the first item goes out through the normal send path, then the next one after the next turn, in order. A session that waits for an
// answer is never written to, so its items wait. Each item can be sent now (written to the CLI as typed, as a message typed during a turn is),
// edited in place, or removed with an undo. Only the window that holds the session for writing sends (a read-only panel never does).
const logic = require('../core/composer-logic');
const attachments = require('../core/composer-attachments');
const path = require('path');
const { createClaims } = require('../core/auto-compact-claims');
const panelProtocol = require('../core/panel-protocol');
const protocol = require('../core/composer-protocol');
const { SendQueue, mergeSaved, savedView, goesByItself } = require('../core/send-queue');
const { SENT_KEEP_MS } = require('../core/client-store');
const { isWaiting, turnRunning } = require('../core/input-channel');
const { NOOP } = require('./lifecycle');

/** The Memento key of `{ session id: [items] }`. */
const QUEUE_KEY = 'familiar.sendQueue';
/** The Memento key of `{ session id: { item id: time it left the queue } }`, what tells another window that an item was removed. */
const REMOVED_KEY = 'familiar.sendQueue.removed';
/** A removal is remembered this long, and at most this many per session. */
const REMOVED_KEEP_MS = 24 * 60 * 60 * 1000;
const REMOVED_KEEP = 200;
/** How often a held queue looks at its session; the timer exists only while something is held. */
const POLL_MS = 1000;
/** After an item went out, the next waits this long at least: the turn it starts may not show as working yet. */
const HOLD_MS = 8000;
/** A claim is kept a day longer than the client keeps its message, so the host can always say whether that was typed. */
const CLAIM_KEEP_MS = SENT_KEEP_MS + 24 * 60 * 60 * 1000;
/** What the claims of messages are filed under, whatever session each is for. */
const MESSAGE = 'message';
/** A removed item can be put back for this long, and at most this many are kept. */
const UNDO_KEEP_MS = 30000;
const UNDO_KEEP = 10;
/** Refused messages whose page has not said yet whether its box took the text back: it says so at once, so few are ever open. */
const REFUSED_KEEP = 20;
/** The longest a send waits to confirm that the session still works, and how old the listing it accepts may be. */
const CHECK_MS = 300;
const CHECK_AGE_MS = 500;

const isCommand = (text) => text.trim().startsWith('/');

/** The words of `item` as they are typed, with the mentions of its files: what the transcript will say. */
const typedText = (item) => attachments.withMentions(logic.sanitize(item.text), [...item.files.map((f) => f.path), ...item.named]);

class PanelQueue {
  /** `composer` is the PanelComposer; `timers` and `clock` are test seams. */
  constructor({ composer, memento, clock = Date.now, timers = { set: setInterval, clear: clearInterval } }) {
    this.composer = composer;
    this.memento = memento;
    this.clock = clock;
    this.timers = timers;
    this.entries = new WeakMap();
    /** The panels whose poll runs. */
    this.live = new Set();
    /** What this window last wrote and what left a queue here, by session: the editor can read a window an older value than it wrote. */
    this.own = new Map();
    this.gone = new Map();
    /** One claim per item written, shared by every window, so an item two windows hold is written once. */
    this.claims = createClaims(composer.claimsDir ? path.join(composer.claimsDir, 'queue') : undefined);
    /** The last change of a claim: the next look comes after it. */
    this.finishing = Promise.resolve();
    /** A tab with no session yet (a new session that is starting, or that failed to start) is not ready: messages sent then are held and go out, in order, once it is (the poll sends them). */
    this.notReady = (entry) => !entry.state.sessionId;
  }

  /** The held state of one panel. */
  of(entry) {
    let held = this.entries.get(entry);
    if (!held) {
      held = { queue: new SendQueue(), outbox: new Map(), removed: [], refused: new Map(), timer: undefined, loaded: false, releasing: false, holdUntil: 0, base: new Map(), dispatching: new Set() };
      this.entries.set(entry, held);
    }
    return held;
  }

  register(router) {
    router
      .on('queue.sendNow', (e, m) => this.sendNow(e, m.id))
      .on('queue.edit', (e, m) => this.edit(e, m.id, m.text))
      .on('queue.remove', (e, m) => this.remove(e, m.id))
      .on('queue.undo', (e, m) => this.undo(e, m.id));
    return this;
  }

  // ---------- keeping it ----------

  /** Where the items of this tab are kept: its session, else its draft (a new session that is still starting survives a reload). */
  keyOf(entry) {
    return entry.state.sessionId || (entry.state.draftId ? `draft:${entry.state.draftId}` : undefined);
  }

  /** The page is ready: read what was held for this session (once), and draw it. */
  onReady(entry) {
    const held = this.of(entry);
    const key = this.keyOf(entry);
    if (!held.loaded && key && this.memento) {
      held.loaded = true;
      const saved = this.savedOf(key);
      if (saved.length) {
        const list = new SendQueue(saved).list();
        held.base = new Map(list.map((i) => [i.id, i.sentAt !== undefined || i.unconfirmed === true]));
        held.baseKey = key;
        held.loadRun = this.load(entry, list).catch(NOOP);
      }
    }
    this.post(entry);
    this.watch(entry);
  }

  post(entry) {
    const items = this.of(entry).queue.list().map((i) => ({ id: i.id, text: i.text.slice(0, protocol.MAX_SEND_CHARS), files: i.files.map((f) => ({ kind: f.kind, name: f.name })), unconfirmed: i.unconfirmed === true, unsent: i.unsent === true }));
    this.composer.panels.post(entry, panelProtocol.message('queue.items', { items }));
  }

  /** How many items are kept for session `sessionId`. O(1). */
  countOf(sessionId) {
    return this.memento ? this.savedOf(sessionId).length : 0;
  }

  /** The record of what left the queue of `key`. O(record). */
  removedOf(key) {
    return { ...(this.memento.get(REMOVED_KEY) || {})[key], ...this.gone.get(key) };
  }

  /** What is saved for `key` (savedView). O(items). */
  savedOf(key) {
    const read = (this.memento.get(QUEUE_KEY) || {})[key];
    return savedView(Array.isArray(read) ? read : [], this.own.get(key) || [], this.removedOf(key));
  }

  /** Store `items` under `key`, with every other session this window wrote as it should be, not as an older read has it. O(items). */
  store(key, items, drop) {
    const map = { ...(this.memento.get(QUEUE_KEY) || {}) };
    this.own.set(key, items);
    for (const [other, kept] of this.own) {
      const now = other === key ? kept : this.savedOf(other);
      if (now.length) map[other] = now;
      else delete map[other];
    }
    if (drop) {
      delete map[drop];
      this.own.delete(drop);
    }
    return this.memento.update(QUEUE_KEY, map);
  }

  /** Old claims go; called once per window. */
  sweep() {
    return this.claims.sweep(CLAIM_KEEP_MS);
  }

  /** The session was deleted or dismissed: what was held for it is dropped, with the files the queue made for it. O(items). */
  discard(sessionId) {
    const { input } = this.composer;
    if (typeof input.leave === 'function') input.leave(sessionId);
    if (!this.memento) return;
    const items = this.savedOf(sessionId);
    if (!items.length) return;
    this.composer.removeFiles(items.flatMap((i) => i.files || []));
    this.recordRemoved(sessionId, items.map((i) => i.id));
    this.store(sessionId, []).then(NOOP, NOOP);
  }

  async save(entry) {
    const key = this.keyOf(entry);
    if (!this.memento || !key) return;
    const held = this.of(entry);
    // The base describes what is stored under one key: a draft that became a session starts from none, or its items would count as lost.
    const known = held.baseKey === key ? held.base : new Map();
    const mine = [...held.queue.toJSON(), ...held.outbox.values()];
    const here = new Set(mine.map((i) => i.id));
    const removed = this.recordRemoved(key, [...known.keys()].filter((id) => !here.has(id)));
    const { items, lost, base } = mergeSaved(known, this.savedOf(key), mine, removed);
    held.base = base;
    held.baseKey = key;
    // Once the draft is a session, what was kept for the draft is dropped.
    const stored = this.store(key, items, entry.state.sessionId ? entry.draftKey : undefined);
    if (lost.length) {
      for (const id of lost) {
        held.queue.remove(id);
        held.outbox.delete(id);
      }
      this.post(entry);
    }
    await stored;
  }

  /** Add `ids` to the record of what left the queue of `key`, drop what is too old, and resolve the record. O(record). */
  recordRemoved(key, ids) {
    if (!ids.length) return this.removedOf(key);
    const now = this.clock();
    const kept = Object.entries(this.removedOf(key)).filter(([id, at]) => now - at < REMOVED_KEEP_MS && !ids.includes(id));
    const record = Object.fromEntries([...kept, ...ids.map((id) => [id, now])].slice(-REMOVED_KEEP));
    this.gone.set(key, record);
    this.memento.update(REMOVED_KEY, { ...this.memento.get(REMOVED_KEY), ...Object.fromEntries(this.gone) }).then(NOOP, NOOP);
    return record;
  }

  changed(entry) {
    this.post(entry);
    this.save(entry).catch(NOOP);
    this.watch(entry);
  }

  /** The draft of this tab became a session: what was held is now kept under its id and goes out when it is free. */
  attached(entry, draftId) {
    entry.draftKey = `draft:${draftId}`;
    this.of(entry).loaded = true;
    this.changed(entry);
  }

  /** The tab's job went on under a new session id (`/clear`): what was held, and what still waits to be seen, goes with the tab, and the copy under the old id goes. */
  moved(entry, from) {
    const held = this.of(entry);
    const { input } = this.composer;
    if (from && typeof input.moved === 'function') input.moved(from, entry.state.sessionId).catch(NOOP);
    if (this.memento && from) {
      const before = this.savedOf(from);
      this.recordRemoved(from, [...held.base.keys()]);
      this.store(from, mergeSaved(held.base, before, []).items).then(NOOP, NOOP);
    }
    held.base = new Map();
    this.changed(entry);
    entry.draftKey = undefined;
  }

  // ---------- written, not yet seen ----------

  /**
   * What was saved: held items come back as they were; a written item not seen yet is looked up in the transcript (delivered: forgotten), else it
   * is tracked again (or, without a channel to track it, kept as not confirmed). Nothing saved is ever dropped unseen.
   */
  async load(entry, saved) {
    const held = this.of(entry);
    const written = saved.filter((i) => i.sentAt !== undefined);
    // What was never written still goes by itself within a day of being sent; a command never does over a reload.
    const now = this.clock();
    for (const item of saved.filter((i) => i.sentAt === undefined)) held.queue.add(item.unconfirmed || goesByItself(item, now) ? item : { ...item, unsent: true });
    // The machine that waited for the compaction is gone with the window that had it.
    held.queue.compactionFailed();
    const tried = held.queue.list().filter((i) => i.triedAt !== undefined).map((i) => ({ ...i, sentAt: i.triedAt }));
    await Promise.all([this.resume(entry, written), this.recheck(entry, tried)]);
  }

  /** Items kept as not confirmed: one that the transcript holds after all goes, the others go when their record shows. O(items) and one read of the transcript. */
  async recheck(entry, tried) {
    if (!tried.length || !entry.state.sessionId) return;
    const found = await this.lookUp(entry, tried);
    const { queue } = this.of(entry);
    // One the user changed meanwhile is another message now.
    for (const { id, triedAt } of queue.list()) if (found.has(id) && triedAt !== undefined) queue.remove(id);
    if (found.size) this.changed(entry);
  }

  /** The ids of `items` (each with its `sentAt`) that the session's transcript holds; the others are taken by their records from now on. */
  lookUp(entry, items) {
    const { input } = this.composer;
    if (typeof input.delivered !== 'function') return Promise.resolve(new Set());
    return input.delivered(entry.state.sessionId, items.map((item) => ({ ...item, text: typedText(item) }))).catch(() => new Set());
  }

  /** Message `id` as it was typed, when it is held here or was saved before its first key; else undefined. O(items). */
  typedOf(entry, id) {
    const held = this.of(entry);
    const saved = this.memento ? this.savedOf(this.keyOf(entry)) : [];
    const item = held.outbox.get(id) || [...held.queue.list(), ...new SendQueue(saved).list()].find((i) => i.id === id);
    return item && typedText(item);
  }

  /**
   * Look for `written` items (each with its `sentAt`) in the transcript: a delivered one is forgotten (`found(id)`), any other is tracked again, so it is
   * settled once it shows, or kept as not confirmed. Nothing is typed. O(items) and one read of the transcript.
   */
  async resume(entry, written, found_ = NOOP) {
    const held = this.of(entry);
    for (const item of written) held.outbox.set(item.id, item);
    this.changed(entry);
    if (!written.length) return;
    const { composer } = this;
    const sessionId = entry.state.sessionId;
    const found = await this.lookUp(entry, written);
    for (const item of written) {
      if (found.has(item.id)) {
        held.outbox.delete(item.id);
        this.finish(item.id);
        found_(item.id);
      } else if (typeof composer.input.adopt === 'function') {
        composer.state(entry).pending.set(item.id, { text: item.text, state: 'queued', files: item.files });
        composer.panels.post(entry, panelProtocol.message('input.pending', { items: [{ clientId: item.id, state: 'queued', text: item.text.slice(0, protocol.MAX_SEND_CHARS) }] }));
        composer.input.adopt(sessionId, item.id, typedText(item), item.sentAt);
        composer.sendPendingPictures(entry, item.id, item.text, item.files).catch(NOOP);
      } else this.unconfirmed(entry, item.id);
    }
    this.changed(entry);
    composer.track();
  }

  /** Resolves once what was saved for the session has been looked at. */
  loading(entry) {
    return Promise.resolve(this.of(entry).loadRun);
  }

  /** True when `id` is held here, or written and followed. O(items). */
  holds(entry, id) {
    const held = this.of(entry);
    return held.queue.has(id) || held.outbox.has(id);
  }

  /** Claim message `id` before its first key, by its id alone: the tab may show another session by the time someone asks. As `claims.take`. */
  async claim(id) {
    await this.finishing;
    return this.claims.take(MESSAGE, id, { at: this.clock() });
  }

  unclaim(id) {
    this.finishing = this.finishing.then(() => this.claims.release(MESSAGE, id));
    return this.finishing;
  }

  /** Message `id` is over: it is in the chat, was answered, or the user took it out. No page that still has it shows or sends it again. */
  finish(id) {
    this.finishing = this.finishing.then(() => this.claims.finish(MESSAGE, id));
    return this.finishing;
  }

  /** The claim of message `id` (`{ at, done }`), or undefined when no window has begun to type it. */
  async claimOf(id) {
    await this.finishing;
    return this.claims.read(MESSAGE, id);
  }

  /** No record of the transcript is this message's any more: the user changed its words or took it out. */
  unfollow(id) {
    const { input } = this.composer;
    if (typeof input.unfollow === 'function') input.unfollow(id);
  }

  /** Put `item` at the end of the queue as it is marked; the caller tells the page (`changed`). */
  wait(entry, item) {
    this.of(entry).queue.add(item);
  }

  /** A send of `id` ended without a key typed, and none will follow: it is Not sent, and a later try is a first one. True when it is held here. */
  async neverTyped(entry, id) {
    await this.unclaim(id);
    const held = this.of(entry);
    const at = held.queue.list().findIndex((i) => i.id === id && i.unconfirmed);
    if (at < 0) return false;
    const { item } = held.queue.remove(id);
    held.queue.add({ ...item, unconfirmed: false, unsent: true }, at);
    this.changed(entry);
    return true;
  }

  /** Keep `item` (`{ id, text, files, named }`) saved from before it is written until the transcript shows it; the copy of an earlier try counts too. */
  sending(entry, { triedAt, ...item }) {
    this.of(entry).outbox.set(item.id, { ...item, unconfirmed: false, sentAt: triedAt === undefined ? this.clock() : triedAt });
    this.save(entry).catch(NOOP);
  }

  /** Nothing was written for `id`. */
  forget(entry, id) {
    if (this.of(entry).outbox.delete(id)) this.save(entry).catch(NOOP);
  }

  /** The transcript shows `id`: it leaves the saved state, and the queue too when it was kept there as not confirmed. */
  seen(entry, id) {
    const held = this.of(entry);
    this.forget(entry, id);
    const kept = held.queue.list().find((i) => i.id === id);
    if (!kept || !kept.unconfirmed) return;
    held.queue.remove(id);
    this.save(entry).catch(NOOP);
    this.watch(entry);
    // A page with a list takes the row away in the step that draws the message (`settled`): told now, it would show neither for a moment.
    if (!(entry.tx && entry.tx.inited)) this.post(entry);
  }

  /** `id` was written or tried and is not in the transcript: it goes back above the box, marked, with its actions. True when it did. */
  unconfirmed(entry, id) {
    const held = this.of(entry);
    const item = held.outbox.get(id);
    if (!item) return false;
    held.outbox.delete(id);
    const { sentAt, ...rest } = item;
    held.queue.add({ ...rest, unconfirmed: true, triedAt: sentAt }, 0);
    this.composer.state(entry).pending.delete(id);
    this.changed(entry);
    return true;
  }

  // ---------- the poll that sends the next item ----------

  /** Run the timer while something is held; it ends by itself when the queue is empty or the panel is gone. */
  watch(entry) {
    const held = this.of(entry);
    if (held.timer !== undefined || !held.queue.first() || entry.disposed) return;
    held.timer = this.timers.set(() => {
      if (entry.disposed || !held.queue.first()) this.stop(entry);
      else this.pump(entry).catch(NOOP);
    }, POLL_MS);
    this.live.add(entry);
    // The poll never keeps the process alive by itself.
    if (held.timer && typeof held.timer.unref === 'function') held.timer.unref();
  }

  stop(entry) {
    const held = this.of(entry);
    if (held.timer !== undefined) this.timers.clear(held.timer);
    held.timer = undefined;
    this.live.delete(entry);
  }

  /** The session is free for the next item: live, ours to write to, not working, not waiting for an answer. */
  async free(entry, { duringTurn = false } = {}) {
    const { composer } = this;
    const sessionId = entry.state.sessionId;
    const state = composer.state(entry);
    // Nothing is released while a compaction is in flight: the CLI would take it into the context that is being compacted.
    if (!sessionId || !composer.active || this.notReady(entry) || state.auto.phase === 'compacting' || (state.facts || {}).readOnly) return false;
    // Nothing goes in while the mode is changed or may be looser than asked, and a switch that waits goes first.
    if (composer.messagesHeld(sessionId) || composer.stepping.has(sessionId)) return false;
    if (composer.waitingSwitch(sessionId)) {
      composer.applyWaiting(sessionId);
      return false;
    }
    const row = await composer.input.agentRow(sessionId, { maxAgeMs: POLL_MS - 200 }).catch(() => undefined);
    return Boolean(row) && (duringTurn || !turnRunning(row)) && !isWaiting(row);
  }

  /** Send the first item when the turn has ended (one per turn: the hold covers the moment before the new turn shows). O(1) per poll. */
  async pump(entry) {
    const held = this.of(entry);
    if (held.releasing || this.clock() < held.holdUntil || entry.disposed) return;
    held.releasing = true;
    try {
      const first = held.queue.first();
      // The failed message waits for its compaction.
      if (!first || first.afterCompaction || first.unconfirmed) return;
      // An item held with the Queue button waits for the end of the turn; any other one goes in as soon as the session can take it.
      if (!(await this.free(entry, { duringTurn: !first.manual }))) return;
      held.holdUntil = this.clock() + (first.manual ? HOLD_MS : POLL_MS);
      await this.dispatch(entry, first.id);
    } finally {
      held.releasing = false;
    }
  }

  // ---------- sending an item ----------

  /** Take `id` out of the queue and write it through the normal send path; an item that was refused goes back where it was. */
  async dispatch(entry, id, { again = false, written } = {}) {
    const held = this.of(entry);
    if (held.dispatching.has(id) || !held.queue.has(id)) return;
    held.dispatching.add(id);
    try {
      // The user's own resend of a message that was not confirmed replaces the claim of the first try.
      if (again) await this.unclaim(id);
      if ((await this.claim(id)) === 'taken') {
        // Another window wrote it: it leaves this one, and stays as that window stored it.
        held.queue.remove(id);
        held.base.delete(id);
        this.post(entry);
        return;
      }
      await this.write(entry, id, written);
    } finally {
      held.dispatching.delete(id);
    }
  }

  async write(entry, id, written = () => undefined) {
    const { composer } = this;
    const held = this.of(entry);
    const sessionId = entry.state.sessionId;
    const gone = held.queue.remove(id);
    if (!gone) {
      // Taken out by the user while it was being claimed.
      await this.finish(id);
      return;
    }
    const { unsent, ...item } = gone.item;
    this.sending(entry, item);
    this.changed(entry);
    const composerState = composer.state(entry);
    composerState.pending.set(item.id, { text: item.text, state: 'sending', files: item.files.map((f) => ({ ...f })) });
    composer.panels.post(entry, panelProtocol.message('input.pending', { items: [{ clientId: item.id, state: 'sending', text: item.text.slice(0, protocol.MAX_SEND_CHARS) }] }));
    composer.sendPendingPictures(entry, item.id, item.text, item.files).catch(NOOP);
    // Only a message that may have been typed carries the time: one that never was is typed afresh.
    const sending = composer.input.send(sessionId, typedText(item), { clientId: item.id, typedAt: item.unconfirmed ? item.triedAt : undefined });
    written();
    composer.track();
    const result = await sending;
    if (result.status === 'refused' || result.status === 'noLive' || result.status === 'detach') {
      // Nothing was written: the item goes back in its place, and the page draws it as queued again.
      await this.unclaim(item.id);
      composerState.pending.delete(item.id);
      // Back in the queue before the save: an item missing from a save counts as removed.
      // Over the user's draft in the CLI's box every try is refused until he clears it: Not sent, and typed only on a click.
      const paused = result.reason === 'draft' && !gone.item.unconfirmed;
      held.queue.add(paused ? { ...gone.item, unsent: true } : gone.item, gone.index);
      held.outbox.delete(item.id);
      this.changed(entry);
      if (result.status !== 'detach') composer.report(entry, undefined, result);
      return;
    }
    composer.recordOwners(sessionId, item.files).catch(NOOP);
    if (result.status === 'failed') {
      this.unconfirmed(entry, item.id);
      if (result.wrote === false) await this.neverTyped(entry, item.id);
    }
    composer.report(entry, item.id, result);
    composer.track();
  }

  // ---------- the page's actions ----------

  async sendNow(entry, id) {
    const held = this.of(entry);
    const facts = this.composer.state(entry).facts;
    const item = held.queue.list().find((i) => i.id === id);
    if (!item || !entry.state.sessionId || !this.composer.active) return;
    if (facts && facts.readOnly) {
      this.composer.noteUnreachable(entry, facts);
      return;
    }
    // The user's own Send now is a send: it takes its place among the messages, and a session that is not running is continued first.
    const turn = this.composer.takeTurn(entry);
    try {
      await turn.before;
      if (await this.composer.continueIfStopped(entry)) await this.dispatch(entry, id, { again: item.unconfirmed === true, written: turn.done });
    } finally {
      turn.done();
    }
  }

  edit(entry, id, text) {
    const held = this.of(entry);
    const item = held.queue.list().find((i) => i.id === id);
    if (!item || (!text.trim() && !item.files.length)) return;
    if (!held.queue.edit(id, text)) return;
    this.unfollow(id);
    this.changed(entry);
  }

  remove(entry, id) {
    const held = this.of(entry);
    const gone = held.queue.remove(id);
    if (!gone) return;
    const now = this.clock();
    held.removed = [{ ...gone, at: now }, ...held.removed.filter((r) => now - r.at < UNDO_KEEP_MS)];
    for (const old of held.removed.splice(UNDO_KEEP)) this.composer.removeFiles(old.item.files);
    this.finish(id);
    this.unfollow(id);
    this.changed(entry);
  }

  /** `msg` (a `composer.send` payload) was refused and its text goes back to the box; if that is taken, the page asks for the message with `undo`. */
  refused(entry, msg) {
    const { refused } = this.of(entry);
    refused.set(msg.clientId, msg);
    if (refused.size > REFUSED_KEEP) refused.delete(refused.keys().next().value);
  }

  /** Put `id` above the box: an item the user removed, back in its place, or a refused message whose text found the box taken. */
  undo(entry, id) {
    const held = this.of(entry);
    const refused = held.refused.get(id);
    if (refused) {
      held.refused.delete(id);
      this.composer.keepAbove(entry, refused);
      return;
    }
    const at = held.removed.findIndex((r) => r.item.id === id && this.clock() - r.at < UNDO_KEEP_MS);
    if (at < 0) return;
    const [back] = held.removed.splice(at, 1);
    this.unclaim(id);
    held.queue.add({ ...back.item, restored: this.clock() }, back.index);
    this.changed(entry);
    // Its record may have come while it was gone.
    if (back.item.triedAt !== undefined) this.recheck(entry, [{ ...back.item, sentAt: back.item.triedAt }]).catch(NOOP);
  }

  // ---------- holding a message sent during a turn ----------

  /**
   * True when a message must be held and not written: something is already held (the order stays), or the footer facts say the session works and a
   * fresh listing, asked for at most CHECK_MS, does not say otherwise (the facts can be a turn old, and a message sent right after a turn must not
   * wait for the poll). A listing that hangs counts as no answer: the facts stand. A command (a text starting with `/`) is never held: it runs as typed.
   */
  async shouldHold(entry, text, queue = false) {
    const held = this.of(entry);
    if (this.notReady(entry)) return true;
    const { sessionId } = entry.state;
    if (this.composer.messagesHeld(sessionId)) return true;
    // Between turns the switch that waits goes first; during one a message goes into it as always.
    if (this.composer.waitingSwitch(sessionId) && !(await this.turnGoesOn(sessionId))) return true;
    if (isCommand(text)) return false;
    if (this.composer.state(entry).auto.phase === 'compacting') return true;
    // Enter writes at once, as in the CLI (it takes the message into the running turn); only the Queue button holds.
    if (!queue) return false;
    if (held.queue.first()) return true;
    if ((this.composer.state(entry).facts || {}).working !== true) return false;
    const row = await this.rowSoon(sessionId);
    return !row || turnRunning(row);
  }

  /** The session's row from a listing asked for at most CHECK_MS, or undefined. */
  async rowSoon(sessionId) {
    let timer;
    const none = new Promise((resolve) => {
      timer = setTimeout(() => resolve(undefined), CHECK_MS);
    });
    try {
      return await Promise.race([this.composer.input.agentRow(sessionId, { maxAgeMs: CHECK_AGE_MS }).catch(() => undefined), none]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** True when a listing says that a turn runs now. */
  async turnGoesOn(sessionId) {
    const row = await this.rowSoon(sessionId);
    return Boolean(row) && turnRunning(row);
  }

  /** Hold `msg` (a `composer.send` payload): its attachments move into the item, the box is told, the page draws the item. */
  hold(entry, msg, named) {
    const { composer } = this;
    const sessionId = entry.state.sessionId;
    const state = composer.state(entry);
    const files = state.attachments.take(msg.attachments).map(({ kind, name, path, own }) => ({ kind, name, path, own: own === true }));
    this.of(entry).queue.add({ id: msg.clientId, text: msg.text, files, named, at: this.clock(), ...(msg.queue === true ? { manual: true } : {}) });
    if (sessionId) composer.recordOwners(sessionId, files).catch(NOOP);
    composer.panels.post(entry, panelProtocol.message('composer.attachments', { items: state.attachments.list() }));
    this.changed(entry);
  }

  // ---------- the message queued again after a compaction ----------

  /**
   * Hold `text`, the message that was too long, at the front of the queue until the compaction ends (it is older than anything held). Exactly as
   * typed: no editor mention is added. Resolves the item's id, so a compaction that was never started can drop it again.
   */
  holdForCompaction(entry, text) {
    const id = `h${this.clock().toString(36)}${(this.ids = (this.ids || 0) + 1).toString(36)}`;
    this.of(entry).queue.add({ id, text, files: [], named: [], afterCompaction: true }, 0);
    this.changed(entry);
    return id;
  }

  /** Take back an item held for a compaction that was never started. */
  drop(entry, id) {
    if (this.of(entry).queue.remove(id)) this.changed(entry);
  }

  compacted(entry) {
    if (this.of(entry).queue.compacted()) this.changed(entry);
  }

  compactionFailed(entry) {
    if (this.of(entry).queue.compactionFailed()) this.changed(entry);
  }

  dispose() {
    for (const entry of this.live) this.stop(entry);
    this.live.clear();
  }
}

module.exports = { PanelQueue, QUEUE_KEY, POLL_MS, HOLD_MS, UNDO_KEEP_MS };
