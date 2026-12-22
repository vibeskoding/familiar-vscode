'use strict';
// The digest of one assistant message (no `vscode` import; spec section 6.1, 6.5 and 9). `parseMessage(text)` finds the fenced blocks whose
// info string is exactly `familiar-digest` and validates each (digest-schema.js); a reply without such a block may still carry a numbered
// "Decided for you" list, which gives decided items only (never a question: a button guessed from prose is how a wrong answer gets sent).
// The text is untrusted and is only read: nothing is run, opened or sent from here.
//
// Fences follow CommonMark: an opening line of at most 3 spaces then 3 or more backticks (the info string holds none) or tildes, a closing
// line of the same character, at least as long, with nothing after it. A fence inside another fence is text. A fence nested in a list item
// or a block quote is not looked for (documented limit). Complexity: one pass over the lines, O(length) time and O(items) space; the
// prefilters `indexOf` the two markers first, so a message that has neither costs one scan. Every regular expression is anchored and linear.
const { FENCE_TAG, validateBlock, key } = require('./digest-schema');

const HEADING_MARK = 'decided for you';
const OPEN_FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const CLOSE_FENCE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const HEADING_RE = /^\s{0,3}(?:#{1,6}\s+|\*\*)?decided for you(?:\*\*)?:?\s*$/i;
const NUMBERED_RE = /^\s*(?:#(\d{1,9})(?:[.):]|(?=\s))|(\d{1,9})[.):])\s+(.+)$/;
/** The tag of an item read from the numbered list, shown as "Read from text". */
const SOURCE_TEXT = 'text';

/**
 * The fences of `lines`: `{ info, body, closed, start }` in order. A fence that never closes runs to the end of the message and is `closed: false`.
 * Lines that belong to a fence (opening, content, closing) are marked in `inside` so the heuristic does not read them. O(lines).
 */
function fences(lines) {
  const found = [];
  const inside = new Array(lines.length).fill(false);
  let open;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!open) {
      const m = OPEN_FENCE_RE.exec(line);
      if (m && !(m[1][0] === '`' && m[2].includes('`'))) {
        open = { char: m[1][0], size: m[1].length, info: m[2].trim(), body: [], start: i };
        inside[i] = true;
      }
      continue;
    }
    inside[i] = true;
    const close = CLOSE_FENCE_RE.exec(line);
    if (close && close[1][0] === open.char && close[1].length >= open.size) {
      found.push({ info: open.info, body: open.body.join('\n'), closed: true, start: open.start });
      open = undefined;
    } else {
      open.body.push(line);
    }
  }
  if (open) found.push({ info: open.info, body: open.body.join('\n'), closed: false, start: open.start });
  return { found, inside };
}

/** Decided items of the first "Decided for you" list outside a fence, or []. The last line of a number wins; a number below 1 is skipped. O(lines). */
function decidedList(lines, inside) {
  const items = new Map();
  for (let i = 0; i < lines.length; i += 1) {
    if (inside[i] || !HEADING_RE.test(lines[i])) continue;
    for (let j = i + 1; j < lines.length && !inside[j]; j += 1) {
      const m = NUMBERED_RE.exec(lines[j]);
      if (!m) break;
      const n = Number(m[1] || m[2]);
      const text = m[3].trim();
      if (n < 1 || !text) continue;
      items.delete(key.decision(n));
      items.set(key.decision(n), { kind: 'decision', key: key.decision(n), n, text, undoable: true, source: SOURCE_TEXT });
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
  const lines = source.split(/\r\n|\n|\r/);
  const { found, inside } = fences(lines);
  const blocks = found.filter((f) => f.info === FENCE_TAG);
  if (!blocks.length) return wantsList ? { ...empty, items: decidedList(lines, inside), source: 'text' } : empty;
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

module.exports = { parseMessage, fences, decidedList, SOURCE_TEXT };
