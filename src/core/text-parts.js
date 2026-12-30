'use strict';
// Cuts a long message into parts that are drawn one at a time (webview/long-text.js), so a message of any length is shown whole without a long
// task. A part ends at a blank line before a new block when there is one, else at a line end past twice the target; a fenced block is never cut
// (a huge one is chunked by the code renderer), and a single line past twice the target is cut at a space. The parts joined are the source; in
// Markdown a forced cut inside a table repeats its header, and a part gets the one-line link and footnote definitions it names, both only in what
// is drawn; the parts of a cut table also name the whole table, for Copy. Pure; O(length) time and memory.

const { codeParts, codeSpans } = require('./own-code');

/** Characters a part aims for. */
const PART_CHARS = 6000;
/** A message longer than this is drawn in parts. */
const LONG_CHARS = 40000;
/** Pieces of code (blocks and spans) in one part of a person's own message, at most: the layout of a box grows faster than the count of its pieces. */
const PART_CODES = 250;
/** As much of the start of a cut line as says how it is quoted (webview/quote.js reads at most five `> `). */
const LINE_HEAD = 10;
/** Stands hidden where a line is cut between two parts, so that Copy joins it again. A noncharacter, so no text needs it. */
const CUT = '\uFDD1';
/** `text` of a selection without the line breaks the page puts around a cut. O(length). */
const withoutCuts = (text) => (text.includes(CUT) ? text.replace(/\n?\uFDD1\n?/g, '') : text);

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const BLOCK_CONTINUES = /^(?:\s|[-*+>|]|\d{1,9}[.)]\s)/;
const TABLE_RULE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const DEFINITION = /^ {0,3}\[([^\]\n]{1,200})\]:[ \t]*\S/;
const LABEL = /\[([^\]\n]{1,200})\]/g;

/** `line` in pieces of at most `max` characters, cut after a space where there is one. O(length). */
function cutLine(line, max) {
  const out = [];
  let at = 0;
  while (line.length - at > max) {
    const space = line.lastIndexOf(' ', at + max - 1);
    const end = space > at + max / 2 ? space + 1 : at + max;
    out.push(line.slice(at, end));
    at = end;
  }
  out.push(line.slice(at));
  return out;
}

/** The lines of `source`, each with its newline; a line longer than `max` outside a fence comes in pieces. O(length). */
const linesOf = (source) => source.split(/(?<=\n)/);

/**
 * The parts of `source` as `{ source, draw }`: `source` is the slice of the text, `draw` what is rendered (the same, plus a repeated table header
 * or the definitions it names). `head` and `tail` are the whole source of a table cut at the part's start and end.
 */
function splitText(source, { target = PART_CHARS } = {}) {
  const parts = [];
  const definitions = new Map();
  let held = [];
  let size = 0;
  let fence;
  let header = '';
  let previous = '';
  let prefix = '';
  /** The lines of the table being read, and of the one the next part continues. */
  let table;
  let head;

  const flush = () => {
    if (!held.length) return;
    const text = held.join('');
    parts.push({ source: text, prefix, head });
    head = undefined;
    held = [];
    size = 0;
    prefix = '';
  };
  const take = (line) => {
    held.push(line);
    size += line.length;
  };

  for (const whole of linesOf(source)) {
    const mark = FENCE.exec(whole);
    if (fence) {
      take(whole);
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && whole.trim() === mark[1]) fence = undefined;
      previous = whole;
      continue;
    }
    if (mark) {
      if (size >= target) flush();
      fence = mark[1];
      header = '';
      table = undefined;
      take(whole);
      previous = whole;
      continue;
    }
    for (const line of whole.length > 2 * target ? cutLine(whole, target) : [whole]) {
      const blank = previous.trim() === '' && previous !== '';
      if (size >= target && blank && !BLOCK_CONTINUES.test(line)) flush();
      else if (size >= 2 * target) {
        flush();
        if (header && line.includes('|')) {
          prefix = header;
          head = table;
          parts[parts.length - 1].tail = table;
        }
      }
      if (!line.includes('|')) {
        header = '';
        table = undefined;
      } else if (!header && TABLE_RULE.test(line.trimEnd()) && previous.includes('|')) {
        header = previous + line;
        table = [previous, line];
      } else if (table) table.push(line);
      const definition = DEFINITION.exec(line);
      if (definition) definitions.set(definition[1].toLowerCase(), line.endsWith('\n') ? line : `${line}\n`);
      take(line);
      previous = line;
    }
  }
  flush();
  // Joined once per table, however many parts it spans.
  const wholes = new Map();
  const whole = (lines) => {
    if (lines && !wholes.has(lines)) wholes.set(lines, lines.join('').trim());
    return wholes.get(lines);
  };
  return parts.map((part) => ({ source: part.source, draw: part.prefix + part.source + definitionsFor(part.source, definitions), head: whole(part.head), tail: whole(part.tail) }));
}

/** The definition lines `text` names and does not hold, as a block to append. O(length of the text + definitions found). */
function definitionsFor(text, definitions) {
  if (!definitions.size) return '';
  const wanted = new Set();
  for (const match of text.matchAll(LABEL)) {
    const name = match[1].toLowerCase();
    const line = definitions.get(name);
    if (line && !text.includes(line.trimEnd())) wanted.add(line);
  }
  return wanted.size ? `\n\n${[...wanted].join('')}` : '';
}

/** A line of a person's own text, given as its spans (codeSpans), in pieces of about `target` characters and at most `codes` spans; no span is cut. O(length). */
function cutOwnLine(spans, target, codes) {
  const out = [];
  for (const span of spans) {
    for (const text of span.code === undefined ? cutLine(span.text, target) : [span.text]) {
      const count = span.code === undefined ? 0 : 1;
      const last = out[out.length - 1];
      if (last && last.text.length + text.length <= target && last.count + count <= codes) {
        last.text += text;
        last.count += count;
      } else out.push({ text, count });
    }
  }
  return out;
}

/** What a person's own text is cut between: its fenced blocks whole and its lines, `{ text, count }` with the pieces of code in each. O(length). */
const ownPieces = (source, target, codes) => codeParts(source).flatMap((part) => (part.code !== undefined ? [{ text: part.text, count: 1 }]
  : linesOf(part.text).flatMap((line) => {
    const spans = codeSpans(line);
    const count = spans.filter((span) => span.code !== undefined).length;
    return line.length > 2 * target || count > codes ? cutOwnLine(spans, target, codes).map((piece, n) => (n ? { ...piece, continues: line.slice(0, LINE_HEAD) } : piece)) : [{ text: line, count }];
  })));

/**
 * The parts of a person's own text (own-code.js), `{ source, draw }` like splitText's: cut at a blank line when there is one, else at a line end past
 * twice `target` or before more than `codes` pieces of code. A block or a span is never cut, and nothing is repeated. A line too long for one part
 * is cut inside: the part before is marked `cut`, and the next one `continues` it (the start of that line). O(length).
 */
function splitOwn(source, { target = PART_CHARS, codes = PART_CODES } = {}) {
  const parts = [];
  let held = [];
  let size = 0;
  let count = 0;
  let previous = '';
  let continues;
  const flush = () => {
    const text = held.join('');
    if (text) parts.push({ source: text, draw: text, continues });
    held = [];
    size = 0;
    count = 0;
  };
  for (const piece of ownPieces(source, target, codes)) {
    const blank = previous !== '' && previous.trim() === '';
    if ((size >= target && blank) || size >= 2 * target || count + piece.count > codes) {
      flush();
      continues = piece.continues;
      if (continues !== undefined) parts[parts.length - 1].cut = true;
    }
    held.push(piece.text);
    size += piece.text.length;
    count += piece.count;
    previous = piece.text;
  }
  flush();
  return parts;
}

/** True when a person's own text is drawn in parts: it is long, or holds more code than one part. O(length). */
const isOwnLong = (source) => source.length > LONG_CHARS
  || (/`|~~~/.test(source) && ownPieces(source, PART_CHARS, Infinity).reduce((sum, piece) => sum + piece.count, 0) > PART_CODES);

module.exports = { splitText, splitOwn, isOwnLong, withoutCuts, CUT, PART_CHARS, PART_CODES, LONG_CHARS };
