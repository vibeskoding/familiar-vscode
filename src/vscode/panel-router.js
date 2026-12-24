'use strict';
// The table of what each message from the panel page does (no `vscode` import). `ChatPanels` registers the header's handlers; the
// transcript (E3), the composer (E4) and the cards (E5) add theirs with `on`, without touching the container. Every message is
// validated by the protocol's schema first, so a handler only ever sees a well-formed `{ v, type, ...payload }`.
const { INBOUND, parseInbound } = require('../core/panel-protocol');

class Router {
  constructor() {
    this.handlers = new Map();
  }

  /** `handler(entry, msg)` for messages of `type`; the type must be in the protocol's INBOUND table and have no handler yet. */
  on(type, handler) {
    if (!Object.prototype.hasOwnProperty.call(INBOUND, type)) throw new Error(`${type} is not an inbound message type`);
    if (this.handlers.has(type)) throw new Error(`${type} already has a handler`);
    this.handlers.set(type, handler);
    return this;
  }

  /** The message types that have no handler (a new INBOUND type that nobody handles shows here, and in a test). */
  unhandled() {
    return Object.keys(INBOUND).filter((type) => !this.handlers.has(type));
  }

  /** Validate `raw` and run its handler. Resolves `{ ok: true }`, or `{ ok: false, reason }` for a message that was refused; a handler's error rejects. */
  async dispatch(entry, raw) {
    const parsed = parseInbound(raw);
    if (!parsed.ok) return parsed;
    const handler = this.handlers.get(parsed.msg.type);
    if (!handler) return { ok: false, reason: 'unhandled' };
    await handler(entry, parsed.msg);
    return { ok: true };
  }
}

module.exports = { Router };
