'use strict';
// The host's answer to messages an earlier page of a chat stored and never saw through (`outbox.back`, media/panel/composer-outbox.js; rules in
// docs/chat-panel/local-first.md). A message is typed at most once, whatever closed, reloaded or lost its connection in between: before the first
// key every message is claimed by its id in a folder all windows of this machine share, so a message with a claim is only ever looked for, and one
// without was certainly never typed. The queue does the rest: it sends what may go by itself once the session can take it, and shows what waits for the user.
const panelProtocol = require('../core/panel-protocol');
const { goesByItself, isCommandLine } = require('../core/send-queue');

/** The client's clock is read against this one from a message that took a moment to arrive: a record may be stamped this much before. */
const CLOCK_SLACK_MS = 5000;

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

  /** Settle each of `items` (`{ clientId, text, at, files }`), oldest first. The page draws them as Sending until it hears of each. O(items). */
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
    // The queue draws it, or drew it until it was sent or removed: the message is done as far as this page goes.
    if (this.queue.holds(entry, id)) return;
    if (this.queue.left(entry, id)) {
      this.dropped(entry, id);
      return;
    }
    const files = item.files.map((file) => state.attachments.items.get(file.id)).filter(Boolean).map(({ kind, name, path, own }) => ({ kind, name, path, own: own === true }));
    if (await this.queue.typed(entry, id)) {
      // A command leaves no words to look for: it stays with the user, as a message that is looked for in vain does.
      if (isCommandLine(text)) this.queue.wait(entry, { id, text, files, named: [], at, unconfirmed: true });
      else await this.queue.resume(entry, [{ id, text, files, named: [], at, sentAt: at - CLOCK_SLACK_MS, unconfirmed: false }], (found) => this.dropped(entry, found));
      return;
    }
    const whole = files.length === item.files.length;
    if (whole) state.attachments.take(item.files.map((file) => file.id));
    const lost = whole ? '' : item.files.filter((file) => !state.attachments.items.has(file.id)).map((file) => file.name).join(', ');
    if (lost) this.composer.note(entry, 'cmp.note.outbox.files', 'error', { names: lost });
    this.queue.wait(entry, { id, text, files, named: [], at, ...(whole && goesByItself({ text, at }, this.clock()) ? {} : { unsent: true }) });
  }

  /** The message is in the chat, or the user is done with it: its bubble goes and nothing returns to the box. */
  dropped(entry, id) {
    this.composer.panels.post(entry, panelProtocol.message('input.dropped', { clientId: id }));
  }
}

module.exports = { PanelOutbox, CLOCK_SLACK_MS };
