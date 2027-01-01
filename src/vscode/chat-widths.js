'use strict';
// The width a session's chat was given in its menu, in global state so that every window shares it. One key per session (as store.js does):
// two windows that choose for different sessions never overwrite each other. A tab whose session has no id yet is filed as `draft:<id>`.
const { WIDTHS } = require('../core/chat-width');

const PREFIX = 'familiar.chatWidth.';

class ChatWidths {
  constructor(memento) {
    this.memento = memento;
  }

  /** The choice filed under `key`, or undefined: the session follows the setting. */
  of(key) {
    const width = this.memento.get(PREFIX + key);
    return WIDTHS.includes(width) ? width : undefined;
  }

  set(key, width) {
    return this.memento.update(PREFIX + key, width);
  }

  /** The session was deleted for good, or a draft tab closed. */
  forget(key) {
    return this.memento.update(PREFIX + key, undefined);
  }

  /** The tab filed under `from` is now `to` (a draft got its session, or the session changed id): its choice goes along. */
  async move(from, to) {
    const width = this.of(from);
    if (!width || from === to) return;
    const writes = [this.set(to, width)];
    if (from.startsWith('draft:')) writes.push(this.forget(from));
    await Promise.all(writes);
  }
}

module.exports = { ChatWidths };
