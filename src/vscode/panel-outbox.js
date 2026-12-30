'use strict';
// The host's answer to messages an earlier page of a chat stored and never saw through (`outbox.back`, media/panel/composer-outbox.js; rules in
// docs/chat-panel/local-first.md). A message is typed at most once, whatever closed, reloaded or lost its connection in between: before the first
// key every message is claimed by its id in a folder all windows of this machine share, so a message with a claim is only ever looked for, and one
// without was certainly never typed. The queue does the rest: it sends what may go by itself once the session can take it, and shows what waits for the user.
const panelProtocol = require('../core/panel-protocol');
const { goesByItself, isCommandLine } = require('../core/send-queue');

/** Of the files that are gone, a note names this many characters: it has one line under the box. */
const NAMES_CHARS = 120;

class PanelOutbox {
  /** `queue` is the PanelQueue, `composer` the PanelComposer. */
  constructor({ queue, composer, clock = Date.now }) {
    this.queue = queue;
    this.composer = composer;
    this.clock = clock;
  }

  register(router) {
    return router.on('outbox.back', (entry, msg) => {
      const ahead = this.clock() - msg.now;
      return this.back(entry, msg.items.map((item) => ({ ...item, at: Math.min(item.at + ahead, this.clock()) })));
    });
  }

  /**
   * The page shows `messages` (`[{ clientId, text }]`) of an earlier page as on their way, and is about to be given its list: a message that may have been typed is
   * waited for from its claim on, so the item that holds it takes its bubble away in the same step. The page knows the words but not the mentions of its files,
   * which the transcript has too: those are taken from what was saved. O(messages * saved items), one small file each.
   */
  async expect(entry, messages) {
    const { sessionId } = entry.state;
    const { input } = this.composer;
    if (!sessionId || typeof input.expect !== 'function') return;
    const claims = await Promise.all(messages.map(({ clientId }) => this.queue.claimOf(clientId)));
    input.expect(sessionId, messages.map(({ clientId, text }, i) => ({ clientId, text: this.queue.typedOf(entry, clientId) || text, sentAt: (claims[i] || {}).at })).filter((m) => m.text && Number.isFinite(m.sentAt)));
  }

  /** Settle each of `items` (`{ clientId, chat, text, at, files }`), oldest first. The page draws them as Sending until it hears of each. O(items). */
  async back(entry, items) {
    // What was saved for the session is loaded first, and a message that is typed right now has its claim by then.
    await this.queue.loading(entry);
    const turn = this.composer.takeTurn(entry);
    try {
      await turn.before;
      for (const item of items) await this.settle(entry, item);
    } finally {
      turn.done();
    }
    this.queue.changed(entry);
    await this.queue.pump(entry);
  }

  async settle(entry, item) {
    const { clientId: id, text, at } = item;
    const state = this.composer.state(entry);
    const waiting = state.pending.get(id);
    if (waiting) {
      this.composer.panels.post(entry, panelProtocol.message('input.delivery', { clientId: id, state: waiting.state }));
      return;
    }
    // The queue draws it already.
    if (this.queue.holds(entry, id)) return;
    const claim = await this.queue.claimOf(id);
    if (claim && claim.done) {
      this.dropped(entry, id);
      return;
    }
    const files = item.files.map((file) => state.attachments.items.get(file.id)).filter(Boolean).map(({ kind, name, path, own }) => ({ kind, name, path, own: own === true }));
    // It was sent in another session (the tab went on with this one), or it may have been typed and there is nothing to look for it in (a command
    // leaves no words, a draft tab has no session id and so no transcript): only the user can say.
    if (!this.composer.panels.chatNames(entry).includes(item.chat) || (claim && (isCommandLine(text) || !entry.state.sessionId))) {
      this.queue.wait(entry, { id, text, files, named: [], at, unconfirmed: true });
      return;
    }
    if (claim) {
      const typedAt = Number.isFinite(claim.at) ? claim.at : at;
      await this.queue.resume(entry, [{ id, text, files, named: [], at, sentAt: typedAt, unconfirmed: false }], (found) => this.dropped(entry, found));
      return;
    }
    const whole = files.length === item.files.length;
    if (whole) state.attachments.take(item.files.map((file) => file.id));
    const lost = whole ? '' : item.files.filter((file) => !state.attachments.items.has(file.id)).map((file) => file.name).join(', ');
    if (lost) this.composer.note(entry, 'cmp.note.outbox.files', 'error', { names: lost.length > NAMES_CHARS ? `${lost.slice(0, NAMES_CHARS)}…` : lost });
    this.queue.wait(entry, { id, text, files, named: [], at, ...(whole && goesByItself({ text, at }, this.clock()) ? {} : { unsent: true }) });
  }

  /** The message is in the chat, or the user is done with it: its bubble goes and nothing returns to the box. */
  dropped(entry, id) {
    this.composer.panels.post(entry, panelProtocol.message('input.dropped', { clientId: id }));
  }
}

module.exports = { PanelOutbox };
