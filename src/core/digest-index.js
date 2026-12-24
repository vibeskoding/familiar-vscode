'use strict';
// The digest of a whole session (no `vscode` import; spec section 4 and 6.3 to 6.4): the items of every assistant reply, and the state of
// each, derived from the transcript alone. It is fed in transcript order, once per message: `addAssistant` parses the reply (digest-parse.js)
// and `addUser` looks at the start of a prompt to find the item it answers. The same transcript gives the same digest after a reload, in
// another window and on the phone. Only "Seen" is local, and the host overlays it (`seen(key, msg)` below: the id of the reply that carried the revision).
//
// States of one revision: `open` (a question waits, or a decision stands), `answered` (a prompt this panel sent answered it), `elsewhere`
// (a prompt this panel did not send), `undone` (a decision, an undo prompt), `superseded` (a later reply carries the same key while
// this one was still open); a revision that was answered stays answered when the key is asked again later.
//
// Complexity (n messages, m items, a prompt of length L, a longest open id of length D):
//  - addAssistant: O(length of the reply) (the parse), plus O(items in it);
//  - addUser: O(min(L, D)) by walking a trie of the ids over the start of the prompt, plus O(1) per decision lookup; no regular expression
//    runs over the prompt past its first digits, and nothing is quadratic in L or in the number of items;
//  - rows: O(items) (messages are kept in transcript order, so newest first is a reverse walk, no sort);
//  - space: O(items + ids + notes + the text of the prompts that answered an item); no reply text is kept beyond the item fields. Nothing is cut: an
//    answer's text is the whole remainder of the prompt, and the view clamps what it draws with a way to see it all (owner rule 2026-12-22, no limits).
const crypto = require('crypto');
const { parseMessage } = require('./digest-parse');

const SECTIONS = Object.freeze({ waiting: 'waiting', decided: 'decided', earlier: 'earlier' });

const isSpace = (code) => code === 32 || code === 9 || code === 10 || code === 13 || code === 11 || code === 12 || code === 0xa0 || code === 0xfeff || (code >= 0x2000 && code <= 0x200a) || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000 || code === 0x1680;
const isDigit = (code) => code >= 48 && code <= 57;

/** A trie over ids. `insert` is O(id); `walk` follows a text and reports every id that ends where a `:` can follow. */
class IdTrie {
  constructor() {
    this.root = { next: new Map(), end: false };
  }

  insert(id) {
    let node = this.root;
    for (const ch of id) {
      let child = node.next.get(ch);
      if (!child) {
        child = { next: new Map(), end: false };
        node.next.set(ch, child);
      }
      node = child;
    }
    node.end = true;
  }

  /** Forget `id` and prune the nodes only it used: memory follows the ids that are open, not every id ever seen. O(id). */
  remove(id) {
    const path = [];
    let node = this.root;
    for (const ch of id) {
      const child = node.next.get(ch);
      if (!child) return;
      path.push([node, ch, child]);
      node = child;
    }
    node.end = false;
    for (let i = path.length - 1; i >= 0; i -= 1) {
      const [parent, ch, child] = path[i];
      if (child.end || child.next.size) break;
      parent.next.delete(ch);
    }
  }

  /**
   * The longest id that `text` starts with (from `from`) followed by optional blanks and a colon, as `{ id, after }` (`after` is the index
   * after the colon), or undefined. Time O(min(length of the match attempt, deepest id)).
   */
  match(text, from) {
    let node = this.root;
    let found;
    let at = from;
    while (at < text.length) {
      const ch = text[at];
      node = node.next.get(ch);
      if (!node) break;
      at += 1;
      if (node.end) {
        let k = at;
        while (k < text.length && (text.charCodeAt(k) === 32 || text.charCodeAt(k) === 9)) k += 1;
        if (text[k] === ':') found = { end: at, after: k + 1 };
      }
    }
    return found ? { id: text.slice(from, found.end), after: found.after } : undefined;
  }
}

/** The number of an undo prompt: `undo`, blanks, an optional `#`, digits not followed by a digit; or 0. Case of `undo` does not matter. O(digits). */
function undoNumber(text, from) {
  if (text.length - from < 6 || text.slice(from, from + 4).toLowerCase() !== 'undo') return 0;
  let at = from + 4;
  if (!isSpace(text.charCodeAt(at))) return 0;
  while (at < text.length && isSpace(text.charCodeAt(at))) at += 1;
  if (text[at] === '#') at += 1;
  const start = at;
  while (at < text.length && isDigit(text.charCodeAt(at))) at += 1;
  if (at === start) return 0;
  const n = Number(text.slice(start, at));
  return Number.isSafeInteger(n) && n >= 1 ? n : 0;
}

/** Index of the first character that is not a blank, from 0. */
function skipBlanks(text) {
  let at = 0;
  while (at < text.length && isSpace(text.charCodeAt(at))) at += 1;
  return at;
}

/** One version of one item: the item as one reply wrote it and what became of it. */
/** A short fingerprint of an item's content: with the id of its reply it names one revision, so a click can be bound to exactly what the user read. O(size of the item). */
const fingerprint = (item) => crypto.createHash('sha256').update(JSON.stringify(item)).digest('hex').slice(0, 16);

class Revision {
  constructor(item, message, order) {
    this.item = item;
    this.msg = message.id;
    this.id = `${message.id}.${fingerprint(item)}`;
    this.at = message.at;
    this.order = order;
    this.superseded = false;
    this.answer = undefined;
  }

  get state() {
    if (this.answer) return this.item.kind === 'decision' ? 'undone' : this.answer.own ? 'answered' : 'elsewhere';
    return this.superseded ? 'superseded' : 'open';
  }
}

class DigestIndex {
  constructor() {
    this.reset();
  }

  reset() {
    /** Messages that carry items, oldest first: `{ id, at, revs[] }`. */
    this.messages = [];
    /** The latest revision of each key. */
    this.latest = new Map();
    /** Revisions that are open and latest (a waiting question, a standing decision). */
    this.open = new Set();
    /** key -> the id of the revision that a send made for an older one was refused as an answer to (the row says "This changed"). */
    this.stale = new Map();
    this.ids = new IdTrie();
    /** Notes about the blocks of a message, by message id: `{ notes, invalid, source }` (only for messages that had a block or a list). */
    this.blocks = new Map();
    this.openQuestions = 0;
    this.version = 0;
  }

  /** True when something waits for an answer or can be undone (a user prompt can only answer an open revision). */
  hasOpen() {
    return this.open.size > 0;
  }

  /** The block notes of one message, or undefined. */
  blockOf(id) {
    return this.blocks.get(id);
  }

  /**
   * Add a reply `{ id, at, text }` (`at` is epoch milliseconds). Returns the revisions it made (empty for a reply with no digest).
   * A later revision of a key that is still open supersedes it; one that was answered stays answered.
   */
  addAssistant({ id, at, text }) {
    const parsed = parseMessage(text);
    if (parsed.source === 'none') return [];
    this.blocks.set(id, { notes: parsed.notes, invalid: parsed.invalid.length, skipped: parsed.skipped, source: parsed.source });
    if (!parsed.items.length) {
      this.version += 1;
      return [];
    }
    const message = { id, at: Number.isFinite(at) ? at : 0, revs: [] };
    for (const item of parsed.items) {
      const rev = new Revision(item, message, this.messages.length);
      const before = this.latest.get(item.key);
      if (before) {
        if (!before.answer) before.superseded = true;
        this.open.delete(before);
      }
      this.latest.set(item.key, rev);
      this.open.add(rev);
      if (item.kind === 'question') this.ids.insert(item.id);
      message.revs.push(rev);
    }
    this.messages.push(message);
    this.version += 1;
    return message.revs;
  }

  /**
   * The revision a prompt would answer, without answering it: `{ rev, shown }` or undefined (`shown` is the text after the id, or the undo prompt).
   * A question is answered by `{id}:` at the start of the prompt, a decision by `undo #{n}`; only the latest revision of a key, and only while it is
   * open. The host looks first so that a queued send whose revision went stale is not taken for an answer of the newer one. O(min(prompt, longest id)).
   */
  match(text) {
    if (!this.open.size || typeof text !== 'string') return undefined;
    const from = skipBlanks(text);
    const hit = this.ids.match(text, from);
    const question = hit ? this.latest.get(`q:${hit.id}`) : undefined;
    if (question && !question.answer && !question.superseded) return { rev: question, shown: text.slice(hit.after).replace(/^[ \t]+/, '') };
    const n = undoNumber(text, from);
    const decision = n ? this.latest.get(`d:${n}`) : undefined;
    if (decision && !decision.answer && !decision.superseded) return { rev: decision, shown: text.slice(from) };
    return undefined;
  }

  /**
   * Like `match`, for the item `key` that this client sent a click for: an id that ends in `:` or starts like another id is ambiguous in the text alone, so
   * the host names the item whose own send is exactly this prompt. `{ rev, shown }` or undefined.
   */
  matchKey(text, key) {
    const rev = this.latest.get(key);
    if (!rev || rev.answer || rev.superseded || typeof text !== 'string') return undefined;
    const from = skipBlanks(text);
    if (rev.item.kind === 'question') {
      if (!text.startsWith(rev.item.id, from)) return undefined;
      let at = from + rev.item.id.length;
      while (at < text.length && (text.charCodeAt(at) === 32 || text.charCodeAt(at) === 9)) at += 1;
      return text[at] === ':' ? { rev, shown: text.slice(at + 1).replace(/^[ \t]+/, '') } : undefined;
    }
    return undoNumber(text, from) === rev.item.n ? { rev, shown: text.slice(from) } : undefined;
  }

  /**
   * A user prompt `{ id, at, text, own, sentMsg, key }` (`key`: the item this client's own send for exactly this text was for): `own` says that this client sent it, and `sentMsg(key)` gives, for an item this client sent an answer
   * for that is still on its way, the id of the reply whose revision the user clicked. Returns the revision it answered (a prompt answers at most one
   * item), or undefined. See `match` for what answers what.
   * A send queued while the agent worked can land after the item changed: the prompt is the text the user saw when they clicked (a visible message, never
   * edited or cancelled here), it does not answer the newer revision, and that revision is marked `stale` (its row says "This changed. Review it again.").
   */
  addUser({ id, at, text, own = false, sentMsg, key }) {
    const found = (key && this.matchKey(text, key)) || this.match(text);
    if (!found) return undefined;
    const { rev, shown } = found;
    const sent = sentMsg ? sentMsg(rev.item.key) : undefined;
    if (sent !== undefined && sent !== rev.msg) {
      this.stale.set(rev.item.key, rev.id);
      this.version += 1;
      return undefined;
    }
    const option = rev.item.kind === 'question' ? rev.item.options.findIndex((o) => o.safe && o.label.trimEnd() === shown.trimEnd()) : -1;
    rev.answer = { msg: id, at: Number.isFinite(at) ? at : 0, own: Boolean(own), option, custom: rev.item.kind === 'question' && option < 0, text: shown };
    this.open.delete(rev);
    if (rev.item.kind === 'question') this.ids.remove(rev.item.id);
    this.version += 1;
    return rev;
  }

  /** The user answered again (a new click): the "This changed" note of the key goes. */
  clearStale(key) {
    this.stale.delete(key);
  }

  /** The row of one revision: the item fields and its state and place. `seen(key, rev)` says whether the user marked it Seen on this client. */
  rowOf(rev, seen) {
    const { item } = rev;
    let state = rev.state;
    if (state === 'open' && item.kind === 'decision' && seen && seen(item.key, rev.msg)) state = 'seen';
    const section = state === 'open' ? (item.kind === 'question' ? SECTIONS.waiting : SECTIONS.decided) : SECTIONS.earlier;
    return { ...item, msg: rev.msg, rev: rev.id, at: rev.at, state, section, ...(rev.answer ? { answer: rev.answer } : {}), ...(state === 'open' && this.stale.get(item.key) === rev.id ? { stale: true } : {}) };
  }

  /** The row of the latest revision of `key`, or undefined. */
  row(key, seen) {
    const rev = this.latest.get(key);
    return rev ? this.rowOf(rev, seen) : undefined;
  }

  /** The latest revision of `key` (the host re-reads an item by key at click time). */
  find(key) {
    return this.latest.get(key);
  }

  /** `{ waiting, decided }`: questions that wait, and decisions that stand and are not Seen. O(open revisions). */
  counts(seen) {
    let waiting = 0;
    let decided = 0;
    for (const rev of this.open) {
      if (rev.item.kind === 'question') waiting += 1;
      else if (!(seen && seen(rev.item.key, rev.msg))) decided += 1;
    }
    return { waiting, decided };
  }

  /** Every row, newest message first, the items of one message in the order of its block. O(items). */
  rows(seen) {
    const out = [];
    for (let m = this.messages.length - 1; m >= 0; m -= 1) for (const rev of this.messages[m].revs) out.push(this.rowOf(rev, seen));
    return out;
  }
}

module.exports = { DigestIndex, IdTrie, undoNumber, SECTIONS };
