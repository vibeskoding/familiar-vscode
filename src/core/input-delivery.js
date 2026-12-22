'use strict';
// The delivery state of a message typed in the panel (no `vscode` import; FC-TRN-21, parity row P2-302): Sending, Queued, Sent or Not
// sent. A pure state machine: the caller feeds it what it saw (`written`, `seen`, `failed`, `tick`) and it reports each change through
// `onChange(clientId, state)`. It never sends anything itself, so a Retry that arrives after the message showed up cannot send twice.

const STATES = Object.freeze({ SENDING: 'sending', QUEUED: 'queued', SENT: 'sent', FAILED: 'failed' });
/** A message still Sending after this long without showing in the transcript becomes Not sent. */
const SENDING_TIMEOUT_MS = 15000;

class DeliveryTracker {
  /** `onChange(clientId, state)`; `now` is a test seam. */
  constructor(onChange, { now = Date.now } = {}) {
    this.onChange = onChange;
    this.now = now;
    this.items = new Map();
  }

  set(item, state) {
    if (item.state === state) return;
    item.state = state;
    this.onChange(item.clientId, state);
  }

  /** A message is on its way: Sending, or Queued when the agent is working and the CLI will take it after the turn. */
  start(clientId, { text, queued = false, sessionId }) {
    const item = { clientId, text, sessionId, sentAt: this.now(), queued, state: undefined };
    this.items.set(clientId, item);
    this.set(item, queued ? STATES.QUEUED : STATES.SENDING);
    return item;
  }

  /** The agent was working when the message went in: the CLI queues it, so it is Queued instead of Sending. */
  queued(clientId) {
    const item = this.items.get(clientId);
    if (!item || item.state === STATES.SENT) return;
    item.queued = true;
    this.set(item, STATES.QUEUED);
  }

  get(clientId) {
    return this.items.get(clientId);
  }

  /** The transcript shows the message: Sent, from any state (a Not sent that arrived after all included, so Retry disappears). */
  seen(clientId) {
    const item = this.items.get(clientId);
    if (!item) return;
    this.set(item, STATES.SENT);
    this.items.delete(clientId);
  }

  /** The channel could not deliver it: Not sent (the text stays for Retry). A message already Sent is left alone. */
  failed(clientId) {
    const item = this.items.get(clientId);
    if (item && item.state !== STATES.SENT) this.set(item, STATES.FAILED);
  }

  /** Retry: back to Sending with a new clock; resolves the stored text, or undefined when the message is not in Not sent. */
  retry(clientId) {
    const item = this.items.get(clientId);
    if (!item || item.state !== STATES.FAILED) return undefined;
    item.sentAt = this.now();
    this.set(item, STATES.SENDING);
    return item.text;
  }

  /** Apply the clock: a Sending message older than the timeout becomes Not sent; a Queued one older than the limit is forgotten. O(tracked). */
  tick() {
    const now = this.now();
    for (const item of this.items.values()) {
      if (item.state === STATES.SENDING && now - item.sentAt >= SENDING_TIMEOUT_MS) this.set(item, STATES.FAILED);
    }
  }

  /** The messages of `sessionId` that are Queued (the agent has not started on them), oldest first: `[{ clientId, text, sentAt }]`. O(tracked log tracked). */
  queuedOf(sessionId) {
    return [...this.items.values()]
      .filter((i) => i.sessionId === sessionId && i.state === STATES.QUEUED)
      .sort((a, b) => a.sentAt - b.sentAt)
      .map((i) => ({ clientId: i.clientId, text: i.text, sentAt: i.sentAt }));
  }

  /** The CLI took the message back out of its queue: forget it without a state change (the panel puts its text in the box). */
  take(clientId) {
    return this.items.delete(clientId);
  }

  /** The messages that still wait to show in the transcript: `[{ clientId, sentAt }]`. */
  pending() {
    return [...this.items.values()].map((i) => ({ clientId: i.clientId, sentAt: i.sentAt, state: i.state }));
  }
}

module.exports = { STATES, SENDING_TIMEOUT_MS, DeliveryTracker };
