'use strict';
// The decision digest of the Familiar chat panel on the host side (briefs D2 and D3; spec docs/chat-panel/design/decision-digest.md). For each
// open panel one DigestIndex (src/core/digest-index.js) is fed from the session's transcript, in order, once per message: replies and prompts are
// read in batches by `TranscriptSession.digestBatch`, with a yield between batches, so a long session never blocks the host. The page learns the
// counts (`digest.counts`), the rows of the cards it draws (`digest.state`) and, while its dialog is open, every row (`digest.items`).
//
// What the page can ask (digest-protocol.js) is a key and an option index. The text that leaves here is built by digest-text.js from the item the
// host parsed itself and re-read at click time: a superseded, answered or unknown item sends nothing (0 bytes), a label with a hidden character is
// refused, and the page can never send, quote or insert a sentence of its choosing. A click that sends goes through the composer's own send path
// (the input channel: queue while the agent works, refusal while a prompt waits, the bubble as the user's own message); the draft and the chips are
// not touched. The panel never sends anything on parse, render, focus or a timer.
const panelProtocol = require('../core/panel-protocol');
const composerProtocol = require('../core/composer-protocol');
const { DigestIndex } = require('../core/digest-index');
const text = require('../core/digest-text');
const { wireRow } = require('../core/digest-wire');
const { NOOP } = require('./lifecycle');
const { E } = require('../core/transcript-index');

const DEFAULT_MODE = 'send';
const CLIENT_PREFIX = 'dg-';

/** What the host keeps for one panel's digest. */
class DigestState {
  constructor(seen, reading) {
    this.index = new DigestIndex();
    /** Entries of the session's index up to here were read (an entry index). */
    this.scanned = 0;
    this.epoch = -1;
    /** The last entry the digest read: `{ i, id }`, to notice a rewind that replaced it. */
    this.last = undefined;
    /** The transcript is being read (true from the start for a session, so the first counts do not claim an empty digest). */
    this.scanning = reading;
    this.queue = Promise.resolve();
    /** Keys of the cards the page draws, and whether its dialog is open. */
    this.watch = new Set();
    this.open = false;
    /** Sends on their way: key -> `{ clientId, text, rev, msg, state: 'sending' | 'queued' | 'sent' | 'failed' }` (`rev` the revision the user clicked, `msg` the reply that carried it). */
    this.local = new Map();
    /** Explanations asked for: key -> `{ clientId, text, from, at }` (`from` the transcript size at the click, `at` the entry of the prompt once it is there). */
    this.asked = new Map();
    /** Seen on this client: `rev key`. */
    this.seen = new Set(seen.map((s) => `${s.rev} ${s.key}`));
    this.lastCounts = '';
    this.lastRows = new Map();
    this.lastItems = '';
    this.count = 0;
  }
}

class PanelDigest {
  /**
   * `panels` gives `post(entry, message)`, `entries` (a Map by session id), `update(entry, patch)` and `onEmit(listener)`; `composer` is the PanelComposer (its `state(entry)`,
   * `input`, `note`, `report`, `track`, `refresh`, `retry`, observers); `enabled()` and `answerMode()` read the settings `familiar.digest.enabled`
   * and `familiar.digest.answerMode`; `yieldTurn()` is the pause between scan batches (a test seam).
   */
  constructor({ panels, composer, enabled = () => true, answerMode = () => DEFAULT_MODE, yieldTurn = () => new Promise((resolve) => setImmediate(resolve)) }) {
    this.panels = panels;
    this.composer = composer;
    this.enabled = enabled;
    this.answerMode = answerMode;
    this.yieldTurn = yieldTurn;
    this.counter = 0;
    composer.observers.delivery.add((sessionId, clientId, state) => this.onDelivery(sessionId, clientId, state));
    composer.observers.session.add((entry) => this.publish(entry));
  }

  /** Add the handlers of the page's `digest.*` messages to `router`. */
  register(router) {
    const guarded = (fn) => async (entry, msg) => {
      try {
        if (this.enabled() && !entry.disposed) await fn(entry, msg);
      } catch {
        // A handler that fails changes nothing the page shows; the next transcript event refreshes the rows.
      }
    };
    router
      .on('digest.watch', guarded((entry, msg) => this.onWatch(entry, msg)))
      .on('digest.open', guarded((entry, msg) => this.onOpen(entry, msg)))
      .on('digest.answer', guarded((entry, msg) => this.answer(entry, msg)))
      .on('digest.undo', guarded((entry, msg) => this.undo(entry, msg)))
      .on('digest.other', guarded((entry, msg) => this.other(entry, msg)))
      .on('digest.explain', guarded((entry, msg) => this.explain(entry, msg)))
      .on('digest.seen', guarded((entry, msg) => this.seen(entry, msg)))
      .on('digest.retry', guarded((entry, msg) => this.retry(entry, msg)));
    // The Decisions row of the Commands menu (a menu action named `digest`) opens the page's dialog, even when the footer chip is hidden.
    if (this.panels.onEmit) {
      this.subscription = this.panels.onEmit((event) => {
        if (!event || event.type !== composerProtocol.EVENTS.menuAction || event.row !== 'digest') return;
        const entry = this.panels.entries.get(event.sessionId);
        if (entry && !entry.disposed && this.enabled()) this.panels.post(entry, panelProtocol.message('digest.show', {}));
      });
    }
    this.composer.handle('digest');
    return this;
  }

  dispose() {
    if (this.subscription) this.subscription.dispose();
    this.subscription = undefined;
  }

  state(entry) {
    if (!entry.dg) entry.dg = new DigestState((entry.state.digest && entry.state.digest.seen) || [], Boolean(entry.state.sessionId));
    return entry.dg;
  }

  drop(entry) {
    entry.dg = undefined;
  }

  /** The page is ready (or rebuilt): it will send `digest.watch` again; the counts go now. */
  onReady(entry) {
    if (!this.enabled()) {
      if (this.panels.mark) this.panels.mark(entry, 'digest', false);
      // The page learns that the digest is off and draws every block as ordinary code.
      this.panels.post(entry, panelProtocol.message('digest.counts', { waiting: 0, decided: 0, scanning: false, enabled: false }));
      return;
    }
    const dg = this.state(entry);
    dg.lastCounts = '';
    dg.lastItems = '';
    dg.lastRows.clear();
    dg.watch.clear();
    dg.open = false;
    this.publish(entry);
  }

  // ---------- reading the transcript ----------

  /** The transcript list was (re)built: read it from the start when it is a new list, or what came since. */
  onInit(entry) {
    if (!this.enabled()) return;
    this.scan(entry);
  }

  /** New records were appended. */
  onGrow(entry) {
    if (!this.enabled()) return;
    this.scan(entry);
  }

  /** One scan at a time per panel; a scan that is asked for while one runs runs after it. */
  scan(entry) {
    const dg = this.state(entry);
    dg.queue = dg.queue.then(() => this.scanNow(entry, dg)).catch(NOOP);
    return dg.queue;
  }

  /** Read the entries not read yet in batches. Time O(bytes of the replies read); the page is told after each batch. */
  async scanNow(entry, dg) {
    const tx = entry.tx;
    if (!tx || !tx.inited || entry.disposed) return;
    const { session } = tx;
    if (dg.epoch !== session.epoch || this.rewound(session, dg)) {
      dg.index.reset();
      dg.local.clear();
      dg.asked.clear();
      dg.epoch = session.epoch;
      dg.scanned = 0;
      dg.last = undefined;
    }
    dg.scanning = true;
    try {
      while (dg.scanned < session.size) {
        const { entries, next } = await session.digestBatch(dg.scanned, dg.index.hasOpen() || dg.asked.size > 0);
        if (entry.disposed || entry.dg !== dg || session.epoch !== dg.epoch) return;
        for (const e of entries) {
          // One message that cannot be read yields nothing and the scan goes on: a hostile reply must not blind the digest for the rest of the session.
          try {
            this.feed(dg, e);
          } catch (err) {
            console.error('Familiar digest: a message could not be read:', err && err.message);
          }
        }
        if (entries.length) dg.last = { i: entries[entries.length - 1].i, id: entries[entries.length - 1].id };
        dg.scanned = next;
        this.settleAsked(session, dg, entries);
        this.publish(entry);
        if (dg.scanned < session.size) await this.yieldTurn();
      }
    } finally {
      // Whatever ended the scan, the page is not left reading forever.
      dg.scanning = false;
      this.publish(entry);
    }
  }

  /**
   * An explanation is no longer awaited once a reply stands after its prompt: the prompt is found among the prompts of `entries`, the reply
   * is any later message of the agent (it need not hold a digest). O(asked x new entries).
   */
  settleAsked(session, dg, entries) {
    for (const [key, asked] of dg.asked) {
      if (asked.at === undefined) {
        const prompt = entries.find((e) => e.kind === 'user' && e.i >= asked.from && e.text.trim() === asked.text);
        if (prompt) asked.at = prompt.i;
      }
      if (asked.at === undefined) continue;
      for (let i = asked.at + 1; i < session.size; i += 1) {
        const { kind } = session.index.entries[i];
        if (kind === E.ASSISTANT || kind === E.LARGE) {
          dg.asked.delete(key);
          break;
        }
      }
    }
  }

  /** True when the last entry the digest read is no longer at its place (a rewind replaced the branch). */
  rewound(session, dg) {
    if (!dg.last) return dg.scanned > session.size;
    return dg.scanned > session.size || session.index.idOf(dg.last.i) !== dg.last.id;
  }

  feed(dg, e) {
    if (e.kind === 'assistant') {
      dg.index.addAssistant({ id: e.id, at: e.at, text: e.text });
      return;
    }
    // A send queued while the agent worked can land after the item changed: the index then does not take it for an answer of the newer revision.
    // An id that ends in `:` or starts like another id is ambiguous in the text alone: this client's own send for exactly this text names its item.
    const own = [...dg.local].find(([, local]) => local.text === e.text.trim());
    const hit = (own && dg.index.matchKey(e.text, own[0])) || dg.index.match(e.text);
    const rev = dg.index.addUser({ id: e.id, at: e.at, text: e.text, key: own && own[0], sentMsg: (key) => (dg.local.get(key) || {}).msg });
    if (!rev) {
      if (hit && dg.index.stale.get(hit.rev.item.key) === hit.rev.id) dg.local.delete(hit.rev.item.key);
      return;
    }
    // A prompt that answers an item this panel has a send for is this panel's own; any other is the terminal's or another client's.
    if (dg.local.has(rev.item.key)) rev.answer.own = true;
    dg.local.delete(rev.item.key);
  }

  // ---------- what the page sees ----------

  seenOf(dg) {
    return (key, msg) => dg.seen.has(`${msg} ${key}`);
  }

  /** `{ ok, why }`: whether the session takes a message now (nothing is guessed: no facts yet is live, as the footer says). */
  ctxOf(entry) {
    const facts = this.composer.state(entry).facts;
    if (!facts) return { ok: Boolean(entry.state.sessionId) && this.composer.active };
    if (facts.waiting) return { ok: false, why: 'waiting' };
    if (!facts.live || facts.readOnly) return { ok: false, why: 'ended' };
    return { ok: true };
  }

  rowFor(entry, dg, row, ctx) {
    const local = dg.local.get(row.key);
    return wireRow(row, local && local.rev === row.rev ? local : undefined, { ...ctx, asked: dg.asked.has(row.key) });
  }

  /** Tell the page what changed: the counts, the watched rows that differ from the last push, and every row while the dialog is open. */
  publish(entry) {
    if (!this.enabled() || entry.disposed) return;
    const dg = this.state(entry);
    const seen = this.seenOf(dg);
    const counts = { ...dg.index.counts(seen), scanning: dg.scanning, enabled: true };
    // The tab's badge follows the questions that wait, ready page or not (a hidden tab keeps its scan results).
    if (this.panels.mark) this.panels.mark(entry, 'digest', counts.waiting > 0);
    if (!entry.ready) return;
    const signature = JSON.stringify(counts);
    if (signature !== dg.lastCounts) {
      dg.lastCounts = signature;
      this.panels.post(entry, panelProtocol.message('digest.counts', counts));
    }
    const ctx = this.ctxOf(entry);
    const changed = [];
    for (const key of dg.watch) {
      const row = dg.index.row(key, seen);
      // A key the transcript does not hold is reported once the transcript was read (until then it may only be late).
      if (!row && dg.scanning) continue;
      const wired = row ? this.rowFor(entry, dg, row, ctx) : { key, state: 'missing' };
      const sig = JSON.stringify(wired);
      if (dg.lastRows.get(key) !== sig) {
        dg.lastRows.set(key, sig);
        changed.push(wired);
      }
    }
    if (changed.length) this.panels.post(entry, panelProtocol.message('digest.state', { rows: changed }));
    if (dg.open) this.postItems(entry, dg, ctx);
  }

  postItems(entry, dg, ctx) {
    const seen = this.seenOf(dg);
    const rows = dg.index.rows(seen).map((row) => this.rowFor(entry, dg, row, ctx));
    // Only a change is posted (the same rows again would cost the page a pass over every row for nothing).
    const signature = JSON.stringify([rows, dg.scanning]);
    if (signature === dg.lastItems) return;
    dg.lastItems = signature;
    this.panels.post(entry, panelProtocol.message('digest.items', { rows, scanning: dg.scanning }));
  }

  onWatch(entry, msg) {
    const dg = this.state(entry);
    dg.watch = new Set(msg.keys);
    for (const key of [...dg.lastRows.keys()]) if (!dg.watch.has(key)) dg.lastRows.delete(key);
    this.publish(entry);
  }

  onOpen(entry, msg) {
    const dg = this.state(entry);
    dg.open = msg.open;
    dg.lastItems = '';
    if (dg.open) this.postItems(entry, dg, this.ctxOf(entry));
  }

  // ---------- clicks ----------

  /**
   * The latest revision of `key` when it can still be acted on: not answered, not superseded, and the very revision the page drew (`rev`). Any other
   * click is stale (the item changed since the user read it, or the page made the revision up): nothing is sent, the page gets the rows again and
   * the user is told to look again (risk R-D13).
   */
  live(entry, dg, key, rev) {
    const found = dg.index.find(key);
    if (found && !found.answer && !found.superseded && found.id === rev) return found;
    this.publishNow(entry, dg);
    if (found && found.id !== rev && !found.answer) this.composer.note(entry, 'digest.stale', 'info');
    return undefined;
  }

  /** Push the row of every watched key again, whatever was pushed before (a refused click: the page may show stale buttons). */
  publishNow(entry, dg) {
    dg.lastRows.clear();
    dg.lastCounts = '';
    dg.lastItems = '';
    this.publish(entry);
  }

  /** Put `value` in the composer at the caret (after a blank line when a draft exists) and focus it. Nothing is sent. */
  insert(entry, value) {
    this.panels.post(entry, panelProtocol.message('composer.insert', { text: value, focus: true }));
  }

  /** An option button. Plain click: send (or, with `familiar.digest.answerMode` = draft, insert); Shift: insert. Single flight per key. */
  async answer(entry, msg) {
    const dg = this.state(entry);
    const rev = this.live(entry, dg, msg.key, msg.rev);
    const value = rev ? text.answerText(rev.item, msg.option) : undefined;
    if (!value) return;
    // The route is the host's: the user's setting `draft` wins over anything the page asks for; a label that is long, holds a mention token, a command
    // or a newline goes to the composer for the user to read and send; only otherwise may the page choose (Shift asks for the draft, nothing asks for send over it).
    const draft = this.answerMode() === 'draft' || text.needsReview(rev.item.options[msg.option].label) || msg.mode === 'draft';
    if (draft) {
      this.insert(entry, value);
      return;
    }
    const sent = dg.local.get(msg.key);
    if (sent && sent.rev === rev.id && sent.state !== 'failed') return;
    if (!this.ctxOf(entry).ok) {
      this.publishNow(entry, dg);
      return;
    }
    await this.send(entry, dg, msg.key, value, rev);
  }

  /** A new client id for a message the digest sends. */
  nextClientId() {
    this.counter += 1;
    return `${CLIENT_PREFIX}${this.counter}`;
  }

  /**
   * Send `value` through the composer's path: the bubble shows at once, the channel queues, refuses or delivers. Resolves to the channel's
   * result, or undefined when the panel is gone. A refused send takes its bubble back and writes nothing into the box.
   */
  async deliver(entry, dg, value, clientId) {
    const composer = this.composer.state(entry);
    composer.pending.set(clientId, { text: value, state: 'sending' });
    this.panels.post(entry, panelProtocol.message('input.pending', { items: [...composer.pending].map(([id, p]) => ({ clientId: id, state: p.state, text: p.text })) }));
    this.publish(entry);
    const sending = this.composer.input.send(entry.state.sessionId, value, { clientId });
    this.composer.track();
    const result = await sending;
    if (entry.disposed || entry.dg !== dg) return undefined;
    if (result.status === 'refused' || result.status === 'noLive') {
      composer.pending.delete(clientId);
      this.panels.post(entry, panelProtocol.message('input.dropped', { clientId }));
      this.composer.report(entry, undefined, result);
    } else if (result.status === 'failed') this.composer.report(entry, undefined, result);
    return result;
  }

  /** What every send ends with: follow the delivery, refresh the footer and tell the page. */
  sent(entry) {
    this.composer.track();
    this.composer.refresh(entry).catch(NOOP);
    this.publish(entry);
  }

  /** Send `value` for `key`: an answer to a question. */
  async send(entry, dg, key, value, rev) {
    const clientId = this.nextClientId();
    dg.index.clearStale(key);
    const local = { clientId, text: value, rev: rev.id, msg: rev.msg };
    dg.local.set(key, { ...local, state: 'sending' });
    const result = await this.deliver(entry, dg, value, clientId);
    if (!result) return;
    if (result.status === 'refused' || result.status === 'noLive') dg.local.delete(key);
    else if (result.status === 'failed') dg.local.set(key, { ...local, state: 'failed' });
    else if (dg.local.has(key)) dg.local.set(key, { ...local, state: result.status === 'queued' ? 'queued' : 'sent' });
    this.sent(entry);
  }

  /**
   * Explain: ask the agent to explain the item, as a message of the user's own. It marks nothing (not Seen, not answered, not undone). With
   * the draft answer mode, or a session that takes no message now, the text goes into the composer instead. Single flight per key.
   */
  async explain(entry, msg) {
    const dg = this.state(entry);
    const found = dg.index.find(msg.key);
    // Unlike an answer, an item that was answered or undone can still be explained; only another revision than the one read is refused.
    if (!found || found.superseded || found.id !== msg.rev) {
      this.publishNow(entry, dg);
      if (found) this.composer.note(entry, 'digest.stale', 'info');
      return;
    }
    const value = text.explainText(found.item);
    if (!value || dg.asked.has(msg.key)) return;
    if (this.answerMode() === 'draft' || !this.ctxOf(entry).ok) {
      this.insert(entry, value);
      return;
    }
    const clientId = this.nextClientId();
    dg.asked.set(msg.key, { clientId, text: value, from: entry.tx && entry.tx.session ? entry.tx.session.size : 0, at: undefined });
    const result = await this.deliver(entry, dg, value, clientId);
    if (!result) return;
    if (result.status === 'refused' || result.status === 'noLive' || result.status === 'failed') dg.asked.delete(msg.key);
    this.sent(entry);
  }

  /** The channel's delivery states: Queued and Sent keep the row's state; Not sent shows Retry. The transcript, not this, turns a row Answered. */
  onDelivery(sessionId, clientId, state) {
    if (!clientId.startsWith(CLIENT_PREFIX)) return;
    const entry = this.panels.entries.get(sessionId);
    const dg = entry && entry.dg;
    if (!dg) return;
    for (const [key, local] of dg.local) {
      if (local.clientId !== clientId) continue;
      dg.local.set(key, { ...local, state: state === 'failed' ? 'failed' : state === 'queued' ? 'queued' : state === 'sent' || state === 'unrecorded' ? 'sent' : 'sending' });
      this.publish(entry);
    }
  }

  /** Retry a send that was Not sent: the same text, once, through the channel's own retry. */
  async retry(entry, msg) {
    const dg = this.state(entry);
    const local = dg.local.get(msg.key);
    if (!local || local.state !== 'failed' || local.rev !== msg.rev || !this.live(entry, dg, msg.key, msg.rev)) return;
    dg.local.set(msg.key, { ...local, state: 'sending' });
    this.publish(entry);
    await this.composer.retry(entry, { clientId: local.clientId });
  }

  /** Undo: `undo #n` goes into the composer (owner decision Q-D2: the second step is the user's own Send). */
  undo(entry, msg) {
    const dg = this.state(entry);
    const rev = this.live(entry, dg, msg.key, msg.rev);
    const value = rev ? text.undoText(rev.item) : undefined;
    if (value) this.insert(entry, value);
  }

  /** "Something else...": the question quoted, then `{id}: ` for the user to finish. */
  other(entry, msg) {
    const dg = this.state(entry);
    const rev = this.live(entry, dg, msg.key, msg.rev);
    const value = rev ? text.quoteForComposer(rev.item) : undefined;
    if (value) this.insert(entry, value);
  }

  /** Seen: local to this panel, saved in its state, sends nothing (owner decision Q-D4, Q-D5). */
  seen(entry, msg) {
    const dg = this.state(entry);
    const rev = this.live(entry, dg, msg.key, msg.rev);
    if (!rev || rev.item.kind !== 'decision') return;
    dg.seen.add(`${rev.msg} ${rev.item.key}`);
    this.panels.update(entry, { digest: { seen: [...dg.seen].map((s) => ({ rev: s.slice(0, s.indexOf(' ')), key: s.slice(s.indexOf(' ') + 1) })) } });
    this.publish(entry);
  }
}

module.exports = { PanelDigest, DigestState, DEFAULT_MODE };
