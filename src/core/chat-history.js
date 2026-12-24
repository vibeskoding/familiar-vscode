'use strict';
// The History popover's list for one chat (no `vscode` import): the user's own messages newest first when the search field is empty, or
// the messages (the user's and the assistant's reply text) that hold every word of the query. One HistoryView belongs to one open popover. It
// answers by streaming: it looks at the index in slices of a few milliseconds and sends the list as it grows, so the host is never held; a newer
// answer (a keystroke, a live change) cancels the older one (`isStale`).
// Complexity: O(L) per query over the L characters of the chat, spread over slices; the list sent is O(rows asked for).
const { ChatQuery } = require('./chat-index');
const fold = require('./chat-fold');
const { relativeTime } = require('./panel-history');
const { HISTORY_PAGE_ROWS } = require('./panel-protocol');
const { yieldToLoop } = require('./util');

/** The least time between two partial lists sent while a query is read, in milliseconds. */
const PARTIAL_MS = 120;
const PAD = (n) => String(n).padStart(2, '0');

const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** `HH:mm` for a time today, else the relative time (`5m`, `3h`, `2d`); empty when unknown. Local time. O(1). */
function shortTime(ms, now = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const at = new Date(ms);
  return sameDay(at, new Date(now)) && ms <= now ? `${PAD(at.getHours())}:${PAD(at.getMinutes())}` : relativeTime(ms, now);
}

/** `YYYY-MM-DD HH:mm +07:00` in local time with its offset, for the tooltip; empty when unknown. O(1). */
function fullTime(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const at = new Date(ms);
  const offset = -at.getTimezoneOffset();
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  return `${at.getFullYear()}-${PAD(at.getMonth() + 1)}-${PAD(at.getDate())} ${PAD(at.getHours())}:${PAD(at.getMinutes())} ${sign}${PAD(Math.floor(abs / 60))}:${PAD(abs % 60)}`;
}

/** The row of the popover for message `item`, number `n` in the list; `tokens` are the folded query words (none: the first line). O(window). */
function rowOf(item, n, tokens, now) {
  const base = { n, i: item.i, role: item.role, pics: item.pics, time: shortTime(item.at, now), tip: fullTime(item.at) };
  if (!tokens.length) return { ...base, label: fold.firstLine(item.text), marks: [], lead: false, trail: false };
  const found = fold.snippet(item.text, item.norm, tokens);
  return { ...base, label: found.text, marks: found.marks, lead: found.before, trail: found.after };
}

class HistoryView {
  /** `index` is the chat's ChatIndex; `send(payload)` posts a `history` message; `now()` is a test seam. */
  constructor(index, { send, now = Date.now }) {
    this.index = index;
    this.send = send;
    this.now = now;
    this.query = undefined;
    this.tokens = [];
    this.chat = undefined;
    this.seq = 0;
    this.last = '';
  }

  /** The index dropped its messages from entry `from` on. */
  cut(from) {
    if (this.chat) this.chat.cut(from);
  }

  /**
   * Answer `query` with the first `rows` rows (a new query starts a new read; the same query only goes on from where it stopped). Resolves when the list is
   * complete for what was asked, or undefined work was dropped because a newer call took over.
   */
  async answer(query, rows = HISTORY_PAGE_ROWS) {
    this.seq += 1;
    const mine = this.seq;
    const stale = () => this.seq !== mine || this.index.disposed;
    if (query !== this.query) {
      this.query = query;
      this.tokens = fold.words(query);
      this.chat = new ChatQuery(this.index, this.tokens, this.tokens.length ? {} : { role: 'you' });
    }
    const mode = this.tokens.length ? 'search' : 'recent';
    let lastSent = 0;
    for (;;) {
      const step = this.chat.fill(rows, this.now);
      if (stale()) return;
      const finished = step.enough || (step.drained && !step.building);
      const t = Date.now();
      if (finished || t - lastSent >= PARTIAL_MS) {
        lastSent = t;
        this.post(finished ? 'ready' : 'searching', mode, rows, step);
      }
      if (finished) return;
      if (step.sliced) await yieldToLoop();
      else await this.waitForIndex();
      if (stale()) return;
    }
  }

  /** Wait until the index adds or drops something, or finishes. */
  waitForIndex() {
    return new Promise((resolve) => {
      const off = this.index.subscribe(() => {
        off();
        resolve();
      });
    });
  }

  post(state, mode, rows, step) {
    const matches = this.chat.matches;
    const now = this.now();
    const page = matches.slice(0, rows);
    const payload = { query: this.query, state, mode, more: matches.length >= rows || (state === 'searching' && step.building), rows: page.map((item, n) => rowOf(item, n, this.tokens, now)) };
    // A list that did not change is not sent again (a live change that touched other messages).
    const signature = JSON.stringify(payload);
    if (signature === this.last) return;
    this.last = signature;
    this.send(payload);
  }
}

module.exports = { HistoryView, rowOf, shortTime, fullTime, PARTIAL_MS };
