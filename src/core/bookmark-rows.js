'use strict';
// The rows of the Bookmarks pane and of the Bookmarks picker (FC-BMK-03, 12, 13, 15; no `vscode` import). A row is built from a stored
// bookmark `{ session, id, at }` (no text is stored) plus what the transcript says when it is read: the first line of the reply, or that
// the reply or the whole session is gone. The pane never sees a session id: each row carries a `ref`, a short opaque name the host maps
// back. Complexity: n bookmarks (unlimited); every function is O(n) or O(length of one reply's first line).
const { copy } = require('./panel-copy');
const { relativeTime } = require('./panel-history');

/** Longest first line a row shows (FC-BMK-12), in characters. */
const FIRST_LINE_CHARS = 120;
/** A first line is looked for in this many characters at most: a reply may be one 300 KB line. */
const SCAN_CHARS = 2000;
const ELLIPSIS = '\u2026';
const LINE_START = /^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d{1,9}[.)]\s+)+/;
const FENCE = /^\s*(?:```|~~~)/;
// A rule line or a table divider. One class in the second branch: overlapping runs of blanks backtrack cubically on a long blank line.
const RULE = /^\s*(?:[-*_]\s*){3,}$|^[\s:|-]+$/;
const MARKS = [
  [/!?\[([^\]]*)\]\([^)]*\)/g, '$1'],
  [/`+/g, ''],
  [/(\*\*|__|~~)/g, ''],
  [/(^|\s)[*_]+(?=\S)|(\S)[*_]+(?=\s|$)/g, '$1$2'],
];
const STATES = Object.freeze(['pending', 'ok', 'gone', 'nosession']);

/** `text` cut to `max` characters (code points) with an ellipsis when it was longer. */
function cut(text, max) {
  const points = Array.from(text.length > max * 2 ? text.slice(0, max * 2) : text);
  return points.length <= max && text.length <= max * 2 ? text : `${points.slice(0, max - 1).join('')}${ELLIPSIS}`;
}

/**
 * The first line of the reply `markdown` as plain text: the first line with words in it, without its Markdown marks (heading, quote,
 * list and emphasis marks, code ticks, link syntax), cut at `max` characters. A reply with no words gives ''. O(SCAN_CHARS).
 */
function firstLine(markdown, max = FIRST_LINE_CHARS) {
  if (typeof markdown !== 'string') return '';
  for (const raw of markdown.slice(0, SCAN_CHARS).split(/\r\n|\r|\n/)) {
    if (FENCE.test(raw) || RULE.test(raw)) continue;
    let line = raw.replace(LINE_START, '');
    for (const [pattern, replacement] of MARKS) line = line.replace(pattern, replacement);
    line = line.replace(/\s+/g, ' ').trim();
    if (line) return cut(line, max);
  }
  return '';
}

const two = (n) => String(n).padStart(2, '0');

/** `hh:mm` for a time today and `yyyy-mm-dd hh:mm` for any other day, in local time (FC-BMK-12). O(1). */
function clockTime(at, now = Date.now()) {
  const d = new Date(at);
  const n = new Date(now);
  const hm = `${two(d.getHours())}:${two(d.getMinutes())}`;
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return sameDay ? hm : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${hm}`;
}

/** `5m ago`, `3d ago`, or `now` (never "now ago") for the time of a This session row. O(1). */
function agoTime(at, now = Date.now()) {
  const rel = relativeTime(at, now);
  return rel && rel !== copy('hist.time.now') ? copy('bm.ago', { time: rel }) : rel;
}

/** The bookmarks of `scope` in the order of the scope: This session oldest saved first, All sessions newest saved first. O(n log n) at most. */
function scoped(bookmarks, scope, sessionId) {
  if (scope === 'all') return [...bookmarks].sort((a, b) => b.at - a.at);
  return bookmarks.filter((b) => b.session === sessionId).sort((a, b) => a.at - b.at);
}

/** Names kept for bookmarks that left the list (so an Undo gives a row its old ref back); beyond this the names of bookmarks not in the list are forgotten. */
const MAX_KEPT_REFS = 1000;

/** Gives a bookmark the same `ref` for as long as it is known, so the pane keeps its selection when the list is rebuilt or a removal is undone. */
class Refs {
  constructor() {
    this.byKey = new Map();
    this.byRef = new Map();
    this.next = 0;
  }

  static keyOf(b) {
    return `${b.session}\0${b.id}`;
  }

  /** The ref of `b` (made on first use). */
  refOf(b) {
    const key = Refs.keyOf(b);
    if (!this.byKey.has(key)) this.byKey.set(key, `b${(this.next += 1)}`);
    return this.byKey.get(key);
  }

  /** Make `list` what the page may name now: a ref of a bookmark that is not in it names nothing (its name is kept for a later Undo, up to MAX_KEPT_REFS). */
  keep(list) {
    this.byRef = new Map();
    for (const b of list) this.byRef.set(this.refOf(b), b);
    if (this.byKey.size <= MAX_KEPT_REFS) return;
    this.byKey = new Map([...this.byKey].filter(([, ref]) => this.byRef.has(ref)));
  }

  /** The bookmark a ref names now, or undefined. */
  get(ref) {
    return typeof ref === 'string' ? this.byRef.get(ref) : undefined;
  }
}

/**
 * The rows the pane gets at once: ref, session title and time, and the first line still unknown (`state` pending). `titleOf(sessionId)`
 * is the session's label or ''. `refs` (a Refs) is updated to the rows. O(n).
 */
function buildRows({ bookmarks, scope, sessionId, titleOf, refs, now = Date.now() }) {
  const list = scoped(bookmarks, scope, sessionId);
  refs.keep(list);
  return list.map((b) => ({
    ref: refs.refOf(b),
    first: null,
    state: 'pending',
    title: (titleOf(b.session) || copy('bm.untitled')).slice(0, 200),
    time: scope === 'all' ? clockTime(b.at, now) : agoTime(b.at, now),
  }));
}

/** `{ ref, first, state }` of a read result `{ state, text }`: the first line of an ok reply, nothing for a gone one. */
function filled(ref, read) {
  const state = STATES.includes(read.state) ? read.state : 'gone';
  return { ref, state, first: state === 'ok' ? firstLine(read.text) : null };
}

module.exports = { ELLIPSIS, FIRST_LINE_CHARS, firstLine, cut, clockTime, agoTime, scoped, Refs, buildRows, filled, STATES };
