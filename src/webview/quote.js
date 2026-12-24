'use strict';
// Quote lines of the user's own text: a line that starts with `>` is drawn as a quote block, `>>` one level in. The text is never changed: each
// marker stays in the DOM (hidden by the stylesheet), so a selection and Copy give what the user typed. Only text nodes are made, never markup.
const { h } = require('./dom');

/** Deepest quote level drawn; further `>` of a line stay visible text (a line of thousands of them must not nest thousands of boxes). */
const MAX_DEPTH = 5;
const MARKS = new RegExp(`^(?:> ?){0,${MAX_DEPTH}}`);

/** The lines of `text`, each with its newline: `{ depth, mark, rest }`. O(length). */
function quoteLines(text) {
  return String(text).split(/(?<=\n)/).map((line) => {
    const mark = MARKS.exec(line)[0];
    return { depth: mark.split('>').length - 1, mark, rest: line.slice(mark.length) };
  });
}

/**
 * One top-level quote: the box that holds its lines (cut to a few by the stylesheet) and the button that shows the rest, hidden until the page has
 * measured that there is a rest (`fitQuotes`).
 */
function quoteBox(label) {
  const body = h('div', { class: 'quote-body' });
  const more = h('button', { type: 'button', class: 'quote-more', 'data-act': 'quote-more', 'aria-expanded': 'false', 'data-label': label, hidden: true });
  return { quote: h('blockquote', { class: 'user-quote' }, body, more), body };
}

/**
 * `text` as nodes: quoted lines inside nested `blockquote`s, everything else as `inline(part)` makes it. A line that follows a quote without a
 * `>` is outside it (no lazy continuation). `moreLabel` is the text of the "Show more" button. A quote that begins or ends the text is marked
 * `head` or `tail` (text nodes are invisible to `:first-child`), so it takes no room outside the message. O(length).
 */
function quoteNodes(text, inline, moreLabel) {
  const out = [];
  const open = [];
  let plain = '';
  const flush = () => {
    if (plain) out.push(...inline(plain));
    plain = '';
  };
  for (const { depth, mark, rest } of quoteLines(text)) {
    if (!depth) {
      open.length = 0;
      plain += rest;
      continue;
    }
    flush();
    open.length = Math.min(open.length, depth);
    while (open.length < depth) {
      if (open.length) {
        const nested = h('blockquote', { class: 'user-quote' });
        open[open.length - 1].append(nested);
        open.push(nested);
      } else {
        const { quote, body } = quoteBox(moreLabel);
        out.push(quote);
        open.push(body);
      }
    }
    open[depth - 1].append(h('span', { class: 'quote-mark', 'aria-hidden': 'true', text: mark }), ...inline(rest));
  }
  flush();
  const isQuote = (node) => Boolean(node) && node.nodeName === 'BLOCKQUOTE';
  if (isQuote(out[0])) out[0].classList.add('head');
  if (isQuote(out[out.length - 1])) out[out.length - 1].classList.add('tail');
  return out;
}

/** Show "Show more" under each quote of `node` that is cut. All reads, then all writes: one layout for any number of quotes. O(quotes). */
function fitQuotes(node) {
  const bodies = [...node.querySelectorAll('.quote-body')];
  const cut = bodies.map((body) => body.parentElement.classList.contains('open') || body.scrollHeight > body.clientHeight + 1);
  bodies.forEach((body, n) => { body.nextElementSibling.hidden = !cut[n]; });
}

/** Open or close the quote of a "Show more" button; `label(open)` is the button's words for the state (drawn by the stylesheet). */
function toggleQuote(button, label, open = button.getAttribute('aria-expanded') !== 'true') {
  button.parentElement.classList.toggle('open', open);
  button.setAttribute('aria-expanded', String(open));
  button.setAttribute('data-label', label(open));
}

/** Draw `box` again with `paint`: a quote the reader opened stays open (a waiting message is redrawn at each delivery state). O(quotes). */
function repaintQuotes(box, label, paint) {
  const buttons = () => [...box.querySelectorAll('.quote-more')];
  const opened = buttons().map((button) => button.getAttribute('aria-expanded') === 'true');
  paint();
  buttons().forEach((button, n) => { if (opened[n]) toggleQuote(button, label, true); });
  fitQuotes(box);
}

/**
 * `text` for the pinned prompt. With no quote it is one string of words. With one, each run of quoted lines is a `span.pinned-quote` (markers left
 * out) and each run between them a `span.pinned-rest`, one line each. O(length).
 */
function flatQuoteNodes(text) {
  const runs = [];
  for (const { depth, rest } of quoteLines(text)) {
    const quoted = depth > 0;
    const last = runs[runs.length - 1];
    if (last && last.quoted === quoted) last.text += rest;
    else runs.push({ quoted, text: rest });
  }
  const parts = runs.map((run) => ({ quoted: run.quoted, words: run.text.replace(/\s+/g, ' ').trim() })).filter((part) => part.words);
  if (!parts.some((part) => part.quoted)) return parts.map((part) => part.words);
  return parts.map((part) => h('span', { class: part.quoted ? 'pinned-quote' : 'pinned-rest', text: part.words }));
}

module.exports = { quoteNodes, fitQuotes, toggleQuote, repaintQuotes, flatQuoteNodes, quoteLines, MAX_DEPTH };
