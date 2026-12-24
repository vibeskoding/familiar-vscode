'use strict';
// The digest of one assistant message (no `vscode` import; spec section 6.1, 6.5 and 9). `parseMessage(text)` finds the fenced blocks whose
// info string is exactly `familiar-digest` and validates each (digest-schema.js); a reply without such a block may still carry a numbered
// "Decided for you" list, which gives decided items only (never a question: a button guessed from prose is how a wrong answer gets sent).
// The text is untrusted and is only read: nothing is run, opened or sent from here.
//
// Fences follow CommonMark: an opening line of at most 3 spaces then 3 or more backticks (the info string holds none) or tildes, a closing
// line of the same character, at least as long, with nothing after it. A fence inside another fence is text. A fence nested in a list item
// or a block quote is not looked for (documented limit). Complexity: one pass over the lines, O(length) time and O(items) space; the
// prefilters look for the two markers first, so a message that has neither costs one scan. No regular expression runs over the text of a reply (see the note above the scans).
const { FENCE_TAG, validateBlock, key } = require('./digest-schema');

const HEADING_MARK = 'decided for you';
/** The tag of an item read from the numbered list, shown as "Read from text". */
const SOURCE_TEXT = 'text';
const TAB = 9;
const SPACE = 32;
const BACKTICK = 96;
const TILDE = 126;
const HASH = 35;
const STAR = 42;
const MAX_NUMBER_DIGITS = 9;

// No regular expression runs over the text of a reply here. Every pattern of an earlier version that could fail after a long run (a `.` that does not
// match U+2028, `\s+` followed by `.+`, a fence marker run followed by `(.*)$`) backtracked in O(n^2) on a crafted line; the scans below read each
// character once. Lines end at a line feed, a carriage return or a carriage return line feed (CommonMark); U+2028 and U+2029 are ordinary characters (the shared
// corpus pins this).

/** True for the characters `\s` and `String.prototype.trim` treat as white space (the set the mobile corpus pins). */
function isWhite(c) {
  return c === SPACE || (c >= 9 && c <= 13) || c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
}

/** Index of the first non-white character of `src` from `from` before `end` (or `end`). O(run). */
function skipWhite(src, from, end) {
  let i = from;
  while (i < end && isWhite(src.charCodeAt(i))) i += 1;
  return i;
}

/** The lines of `src` as `{ starts, ends }` (offsets; `ends` exclude the terminator). One pass, O(length). */
function splitLines(src) {
  const starts = [];
  const ends = [];
  let start = 0;
  for (let i = 0; i < src.length; i += 1) {
    const c = src.charCodeAt(i);
    if (c === 10 || c === 13) {
      starts.push(start);
      ends.push(i);
      if (c === 13 && src.charCodeAt(i + 1) === 10) i += 1;
      start = i + 1;
    }
  }
  starts.push(start);
  ends.push(src.length);
  return { starts, ends };
}

/** `{ char, size, after }` of an opening fence on the line [s, e): up to 3 spaces, then 3 or more backticks or tildes; or undefined. */
function fenceAt(src, s, e) {
  let i = s;
  while (i < e && i - s < 4 && src.charCodeAt(i) === SPACE) i += 1;
  if (i - s > 3) return undefined;
  const c = src.charCodeAt(i);
  if (c !== BACKTICK && c !== TILDE) return undefined;
  let j = i;
  while (j < e && src.charCodeAt(j) === c) j += 1;
  return j - i >= 3 ? { char: c, size: j - i, after: j } : undefined;
}

/** True when the line [s, e) is a closing fence for `open`: up to 3 spaces, at least as many of the same character, then only spaces and tabs. */
function closesFence(src, s, e, open) {
  const close = fenceAt(src, s, e);
  if (!close || close.char !== open.char || close.size < open.size) return false;
  for (let i = close.after; i < e; i += 1) {
    const c = src.charCodeAt(i);
    if (c !== SPACE && c !== TAB) return false;
  }
  return true;
}

/**
 * The fences of `src` as `{ info, body, closed, start }` in order (`start` is the line index; `body` is the raw text between the fence lines, so JSON inside
 * keeps its own characters), and `inside[i]` for each line that belongs to a fence. A fence that never closes runs to the end and is `closed: false`. O(length).
 */
function fences(src, lines) {
  const found = [];
  const inside = new Array(lines.starts.length).fill(false);
  let open;
  for (let n = 0; n < lines.starts.length; n += 1) {
    const s = lines.starts[n];
    const e = lines.ends[n];
    if (!open) {
      const mark = fenceAt(src, s, e);
      if (!mark) continue;
      const rest = src.slice(mark.after, e);
      // A line that holds U+2028 or U+2029 is not a fence opening (the shared corpus pins this; the page's renderer reads it the same way).
      if (rest.includes('\u2028') || rest.includes('\u2029')) continue;
      const info = rest.trim();
      // The info string of a backtick fence holds no backtick (CommonMark).
      if (mark.char === BACKTICK && info.includes('`')) continue;
      open = { char: mark.char, size: mark.size, info, bodyStart: n + 1 < lines.starts.length ? lines.starts[n + 1] : src.length, start: n };
      inside[n] = true;
      continue;
    }
    inside[n] = true;
    if (closesFence(src, s, e, open)) {
      found.push({ info: open.info, body: src.slice(open.bodyStart, Math.max(open.bodyStart, s - 1)), closed: true, start: open.start });
      open = undefined;
    }
  }
  if (open) found.push({ info: open.info, body: src.slice(open.bodyStart), closed: false, start: open.start });
  return { found, inside };
}

/** True when the line [s, e) is the heading `Decided for you`: up to 3 white characters, an optional `#` run (1 to 6) with white space or `**`, the words, an optional `**` and `:`, then white space only. */
function isHeading(src, s, e) {
  let i = s;
  while (i < e && i - s < 3 && isWhite(src.charCodeAt(i))) i += 1;
  if (src.charCodeAt(i) === HASH) {
    let j = i;
    while (j < e && src.charCodeAt(j) === HASH) j += 1;
    if (j - i <= 6 && j < e && isWhite(src.charCodeAt(j))) i = skipWhite(src, j, e);
  } else if (src.charCodeAt(i) === STAR && src.charCodeAt(i + 1) === STAR) {
    i += 2;
  }
  if (!asciiEquals(src, i, HEADING_MARK)) return false;
  i += HEADING_MARK.length;
  if (src.charCodeAt(i) === STAR && src.charCodeAt(i + 1) === STAR) i += 2;
  if (src.charCodeAt(i) === 58) i += 1;
  return skipWhite(src, i, e) >= e;
}

/** True when `src` at `at` spells `word` (lower case ASCII) in any ASCII case; no other character folds (U+0130 and U+212A do not). */
function asciiEquals(src, at, word) {
  if (at + word.length > src.length) return false;
  for (let k = 0; k < word.length; k += 1) {
    let c = src.charCodeAt(at + k);
    if (c >= 65 && c <= 90) c += 32;
    if (c !== word.charCodeAt(k)) return false;
  }
  return true;
}

const isDigit = (c) => c >= 48 && c <= 57;
const isMarker = (c) => c === 46 || c === 41 || c === 58;

/**
 * `{ n, text }` of a numbered line [s, e): optional white space, then `#n` (followed by `.`, `)`, `:` or white space) or `n.`, `n)`, `n:` (1 to 9 ASCII
 * digits), then white space, then the rest of the line trimmed (maybe empty). Or undefined.
 */
function numberedAt(src, s, e) {
  let i = skipWhite(src, s, e);
  const hashed = src.charCodeAt(i) === HASH && i < e;
  if (hashed) i += 1;
  let j = i;
  while (j < e && j - i <= MAX_NUMBER_DIGITS && isDigit(src.charCodeAt(j))) j += 1;
  const digits = j - i;
  if (digits < 1 || digits > MAX_NUMBER_DIGITS) return undefined;
  let k = j;
  if (k < e && isMarker(src.charCodeAt(k))) k += 1;
  else if (!hashed) return undefined;
  const text = skipWhite(src, k, e);
  if (text === k) return undefined;
  // With nothing after the white space, the last white-space character is the text (`\\s+` needs one before it): "1. " has no text and is not an item, "1.  " has a blank one.
  if (text >= e) {
    const last = src.charCodeAt(e - 1);
    return e - k >= 2 && last !== 0x2028 && last !== 0x2029 ? { n: Number(src.slice(i, j)), text: '' } : undefined;
  }
  const rest = src.slice(text, e);
  // A line whose text holds U+2028 or U+2029 is not a numbered line (they may be part of the white space before the text).
  if (rest.includes('\u2028') || rest.includes('\u2029')) return undefined;
  return { n: Number(src.slice(i, j)), text: rest.trim() };
}

/** Decided items of the first "Decided for you" list outside a fence, or []. The last line of a number wins; a number below 1 is skipped. O(length). */
function decidedList(src, lines, inside) {
  const items = new Map();
  for (let i = 0; i < lines.starts.length; i += 1) {
    if (inside[i] || !isHeading(src, lines.starts[i], lines.ends[i])) continue;
    for (let j = i + 1; j < lines.starts.length && !inside[j]; j += 1) {
      const line = numberedAt(src, lines.starts[j], lines.ends[j]);
      if (!line) break;
      if (line.n < 1 || !line.text) continue;
      items.delete(key.decision(line.n));
      items.set(key.decision(line.n), { kind: 'decision', key: key.decision(line.n), n: line.n, text: line.text, undoable: true, source: SOURCE_TEXT });
    }
    if (items.size) break;
  }
  return [...items.values()];
}

/**
 * What one assistant message holds: `{ items, invalid, skipped, notes, source }`.
 *  - `source` is `fence` when a `familiar-digest` block was present (it wins over the heuristic even when it is unreadable), `text` for the
 *    numbered list, else `none`.
 *  - `notes` has one entry per block that could not be used: `{ status: 'version' | 'invalid' | 'open', version? }`, for the card's note.
 * The same key in two blocks of one message: none of its items is kept (ambiguous). Never throws.
 */
function parseMessage(text) {
  const empty = { items: [], invalid: [], skipped: 0, notes: [], source: 'none' };
  const source = typeof text === 'string' ? text : '';
  const wantsBlock = source.includes(FENCE_TAG);
  const wantsList = source.toLowerCase().includes(HEADING_MARK);
  if (!wantsBlock && !wantsList) return empty;
  const lines = splitLines(source);
  const { found, inside } = fences(source, lines);
  const blocks = found.filter((f) => f.info === FENCE_TAG);
  if (!blocks.length) return wantsList ? { ...empty, items: decidedList(source, lines, inside), source: 'text' } : empty;
  const out = { ...empty, source: 'fence' };
  const read = [];
  const uses = new Map();
  for (const block of blocks) {
    if (!block.closed) {
      out.notes.push({ status: 'open' });
      continue;
    }
    const result = validateBlock(block.body);
    if (result.status !== 'ok') {
      out.notes.push(result.status === 'version' ? { status: 'version', version: result.version } : { status: 'invalid' });
      continue;
    }
    // A loop, not a spread: a block of 130,000 invalid items would overflow the call stack of `push(...)`.
    for (const bad of result.invalid) out.invalid.push(bad);
    out.skipped += result.skipped;
    for (const item of result.items) {
      read.push(item);
      uses.set(item.key, (uses.get(item.key) || 0) + 1);
    }
  }
  // A key that two blocks of one reply share is as ambiguous as one repeated inside a block: none of its items is kept.
  for (const item of read) {
    if (uses.get(item.key) > 1) out.invalid.push({ index: -1, field: 'key', reason: 'duplicate' });
    else out.items.push(item);
  }
  return out;
}

module.exports = { parseMessage, splitLines, fences, decidedList, isWhite, SOURCE_TEXT };
