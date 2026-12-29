'use strict';
// The code in a person's own message (no `vscode` import): fenced blocks (``` or ~~~ on lines of their own) and backtick spans on one line, by the
// rules of CommonMark. Unlike Markdown, nothing else is read, and a fence that is never closed or a backtick without its partner stays the text
// that was typed. Every part carries its own characters in `text`: the parts joined are the message. Pure; O(length) time and memory.

/** An opening fence line without its line end: the run, then the info string (which holds no backtick after a backtick run). */
const OPENING = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})([^]*)$/;
const CLOSING = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
/** The longest backtick run that opens a span; a longer one stays text. */
const MAX_TICKS = 3;

const withoutEnd = (line) => line.replace(/\r?\n$/, '');

/**
 * For each fence character, the longest closing line at or after each line: whether an opening line has a partner is one look, so a text full of
 * lines that open and never close stays linear. O(lines).
 */
function closingAfter(lines) {
  const longest = { '`': new Uint32Array(lines.length + 1), '~': new Uint32Array(lines.length + 1) };
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    for (const of of Object.values(longest)) of[i] = of[i + 1];
    const run = (CLOSING.exec(withoutEnd(lines[i])) || [])[1];
    if (run) longest[run[0]][i] = Math.max(longest[run[0]][i], run.length);
  }
  return longest;
}

const closes = (line, run) => {
  const mark = CLOSING.exec(withoutEnd(line));
  return Boolean(mark) && mark[1][0] === run[0] && mark[1].length >= run.length;
};

/**
 * `text` in order as `{ text }` and, for a closed fenced block, `{ text, code, info, open, close }`: `code` is what the block holds, without its
 * last line break and with `\n` line ends; `open` and `close` are the fence lines as typed. O(length).
 */
function codeParts(text) {
  if (!text.includes('```') && !text.includes('~~~')) return text ? [{ text }] : [];
  const lines = text.split(/(?<=\n)/);
  const longest = closingAfter(lines);
  const parts = [];
  let plain = [];
  const flush = () => {
    if (plain.length) parts.push({ text: plain.join('') });
    plain = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const [, run, info] = OPENING.exec(withoutEnd(lines[i])) || [];
    if (!run || longest[run[0]][i + 1] < run.length) {
      plain.push(lines[i]);
      continue;
    }
    let end = i + 1;
    while (!closes(lines[end], run)) end += 1;
    flush();
    const code = lines.slice(i + 1, end).join('').replace(/\r\n/g, '\n').replace(/\n$/, '');
    parts.push({ text: lines.slice(i, end + 1).join(''), code, info: info.trim(), open: lines[i], close: lines[end] });
    i = end;
  }
  flush();
  return parts;
}

/** Where the backtick runs of each length up to MAX_TICKS start. O(length). */
function tickRuns(text) {
  const runs = Array.from({ length: MAX_TICKS + 1 }, () => []);
  for (const { 0: run, index } of text.matchAll(/`+/g)) if (run.length <= MAX_TICKS) runs[run.length].push(index);
  return runs;
}

/**
 * `text` (no fenced block in it) in order as `{ text }` and, for a span of code, `{ text, code, open, close }`: a run of one to three backticks and
 * the next run of the same length on the same line. One space at both ends belongs to the marks; a span of blanks stays text, and a backtick after
 * a backslash opens nothing. O(length): every run is passed once per length.
 */
function codeSpans(text) {
  if (!text.includes('`')) return text ? [{ text }] : [];
  const runs = tickRuns(text);
  const next = runs.map(() => 0);
  const opener = /\\[\\`]|`+/g;
  const parts = [];
  let from = 0;
  let lineEnd = -1;
  for (let found = opener.exec(text); found; found = opener.exec(text)) {
    const ticks = found[0].length;
    if (found[0][0] === '\\' || ticks > MAX_TICKS) continue;
    const start = found.index + ticks;
    if (lineEnd < start) {
      const end = text.indexOf('\n', start);
      lineEnd = end < 0 ? text.length : end;
    }
    while (runs[ticks][next[ticks]] < start) next[ticks] += 1;
    const end = runs[ticks][next[ticks]];
    if (end === undefined || end > lineEnd) continue;
    opener.lastIndex = end + ticks;
    const inner = text.slice(start, end);
    if (!inner.trim()) continue;
    const pad = inner.startsWith(' ') && inner.endsWith(' ') ? 1 : 0;
    if (found.index > from) parts.push({ text: text.slice(from, found.index) });
    from = end + ticks;
    parts.push({ text: text.slice(found.index, from), code: inner.slice(pad, inner.length - pad), open: text.slice(found.index, start + pad), close: text.slice(end - pad, from) });
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

/** Where the code of `parts` (codeParts or codeSpans) lies in the text they make: `{ start, end }` in order. O(parts). */
function codeRanges(parts) {
  const out = [];
  let at = 0;
  for (const part of parts) {
    if (part.code !== undefined) out.push({ start: at, end: at + part.text.length });
    at += part.text.length;
  }
  return out;
}

/** `text` without its code. O(length). */
const outsideCode = (text) => codeParts(text).filter((part) => part.code === undefined).flatMap((part) => codeSpans(part.text))
  .filter((part) => part.code === undefined).map((part) => part.text).join('\n');

/** The first `max` characters of `parts`, for an excerpt: the part the cut falls in ends in an ellipsis, a block stays a block. O(parts). */
function cutParts(parts, max) {
  const out = [];
  let left = max;
  for (const part of parts) {
    if (part.text.length > left) {
      const short = (value) => `${value.slice(0, left)}\u2026`;
      out.push(part.code === undefined ? { text: short(part.text) } : { ...part, code: short(part.code) });
      break;
    }
    out.push(part);
    left -= part.text.length;
  }
  return out;
}

module.exports = { codeParts, codeSpans, codeRanges, outsideCode, cutParts };
