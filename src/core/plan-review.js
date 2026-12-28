'use strict';
// Plan review (no `vscode` import): the comments a user puts on text of a plan and the general note, kept per session and plan, and the one
// message that "Send feedback" carries back to the session as the reason of a "keep planning" answer. A comment is `{ id, start, quote, text }`:
// `start` is where the quoted text begins in the text of the drawn plan. Complexity: O(comments of one plan) per operation, O(kept plans) per
// write for the age sweep; nothing is quadratic.
const crypto = require('crypto');
const hook = require('./hook-protocol');

const STORAGE_KEY = 'familiar.planReview';
/** Comments on a plan nobody touched for this long are dropped at the next write. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const KEY_CHARS = 16;
/** The first line of every feedback message: the transcript shows a refused plan's reason as the user's feedback only when it starts so. */
const FEEDBACK_HEADER = 'Feedback on the plan (keep planning, revise it and present it again):';
const NOTE_HEADER = 'General note:\n';

/** The identity of a plan's text. O(length). */
const planKey = (plan) => crypto.createHash('sha256').update(String(plan)).digest('hex').slice(0, KEY_CHARS);

const quoted = (text) => text.split('\n').map((line) => `> ${line}`).join('\n');

/** The message without the note, or '' when there is no comment. Comments come in the order of the text they quote. O(n log n), n comments. */
function commentsPart(comments) {
  if (!comments.length) return '';
  const items = [...comments].sort((a, b) => a.start - b.start).map((c, i) => `${i + 1}. On:\n${quoted(c.quote.trim())}\n\n${c.text}`);
  return [FEEDBACK_HEADER, ...items].join('\n\n');
}

/** The whole message, or '' when there is neither a comment nor a note. */
function feedbackMessage(comments, note) {
  const extra = hook.cleanText(note);
  const base = commentsPart(comments);
  if (!extra) return base;
  return `${base || FEEDBACK_HEADER}\n\n${NOTE_HEADER}${extra}`;
}

const isFeedback = (text) => typeof text === 'string' && text.startsWith(FEEDBACK_HEADER);

const fit = (value) => hook.cleanText(value);

class ReviewStore {
  /** `memento` is `{ get(key), update(key, value) }` (the extension's global state), so comments survive a reload. */
  constructor({ memento, now = Date.now } = {}) {
    this.memento = memento;
    this.now = now;
    this.data = { ...((memento && memento.get(STORAGE_KEY)) || {}) };
  }

  read(sessionId, key) {
    const found = this.data[`${sessionId}|${key}`];
    return { comments: found ? found.comments : [], note: found ? found.note : '' };
  }

  /** Apply `change(comments, note)` to the plan's record; an empty record is removed. Returns what is kept. */
  write(sessionId, key, change) {
    const before = this.read(sessionId, key);
    const after = { ...before, ...change(before) };
    const id = `${sessionId}|${key}`;
    if (after.comments.length || after.note) this.data[id] = { ...after, t: this.now() };
    else delete this.data[id];
    this.save();
    return after;
  }

  /** A new comment, or undefined when the quote or the text is empty. */
  add(sessionId, key, { start, quote, text }) {
    const body = fit(text);
    if (!body || typeof quote !== 'string' || !quote.trim() || !Number.isInteger(start) || start < 0) return undefined;
    const comment = { id: crypto.randomBytes(8).toString('hex'), start, quote, text: body };
    this.write(sessionId, key, ({ comments }) => ({ comments: [...comments, comment] }));
    return comment;
  }

  edit(sessionId, key, id, text) {
    const body = fit(text);
    if (body) this.write(sessionId, key, ({ comments }) => ({ comments: comments.map((c) => (c.id === id ? { ...c, text: body } : c)) }));
  }

  remove(sessionId, key, id) {
    this.write(sessionId, key, ({ comments }) => ({ comments: comments.filter((c) => c.id !== id) }));
  }

  setNote(sessionId, key, note) {
    const text = typeof note === 'string' ? note : '';
    if (text !== this.read(sessionId, key).note) this.write(sessionId, key, () => ({ note: text }));
  }

  /** What the card and the review tab show about the message: the parts to preview it and whether it is too large to be delivered. */
  summary(sessionId, plan) {
    const { comments, note } = this.read(sessionId, planKey(plan));
    const message = feedbackMessage(comments, note);
    return { count: comments.length, note, base: commentsPart(comments), header: FEEDBACK_HEADER, noteHeader: NOTE_HEADER, tooLong: Boolean(message) && !hook.fitsDecision(message) };
  }

  /** The session `from` goes on as `to` (`/clear`): its comments go along; a plan `to` has comments on already keeps those. O(kept plans). */
  move(from, to) {
    if (from === to) return;
    const prefix = `${from}|`;
    for (const id of Object.keys(this.data).filter((k) => k.startsWith(prefix))) {
      const moved = `${to}|${id.slice(prefix.length)}`;
      if (!this.data[moved]) this.data[moved] = this.data[id];
      delete this.data[id];
    }
    this.save();
  }

  /** The session is gone: its comments go with it. */
  drop(sessionId) {
    for (const id of Object.keys(this.data)) if (id.startsWith(`${sessionId}|`)) delete this.data[id];
    this.save();
  }

  save() {
    const old = this.now() - KEEP_MS;
    for (const [id, record] of Object.entries(this.data)) if (record.t < old) delete this.data[id];
    if (this.memento) Promise.resolve(this.memento.update(STORAGE_KEY, this.data)).catch(() => undefined);
  }
}

module.exports = { ReviewStore, planKey, feedbackMessage, commentsPart, isFeedback, FEEDBACK_HEADER, NOTE_HEADER, STORAGE_KEY, KEEP_MS };
