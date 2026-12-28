'use strict';
// What the host leaves out of its messages because the page already has it (no `vscode` import; docs/chat-panel/local-first.md). A page says once,
// in `ready`, which items and facts it holds from its own copy, by their hashes. From then on the host knows what the page has: an item it
// holds goes as `{ i, h, same: true }`, a tool group that grew as the fields and rows that changed, the reply being written as what was added
// to it, and a fact it holds not at all. The hash is of the content, never of a place in the file, so a rewritten, rewound or shortened
// transcript can never leave an old item standing: what differs is sent. The page's half is `item-patch.js`. One ChatWire lives as long as one page.
const crypto = require('crypto');
const { isPrivate } = require('./copy-privacy');

/** Characters of a hash: 96 bits, so two items of one chat never share one by accident. */
const HASH_CHARS = 16;
/** A copy's name: the machine and account it came from, then the chat. The client asks a host only about the copies of that host. */
const ORIGIN_CHARS = 8;
/** Hashes remembered of one page. The page may let go of one earlier: it then asks for the item whole. */
const KNOWN_MAX = 4000;
/** The newest groups whose fields and rows are remembered, to send only what changed in them. */
const TAIL_GROUPS = 4;
/** The last estimates of a list still change with every record, so the mark of the known ones ends this far before the end. */
const EST_MARGIN = 64;
/** The messages that say one whole thing each: sent only when the page does not hold that very message. */
const FACTS = Object.freeze(['composer.menu', 'composer.capabilities', 'composer.commands', 'header.dir', 'header.git', 'file.paths', 'recall.page']);

const digest = (text) => crypto.createHash('sha256').update(text).digest('base64url').slice(0, HASH_CHARS);
const estimatesMark = (est, n) => digest(est.slice(0, n).join());

/** The parts of a group that are compared one by one: each field, and each row. O(size of the item). */
function partsOf(item) {
  const fields = new Map();
  for (const [key, value] of Object.entries(item)) if (key !== 'i' && key !== 'rows') fields.set(key, digest(JSON.stringify(value) || ''));
  return { fields, rows: item.rows.map((row) => digest(JSON.stringify(row))) };
}

/** The changes from the version `before` (its hash and parts) to `item`, as the page applies them (item-patch.js). O(parts). */
function patchOf(before, item, parts, h) {
  const set = {};
  for (const [key, mark] of parts.fields) if (before.parts.fields.get(key) !== mark) set[key] = item[key];
  const gone = [...before.parts.fields.keys()].filter((key) => !parts.fields.has(key));
  let keep = 0;
  while (keep < parts.rows.length && keep < before.parts.rows.length && parts.rows[keep] === before.parts.rows[keep]) keep += 1;
  return { i: item.i, h, base: before.h, set, ...(gone.length ? { gone } : {}), keep, rows: item.rows.slice(keep) };
}

/**
 * The part of a group that was not looked at yet: `before` was sent with a hash, so nothing in its rows is a credential, and a row with the same hash is the same
 * row. A long turn is one group that grows with every call: without this each call had every pattern run over the whole turn. O(rows).
 */
function unseenOf(content, parts, before) {
  if (!before || !before.parts || before.k !== content.k) return content;
  const seen = new Set(before.parts.rows);
  return { ...content, rows: content.rows.filter((_, at) => !seen.has(parts.rows[at])) };
}

/** How many characters `a` and `b` share from their start. O(length). */
function sharedStart(a, b) {
  const end = Math.min(a.length, b.length);
  let at = 0;
  while (at < end && a.charCodeAt(at) === b.charCodeAt(at)) at += 1;
  return at;
}

class ChatWire {
  /** What the page said in its `ready`: `have`, the hashes of what it holds, and `est`, the mark of the height estimates it holds (`{ n, h }`). */
  constructor({ have = [], est } = {}) {
    this.known = new Set(have);
    /** The page shows the chat from its own copy already. */
    this.hasCopy = have.length > 0;
    this.est = est;
    this.groups = new Map();
    this.facts = new Map();
    this.preview = { text: '', held: false };
  }

  /** `message` as it goes to the page, or undefined when it would tell the page nothing new. O(size of the message). */
  out(message) {
    if (message.type === 'transcript.init') return this.init(message);
    if (message.type === 'transcript.items') return { ...message, items: this.items(message.items) };
    if (message.type === 'transcript.append') return this.append(message);
    if (message.type === 'transcript.preview') return this.previewMessage(message);
    if (FACTS.includes(message.type) && !(message.type === 'recall.page' && message.below !== null)) return this.fact(message);
    return message;
  }

  /** The page lost something it was told it has: everything goes whole again. */
  forget() {
    this.known.clear();
    this.groups.clear();
  }

  remember(h) {
    this.known.delete(h);
    this.known.add(h);
    if (this.known.size > KNOWN_MAX) this.known.delete(this.known.values().next().value);
  }

  // ---------- the list ----------

  /** A whole list: another epoch, so an index no longer names the item it named. What the page holds by hash still counts. */
  init(message) {
    this.groups.clear();
    this.preview = { text: message.preview || '', held: message.previewHeld === true };
    const { est } = message;
    const held = this.est;
    const keeps = held && held.n > 0 && held.n <= est.length && estimatesMark(est, held.n) === held.h;
    const n = Math.max(0, est.length - EST_MARGIN);
    this.est = n ? { n, h: estimatesMark(est, n) } : undefined;
    return {
      ...message, items: this.items(message.items),
      ...(keeps ? { est: est.slice(held.n), estFrom: held.n } : {}), ...(this.est ? { estMark: this.est } : {}),
    };
  }

  append(message) {
    if (this.est && message.from < this.est.n) this.est = undefined;
    const { preview, previewHeld, ...rest } = message;
    const change = typeof preview === 'string' ? this.previewChange(preview, previewHeld === true) : undefined;
    return { ...rest, items: this.items(message.items), ...(change ? { preview: change.text, ...(change.at ? { previewAt: change.at } : {}), ...(previewHeld ? { previewHeld } : {}) } : {}) };
  }

  items(items) {
    return items.map((item) => this.item(item));
  }

  /** One item. One that must not lie on the client (copy-privacy.js) goes whole and without a hash, by which the page knows not to store it. O(size). */
  item(item) {
    const { i, ...content } = item;
    const text = JSON.stringify(content);
    const before = this.groups.get(i);
    this.groups.delete(i);
    const parts = Array.isArray(item.rows) ? partsOf(item) : undefined;
    // The row that kept the group off the client is still in it: nothing else needs a look.
    if (parts && before && before.k === item.k && parts.rows.includes(before.refused)) {
      this.keep(i, before);
      return item;
    }
    if (isPrivate(parts ? unseenOf(content, parts, before) : content)) {
      const at = parts ? item.rows.findIndex((row) => isPrivate({ k: item.k, rows: [row] })) : -1;
      if (at >= 0) this.keep(i, { k: item.k, refused: parts.rows[at] });
      return item;
    }
    const h = digest(text);
    const has = this.known.has(h);
    if (parts) this.keep(i, { h, parts, k: item.k });
    const base = parts && before && this.known.has(before.h) ? before : undefined;
    this.remember(h);
    if (has) return { i, h, same: true };
    return base ? patchOf(base, item, parts, h) : { ...item, h };
  }

  /** Remember what was found of group `i`; the oldest of more than TAIL_GROUPS goes. O(1). */
  keep(i, found) {
    this.groups.set(i, found);
    if (this.groups.size > TAIL_GROUPS) this.groups.delete(this.groups.keys().next().value);
  }

  // ---------- the reply being written ----------

  /** `{ text, at? }`: what stands after the first `at` characters the page shows already, or undefined when nothing changed. O(length). */
  previewChange(text, held) {
    const shown = this.preview;
    this.preview = { text, held };
    if (text === shown.text && held === shown.held) return undefined;
    const at = sharedStart(shown.text, text);
    return at ? { text: text.slice(at), at } : { text };
  }

  previewMessage({ v, type, text, held }) {
    const change = this.previewChange(text, held === true);
    return change && { v, type, ...change, ...(held ? { held } : {}) };
  }

  // ---------- facts ----------

  /** A fact goes with its hash, by which the page keeps it; one that must not lie on the client goes without. O(size of the message). */
  fact(message) {
    const { type } = message;
    const text = JSON.stringify(message);
    if (isPrivate(message)) {
      this.facts.set(type, undefined);
      return message;
    }
    const h = digest(text);
    const holds = this.facts.has(type) ? this.facts.get(type) === h : this.known.has(h);
    this.facts.set(type, h);
    if (!holds) return { ...message, h };
    // The page asked for this one and waits: it gets the word that nothing changed.
    return type === 'recall.page' ? { ...message, items: [], h, same: true } : undefined;
  }
}

/** The name of a chat's copy on the client: neither the machine, the folder nor the session id lies there in clear. O(1). */
const chatKey = (origin, sessionId) => `${digest(JSON.stringify(origin)).slice(0, ORIGIN_CHARS)}${digest(JSON.stringify([...origin, sessionId]))}`;

module.exports = { ChatWire, chatKey, FACTS, KNOWN_MAX, TAIL_GROUPS, EST_MARGIN };
