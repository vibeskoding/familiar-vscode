'use strict';
// The messages Familiar holds while a session works (no `vscode` import). A message sent during a turn is not written into the CLI: it waits here,
// in order, each as its own item that can be sent now, edited or removed, and the host sends the first one when the turn has ended. The queue is plain
// data: it keeps the text, the files the message carries and the editor mentions taken when it was sent (a queued message keeps the selection it had,
// FC-SND-04); it never touches a file or a terminal. Items are small objects, the list is an array: every step is O(items).
const logic = require('./composer-logic');

const MAX_ITEMS = 100000;
const MAX_TEXT = 2 ** 26;
const FILE_KINDS = Object.freeze(['file', 'image']);

/** A message kept over a closed page or a reload still goes by itself for this long after it was sent (the mobile app's rule, DEC-288). */
const GOES_BY_ITSELF_MS = 24 * 60 * 60 * 1000;
/**
 * True when `text` is a slash command or a shell line once it is typed: what `sanitize` takes out on the way (a control or tag character) hides none, and
 * neither does an invisible character that stays. O(length).
 */
const isCommandLine = (text) => /^[\s\p{Default_Ignorable_Code_Point}]*[/!]/u.test(logic.sanitize(text));
/** True when a kept message `{ text, at }` that was never written may still go without a click: plain words, not older than that. A command or a shell line never does. O(length). */
const goesByItself = ({ text, at }, now) => !isCommandLine(text) && !(now - at > GOES_BY_ITSELF_MS);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** One item cleaned: `{ id, text, files: [{ kind, name, path, own }], named: [string] }` or undefined. Nothing here is trusted: it may come from saved state. */
function cleanItem(raw) {
  if (!isObject(raw) || typeof raw.id !== 'string' || !raw.id || raw.id.length > 64 || typeof raw.text !== 'string' || raw.text.length > MAX_TEXT) return undefined;
  const files = (Array.isArray(raw.files) ? raw.files : []).filter((f) => isObject(f) && FILE_KINDS.includes(f.kind) && typeof f.name === 'string' && typeof f.path === 'string' && f.path && !logic.carriesMention(f.path))
    .map((f) => ({ kind: f.kind, name: f.name, path: f.path, own: f.own === true }));
  const named = (Array.isArray(raw.named) ? raw.named : []).filter((n) => typeof n === 'string' && !logic.carriesMention(n));
  // Held until a compaction ends (the failed message queued again): the flag is kept with the item, so a reload does not send it early.
  // `at`: when the user sent it. `unsent`: never written, and not to be written without a click (see `goesByItself`).
  // `sentAt`: written and not yet seen in the transcript. `triedAt`: the same of an unconfirmed one, whose record may still come. `unconfirmed`: written or tried, never seen; it waits for the user and is never sent by itself.
  const marks = { ...(raw.afterCompaction === true ? { afterCompaction: true } : {}), ...(raw.manual === true ? { manual: true } : {}), ...(Number.isFinite(raw.sentAt) ? { sentAt: raw.sentAt } : {}), ...(raw.unconfirmed === true && Number.isFinite(raw.triedAt) ? { triedAt: raw.triedAt } : {}), ...(raw.unconfirmed === true ? { unconfirmed: true } : {}), ...(raw.unsent === true ? { unsent: true } : {}), ...(Number.isFinite(raw.at) ? { at: raw.at } : {}), ...(Number.isFinite(raw.restored) ? { restored: raw.restored } : {}) };
  return { id: raw.id, text: raw.text, files, named, ...marks };
}

class SendQueue {
  constructor(items = []) {
    this.items = [];
    for (const raw of Array.isArray(items) ? items.slice(0, MAX_ITEMS) : []) {
      const item = cleanItem(raw);
      if (item && !this.has(item.id)) this.items.push(item);
    }
  }

  get length() {
    return this.items.length;
  }

  has(id) {
    return this.items.some((i) => i.id === id);
  }

  /** The items in order, as copies. */
  list() {
    return this.items.map((i) => ({ ...i, files: i.files.map((f) => ({ ...f })), named: [...i.named] }));
  }

  /** Add at the end (or at `index`); false for an item that does not fit or an id already here. */
  add(raw, index = this.items.length) {
    const item = cleanItem(raw);
    if (!item || this.has(item.id) || this.items.length >= MAX_ITEMS) return false;
    this.items.splice(Math.min(Math.max(index, 0), this.items.length), 0, item);
    return true;
  }

  /** The next item the panel may send by itself: the oldest one that does not wait for the user. */
  first() {
    return this.items.find((i) => !i.unconfirmed && !i.unsent);
  }

  /** Take `id` out; resolves `{ item, index }` (so it can go back in place) or undefined. */
  remove(id) {
    const index = this.items.findIndex((i) => i.id === id);
    if (index < 0) return undefined;
    return { item: this.items.splice(index, 1)[0], index };
  }

  /** New text for `id`, in place; the files whose picture token left the text stay (the host drops them when it sends). False when the id is unknown. */
  edit(id, text) {
    const item = this.items.find((i) => i.id === id);
    if (!item || typeof text !== 'string' || text.length > MAX_TEXT) return false;
    item.text = text;
    // The record of the words it had is no longer this message's.
    delete item.triedAt;
    return true;
  }

  /** A compaction ended: no item waits for it any more. True when one did. */
  compacted() {
    const waiting = this.items.filter((i) => i.afterCompaction);
    for (const item of waiting) delete item.afterCompaction;
    return waiting.length > 0;
  }

  /**
   * The compaction failed, or a reload lost track of it: what waited for it is not sent by itself (not confirmed, the user sends, edits or removes it)
   * and no longer blocks what is behind it. True when an item did.
   */
  compactionFailed() {
    const waiting = this.items.filter((i) => i.afterCompaction);
    for (const item of waiting) {
      delete item.afterCompaction;
      item.unconfirmed = true;
    }
    return waiting.length > 0;
  }

  /** The plain data to keep in saved state. */
  toJSON() {
    return this.list();
  }
}

/** True when an item was written, or tried, by some window. */
const written = (item) => item.sentAt !== undefined || item.unconfirmed === true;

/** True when the record of removals `{ id: time }` takes `item` out; a removal older than its undo does not. */
const isRemoved = (removed, item) => Object.prototype.hasOwnProperty.call(removed, item.id) && !(item.restored >= removed[item.id]);

/**
 * What is saved, when a read of the saved state may be older than this window's last write: `read` (the read) and `own` (what this window
 * last wrote), by id, less what was removed. The read's copy of an item wins, unless only `own` knows it was written. O(items).
 */
function savedView(read, own, removed) {
  const byId = new Map(read.filter(isObject).map((i) => [i.id, i]));
  for (const item of own) {
    const other = byId.get(item.id);
    if (!other || (written(item) && !written(other))) byId.set(item.id, item);
  }
  return [...byId.values()].filter((i) => !isRemoved(removed, i));
}

/**
 * One window's save of a session's held queue over what is stored, which other windows write too. `base` is what this window last stored
 * (`Map id -> written`), `theirs` what is stored now, `mine` what this window holds, `removed` the record of removals (`{ id: time }`).
 * Another window's additions are kept, what this window removed goes, and an item another window removed (it is on the record) or wrote leaves
 * this one (`lost`, the ids to drop). An item that is only missing from `theirs` stays: the editor can give a window an older value than the
 * one it last stored, so absence proves nothing and a message would be lost for good. A removal older than the item's undo does not count.
 * Resolves `{ items, lost, base }`: what to store and the base of the next save. O(items).
 */
function mergeSaved(base, theirs, mine, removed = {}) {
  const stored = new Map(theirs.filter(isObject).map((i) => [i.id, i]));
  const kept = [];
  const lost = [];
  const held = new Set();
  for (const item of mine) {
    held.add(item.id);
    const other = stored.get(item.id);
    if ((base.has(item.id) && isRemoved(removed, item)) || (other && written(other) && !written(item) && !base.get(item.id))) lost.push(item.id);
    else kept.push(item);
  }
  const gone = new Set(lost);
  const others = [...stored.values()].filter((i) => (held.has(i.id) ? gone.has(i.id) : !base.has(i.id) && !isRemoved(removed, i)));
  return { items: [...kept, ...others], lost, base: new Map(kept.map((i) => [i.id, written(i)])) };
}

module.exports = { GOES_BY_ITSELF_MS, goesByItself, isCommandLine, SendQueue, cleanItem, mergeSaved, savedView, MAX_ITEMS };
