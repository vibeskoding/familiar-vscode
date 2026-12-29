'use strict';
// Cuts a long message into parts that are drawn one at a time (webview/long-text.js), so a message of any length is shown whole without a long
// task. A part ends at a blank line before a new block when there is one, else at a line end past twice the target; a fenced block is never cut
// (a huge one is chunked by the code renderer), and a single line past twice the target is cut at a space. The parts joined are the source; in
// Markdown a forced cut inside a table repeats its header, and a part gets the one-line link and footnote definitions it names, both only in what
// is drawn; the parts of a cut table also name the whole table, for Copy. Pure; O(length) time and memory.

const { codeParts, codeSpans, codeRanges } = require('./own-code');

/** Characters a part aims for. */
const PART_CHARS = 6000;
/** A message longer than this is drawn in parts. */
const LONG_CHARS = 40000;

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const BLOCK_CONTINUES = /^(?:\s|[-*+>|]|\d{1,9}[.)]\s)/;
const TABLE_RULE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const DEFINITION = /^ {0,3}\[([^\]\n]{1,200})\]:[ \t]*\S/;
const LABEL = /\[([^\]\n]{1,200})\]/g;

/**
 * `line` in pieces of about `max` characters, cut after a space where there is one and never inside one of `kept` (ranges in order): a cut that
 * falls in one moves to its start, or to its end when the piece starts there. O(length).
 */
function cutLine(line, max, kept) {
  const out = [];
  let at = 0;
  let k = 0;
  while (line.length - at > max) {
    const space = line.lastIndexOf(' ', at + max - 1);
    let end = space > at + max / 2 ? space + 1 : at + max;
    while (k < kept.length && kept[k].end <= end) k += 1;
    if (k < kept.length && kept[k].start < end) end = kept[k].start > at ? kept[k].start : kept[k].end;
    out.push(line.slice(at, end));
    at = end;
  }
  if (at < line.length) out.push(line.slice(at));
  return out;
}

/** The lines of `source`, each with its newline; a line longer than `max` outside a fence comes in pieces. O(length). */
const linesOf = (source) => source.split(/(?<=\n)/);

/**
 * The parts of `source` as `{ source, draw }`: `source` is the slice of the text, `draw` what is rendered (the same, plus a repeated table header
 * or the definitions it names when `markdown`). `head` and `tail` are the whole source of a table cut at the part's start and end. Without
 * `markdown` the text is a person's own: only its code (own-code.js) is kept whole.
 */
function splitText(source, { markdown = true, target = PART_CHARS } = {}) {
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
  /** The closed fenced blocks of a person's own text, the next one first, and where the line being read starts and the next one does. */
  const blocks = markdown ? [] : codeRanges(codeParts(source));
  let block = 0;
  let next = 0;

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
    const at = next;
    next += whole.length;
    if (block < blocks.length && at >= blocks[block].start) {
      if (at === blocks[block].start && size >= target) flush();
      take(whole);
      previous = whole;
      if (next === blocks[block].end) block += 1;
      continue;
    }
    const mark = markdown ? FENCE.exec(whole) : null;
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
    for (const line of whole.length > 2 * target ? cutLine(whole, target, markdown ? [] : codeRanges(codeSpans(whole))) : [whole]) {
      const blank = previous.trim() === '' && previous !== '';
      if (size >= target && blank && !(markdown && BLOCK_CONTINUES.test(line))) flush();
      else if (size >= 2 * target) {
        flush();
        if (header && line.includes('|')) {
          prefix = header;
          head = table;
          parts[parts.length - 1].tail = table;
        }
      }
      if (markdown) {
        if (!line.includes('|')) {
          header = '';
          table = undefined;
        } else if (!header && TABLE_RULE.test(line.trimEnd()) && previous.includes('|')) {
          header = previous + line;
          table = [previous, line];
        } else if (table) table.push(line);
        const definition = DEFINITION.exec(line);
        if (definition) definitions.set(definition[1].toLowerCase(), line.endsWith('\n') ? line : `${line}\n`);
      }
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

module.exports = { splitText, PART_CHARS, LONG_CHARS };
