'use strict';
// What the viewer of a chat steps through (no `vscode` import): the pictures sent and returned by tools, the drawable blocks of replies and
// the drawable files a tool wrote or a reply links, in the order of the chat. The facts of each entry come from the transcript
// (transcript-session.js `previewBatch`); this module only turns them into a list.
// One identity is listed once, at its newest place: a file by its path, and a picture that follows itself (the same bytes twice in a row).
// Complexity: `entriesOf` is O(length of the text) per fact; `add` is O(1); `list` is O(entries) after a change and O(1) otherwise.
const path = require('path');
const { Marked } = require('marked');
const { localImageRef, refKey } = require('../core/image-ref');
const { langOf } = require('../webview/renderers/detect-input');

/** The tools whose input names a file they write. */
const WRITERS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
/** Files shown as a picture; every other file is listed when a format of the chat draws its name. */
const PICTURE_FILE = /\.(png|jpe?g|gif|webp|svg)$/i;

/** True for a file the viewer shows. `drawable({ name, head })` asks the formats of the chat. O(formats). */
const isViewable = (name, drawable) => PICTURE_FILE.test(name) || drawable({ name: path.basename(name), head: '' });

/** The identity of a drawn block: its language and source. */
const blockPrint = (lang, source) => `h:${refKey(`${lang}\n${source}`)}`;
const sentPlace = (item, n) => `s:${item}:${n}`;
const toolPlace = (item, row, n) => `t:${item}:${row}:${n}`;

/** The fenced blocks and the local links and images of a reply, in reading order. O(length). */
function partsOf(text) {
  const parts = [];
  const marked = new Marked({ gfm: true });
  try {
    marked.walkTokens(marked.lexer(String(text)), (token) => {
      // The language as the chat reads a fence (lower case), so a block clicked there is found here.
      if (token.type === 'code' && langOf(token.lang)) parts.push({ lang: langOf(token.lang), source: token.text });
      else if ((token.type === 'link' || token.type === 'image') && localImageRef(token.href)) parts.push({ href: token.href });
    });
  } catch {
    // A text the parser cannot take (nesting that overflows it) is shown as plain text by the chat: it has nothing to list.
  }
  return parts;
}

/** The path a link names, without its query or anchor and with its escapes read. */
function linkedPath(href) {
  const bare = href.replace(/^file:\/\//i, '').replace(/[?#].*$/, '');
  try {
    return decodeURIComponent(bare);
  } catch {
    return bare;
  }
}

/** A file entry, or undefined when the viewer does not show it or the path cannot be resolved. */
function fileEntry(item, written, { drawable, resolve }) {
  if (!written || !isViewable(written, drawable)) return undefined;
  const file = resolve(written);
  return file ? { kind: 'file', item, key: `f:${file}`, file, label: path.basename(file) } : undefined;
}

/** `bytes` is the size of the record that holds a picture: what reading it costs. */
function sentEntries({ i, pics, bytes }) {
  return pics.map((pic, k) => ({ kind: 'sent', item: i, n: k + 1, key: sentPlace(i, k + 1), print: pic.print, bytes, ...(pic.name ? { mention: pic.name } : {}), label: pic.name ? path.basename(pic.name) : '' }));
}

function replyEntries({ i, text }, env) {
  const out = [];
  for (const part of partsOf(text)) {
    if (part.href !== undefined) {
      out.push(fileEntry(i, linkedPath(part.href), env));
    } else if (env.drawable({ lang: part.lang, head: part.source })) {
      const print = blockPrint(part.lang, part.source);
      out.push({ kind: 'block', item: i, key: `b:${i}:${print}`, alias: print, lang: part.lang, source: part.source, label: '' });
    }
  }
  return out.filter(Boolean);
}

/** The pictures of a tool row (a picture read from a file is that file) or the file the row writes. */
function rowEntries(item, { row, name, file, pics, bytes }, env) {
  if (WRITERS.has(name)) return [fileEntry(item, file, env)].filter(Boolean);
  const read = file && PICTURE_FILE.test(file) && pics.length === 1 ? env.resolve(file) : undefined;
  return pics.map((print, k) => {
    const place = toolPlace(item, row, k + 1);
    return { kind: 'tool', item, row, n: k + 1, key: read ? `f:${read}` : place, alias: place, print, bytes, ...(read ? { file: read } : {}), label: read ? path.basename(read) : '' };
  });
}

/**
 * The entries of one fact, in reading order. `drawable({ lang, name, head })` asks the formats of the chat, `resolve(written)` gives the
 * absolute path a written one means, or undefined.
 */
function entriesOf(fact, env) {
  if (fact.kind === 'user') return sentEntries(fact);
  if (fact.kind === 'assistant') return replyEntries(fact, env);
  return fact.rows.flatMap((row) => rowEntries(fact.i, row, env));
}

/** The list of a chat. Entries are added in the order of the chat; an identity met again moves to its newest place. */
class EntryList {
  constructor() {
    this.byKey = new Map();
    this.aliases = new Map();
    this.gone = new Set();
    this.last = undefined;
    this.cache = undefined;
  }

  /**
   * Leave out the entries that turned out to be gone, here and when their records are read again. A file may still be written (the call
   * that writes it is listed before it ends), so a file comes back with the next reading of its record. O(keys).
   */
  forget(keys) {
    for (const key of keys) {
      const listed = this.byKey.get(key);
      if (!listed || listed.kind !== 'file') this.gone.add(key);
      this.byKey.delete(key);
    }
    this.cache = undefined;
  }

  add(entry) {
    if (this.gone.has(entry.key)) return;
    // A listed identity leads nowhere else: an entry read again would otherwise close a loop of places.
    this.aliases.delete(entry.key);
    const previous = this.last && this.byKey.get(this.last);
    if (entry.print && previous && previous.print === entry.print && previous.key !== entry.key) {
      this.byKey.delete(previous.key);
      this.aliases.set(previous.key, entry.key);
    }
    this.byKey.delete(entry.key);
    this.byKey.set(entry.key, entry);
    if (entry.alias && entry.alias !== entry.key) this.aliases.set(entry.alias, entry.key);
    this.last = entry.key;
    this.cache = undefined;
  }

  get entries() {
    this.cache ||= [...this.byKey.values()];
    return this.cache;
  }

  /** The position of the identity or place `key`, or -1. O(entries). */
  indexOf(key) {
    let found = key;
    while (!this.byKey.has(found) && this.aliases.has(found)) found = this.aliases.get(found);
    return this.byKey.has(found) ? this.entries.indexOf(this.byKey.get(found)) : -1;
  }
}

module.exports = { WRITERS, PICTURE_FILE, isViewable, entriesOf, EntryList, blockPrint, sentPlace, toolPlace, partsOf };
