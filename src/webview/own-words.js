'use strict';
// The one drawing of a person's own words, wherever the page shows them: code as in a reply (a fenced block in the same code box, a backtick span as
// the same inline code), quote lines (quote.js) and, for the rest, exactly what was typed. No other Markdown is read, and a fenced diagram or document
// stays its source. The fences and backticks stay in the page, hidden, so a selection gives what was typed. Text reaches the page as text; the
// code goes through the escaping of the reply renderer (markdown.js). Every function is O(length).
const { h, markup } = require('./dom');
const { codeParts, codeSpans, cutParts } = require('../core/own-code');
const { inlineCode, fencedCode } = require('./markdown');
const { quoteNodes, quoteLines, markEnds } = require('./quote');

const isCode = (part) => part.code !== undefined;
const drawn = (html) => markup(h('div'), html).firstElementChild;
const chip = (code, files) => drawn(inlineCode(code, files));
const mark = (tag, text) => h(tag, { class: 'code-mark', 'aria-hidden': 'true', text });

/** `text` with its backtick spans as inline code and the rest as `plain(piece)` makes it. */
const spanNodes = (text, plain, files) => codeSpans(text).flatMap((part) => (isCode(part) ? [mark('span', part.open), chip(part.code, files), mark('span', part.close)] : plain(part.text)));

/** A fenced block: the code box of a reply between its two fence lines. */
function blockNode({ code, info, open, close }, { t, files }) {
  // A block between two others takes its own line break in a selection, unless the code ends in one.
  const end = code.endsWith('\n') ? `\n${close}` : close;
  return h('div', { class: 'user-code' }, mark('div', open), drawn(fencedCode({ text: code, info, files, t })), mark('div', end));
}

/** `text` with its code drawn; quote lines stay text. `plain(piece)` gives the nodes of what is no code. */
const codeNodes = (text, { plain = (piece) => [piece], files, t }) => codeParts(text).flatMap((part) => (isCode(part) ? [blockNode(part, { t, files })] : spanNodes(part.text, plain, files)));

/** The text of a message: its code, its quotes, and the rest as `plain(piece)` makes it. */
const ownNodes = (text, { plain, files, t }) => markEnds(codeParts(text).flatMap((part) => (isCode(part)
  ? [blockNode(part, { t, files })]
  : quoteNodes(part.text, (piece) => spanNodes(piece, plain, files), t('trn.quote.more')))));

// ---------- on one line: the queue, the pinned prompt, an earlier question ----------

/** A block on one line: its code as a span, then a space; one with nothing in it stays its fences. */
const flatBlock = (part) => (part.code.trim() ? [{ code: part.code }, { text: ' ' }] : [{ text: part.text }]);

/** `pieces` (`{ text }` and `{ code }`) as one line of words: every run of white space is one space, none at the ends. */
function flatNodes(pieces) {
  const out = [];
  for (const { text, code } of pieces) {
    if (code !== undefined) {
      out.push(chip(code.replace(/\s+/g, ' ').trim()));
      continue;
    }
    const last = typeof out[out.length - 1] === 'string' ? out.pop() : '';
    const words = `${last}${text}`.replace(/\s+/g, ' ');
    const shown = out.length ? words : words.trimStart();
    if (shown) out.push(shown);
  }
  const last = out.length - 1;
  if (typeof out[last] === 'string') out[last] = out[last].trimEnd();
  return out.filter((node) => node !== '');
}

/** `text` as one line of words with its code as inline code. */
const lineNodes = (text) => flatNodes(codeParts(text).flatMap((part) => (isCode(part) ? flatBlock(part) : codeSpans(part.text))));

/**
 * The first `max` characters of `text` for the pinned prompt. With no quote it is one line of words. With one, each run of quoted lines is a
 * `span.pinned-quote` (markers left out) and each run between them a `span.pinned-rest`, one line each.
 */
function pinnedNodes(text, max) {
  const runs = [];
  const add = (quoted, pieces) => {
    const last = runs[runs.length - 1];
    if (last && last.quoted === quoted) last.pieces.push(...pieces);
    else runs.push({ quoted, pieces: [...pieces] });
  };
  for (const part of cutParts(codeParts(text), max)) {
    if (isCode(part)) add(false, flatBlock(part));
    else for (const { depth, rest } of quoteLines(part.text)) add(depth > 0, codeSpans(rest));
  }
  const lines = runs.map(({ quoted, pieces }) => ({ quoted, nodes: flatNodes(pieces) })).filter(({ nodes }) => nodes.length);
  if (!lines.some(({ quoted }) => quoted)) return lines.flatMap(({ nodes }) => nodes);
  return lines.map(({ quoted, nodes }) => h('span', { class: quoted ? 'pinned-quote' : 'pinned-rest' }, nodes));
}

/** The first `max` characters of `text` as an excerpt that keeps its lines: a block is inline code too, for its box would offer to copy a cut text. */
const excerptNodes = (text, max) => cutParts(codeParts(text), max).flatMap((part) => (isCode(part) && part.code.trim() ? [chip(part.code), '\n'] : spanNodes(part.text, (piece) => [piece])));

module.exports = { ownNodes, codeNodes, lineNodes, pinnedNodes, excerptNodes };
