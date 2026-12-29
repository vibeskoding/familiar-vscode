'use strict';
// The delivery state of a message typed in the panel (no `vscode` import; FC-TRN-21, parity row P2-302): Sending, Queued, Sent, Not
// sent, or Unrecorded (a command the CLI took and keeps no record of). A pure state machine: the caller feeds it what it saw (`written`,
// `seen`, `failed`, `tick`) and it reports each change through `onChange(clientId, state)`. It never sends anything itself, so a Retry
// that arrives after the message showed up cannot send twice.

const STATES = Object.freeze({ SENDING: 'sending', QUEUED: 'queued', SENT: 'sent', UNRECORDED: 'unrecorded', FAILED: 'failed' });
/** A message still Sending this long after its own turn to be written began, without showing in the transcript, becomes Not sent. */
const SENDING_TIMEOUT_MS = 15000;
/**
 * Visual Studio Code 1.94, the oldest supported, hands a terminal's input to the process in pieces of 50 characters, 5 ms apart, so a long
 * message is still being written long after `sendText` returned (measured: 33,000 characters in 3 s). Every wait that judges a written
 * message gets this much longer; 8 characters a millisecond leaves a margin. A message short enough to be out within the waits' own slack
 * gets nothing.
 */
const DRAIN_CHARS_PER_MS = 8;
const DRAIN_FREE_CHARS = 4000;
const drainMs = (text) => (text.length > DRAIN_FREE_CHARS ? Math.ceil(text.length / DRAIN_CHARS_PER_MS) : 0);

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
  start(clientId, { text, queued = false, sessionId, sentAt = this.now() }) {
    const before = this.items.get(clientId);
    if (before) before.attempt += 1;
    const item = { clientId, text, sessionId, sentAt, runsFrom: sentAt, typedAt: before && before.typedAt, attempt: 0, queued, state: undefined };
    this.items.set(clientId, item);
    this.set(item, queued ? STATES.QUEUED : STATES.SENDING);
    return item;
  }

  /**
   * One try to write the message is waiting for its turn (the session writes one message at a time), so its clock stands still. Returns the ticket
   * of the try: `begin` starts the clock, and once `lapsed` says so nothing more may be typed for it.
   */
  attempt(clientId) {
    const item = this.items.get(clientId);
    if (!item) return undefined;
    item.attempt += 1;
    item.runsFrom = undefined;
    return { item, attempt: item.attempt };
  }

  /** The turn of the try came: its clock runs from now. */
  begin(ticket) {
    if (ticket && !this.replaced(ticket)) ticket.item.runsFrom = this.now();
  }

  /** The try types now: the first time stays with the message, so a later try can look for that copy. */
  typing(ticket) {
    if (ticket && ticket.item.typedAt === undefined) ticket.item.typedAt = this.now();
  }

  /** True when a later try has the message, so this one's result says nothing about it. */
  replaced(ticket) {
    return Boolean(ticket) && ticket.item.attempt !== ticket.attempt;
  }

  /** True when the user was told Not sent, or a later try has the message: typing it now would enter it unasked, or twice. */
  lapsed(ticket) {
    return Boolean(ticket) && (this.replaced(ticket) || ticket.item.state === STATES.FAILED);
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

  /**
   * The CLI took it and its transcript will never show it: a command it ran at once in the middle of a turn, or one that left its queue at the end
   * of the turn without a record. Settled like Sent (never Retry: a second write would run the command twice), in its own state so the page says so.
   */
  unrecorded(clientId) {
    const item = this.items.get(clientId);
    if (!item) return;
    this.set(item, STATES.UNRECORDED);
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
    item.runsFrom = item.sentAt;
    this.set(item, STATES.SENDING);
    return item.text;
  }

  /** Apply the clock: a Sending message whose turn began longer ago than the timeout becomes Not sent. O(tracked). */
  tick() {
    const now = this.now();
    for (const item of this.items.values()) {
      if (item.state === STATES.SENDING && item.runsFrom !== undefined && now - item.runsFrom >= SENDING_TIMEOUT_MS + 2 * drainMs(item.text || '')) this.set(item, STATES.FAILED);
    }
  }

  /** The messages of `sessionId` that are Queued (the agent has not started on them), oldest first: `[{ clientId, text, sentAt }]`. O(tracked log tracked). */
  queuedOf(sessionId) {
    return [...this.items.values()]
      .filter((i) => i.sessionId === sessionId && i.state === STATES.QUEUED)
      .sort((a, b) => a.sentAt - b.sentAt)
      .map((i) => ({ clientId: i.clientId, text: i.text, sentAt: i.sentAt }));
  }

  /** Forget a message without a state change: a send that wrote nothing (the panel takes its bubble back). */
  take(clientId) {
    return this.items.delete(clientId);
  }

  /** The messages that still wait to show in the transcript: `[{ clientId, sentAt }]`. */
  pending() {
    return [...this.items.values()].map((i) => ({ clientId: i.clientId, sentAt: i.sentAt, state: i.state }));
  }
}

module.exports = { STATES, SENDING_TIMEOUT_MS, drainMs, DeliveryTracker };
