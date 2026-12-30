'use strict';
// What a drawn reply, document card or table becomes on the clipboard: formatted HTML built from a closed list of tags (no class, data attribute,
// button or style of the page), readable plain text, and a table as TSV or CSV. It reads only nodes the closed-list renderer drew. O(nodes + text).
const { h, markup } = require('./dom');
const { writtenText } = require('./renderers/code');

const KEPT = new Set(['P', 'BR', 'STRONG', 'EM', 'B', 'I', 'DEL', 'S', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'CODE', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'HR', 'SUP', 'SUB']);
/** Elements whose whitespace between children is layout of the markup, not text. */
const CONTAINERS = new Set(['DIV', 'UL', 'OL', 'TABLE', 'THEAD', 'TBODY', 'TR', 'BLOCKQUOTE']);
/** Parts of the page's own, never of the content. */
const SKIPPED = 'button, svg, figcaption, .table-actions, .table-tools, [data-fn-back]';
/** What keeps a table and code readable in a mail or a document; no colour, so the target's own applies. */
const STYLES = Object.freeze({
  table: 'border-collapse: collapse', th: 'border: 1px solid; padding: 4px 8px', td: 'border: 1px solid; padding: 4px 8px',
  pre: 'white-space: pre-wrap; font-family: monospace', code: 'font-family: monospace',
});
const STYLED_TAG = /<(table|th|td|pre|code)(?=[ />])/g;
const ALIGN = /\balign-(center|right)\b/;
const CELLS = new Set(['TH', 'TD']);
/**
 * A spreadsheet may run a pasted cell as a formula when, after any blank or quote, it starts with = + - or @: such a cell is made text with a
 * leading apostrophe, unless all of it is a plain number or one sign with nothing else (a placeholder runs nothing). The patterns are linear.
 */
const FORMULA = /^[\s"]*[=+\-@]/;
const PLAIN_NUMBER = /^\s*[+-]?\d+(?:[.,]\d+)*%?\s*$/;
const LONE_SIGN = /^\s*[=+\-@]\s*$/;
const isFormula = (text) => FORMULA.test(text) && !PLAIN_NUMBER.test(text) && !LONE_SIGN.test(text);

/**
 * The markup of `box` for the clipboard, serialised so that every text is escaped. The styles are written into that text: a `style` attribute set
 * on an element is refused by the page's style policy. In serialised markup only a real tag starts with `<`. O(length).
 */
const htmlOf = (box) => new XMLSerializer().serializeToString(box).replace(STYLED_TAG, (tag, name) => `${tag} style="${STYLES[name]}"`);

const codeBlock = (text) => h('pre', {}, h('code', { text }));

/** A kept element of the clipboard, with the column alignment of a cell (a header reads from the left unless its column says otherwise). */
function kept(source) {
  const align = ALIGN.exec(source.className);
  const side = align ? align[1] : source.tagName === 'TH' && 'left';
  return h(source.tagName.toLowerCase(), side ? { align: side } : {});
}

/** The rows a long table keeps as text until "Show all" is pressed (table-rows.js), drawn into a detached body. */
function hiddenRows(wrapper) {
  const more = wrapper.querySelector('[data-act="table-more"]');
  return more && !wrapper.querySelector('tr.extra') && more.dataset.more ? markup(document.createElement('tbody'), more.dataset.more) : undefined;
}

/** The clipboard table of a drawn table box, with every row it has. */
function tableOf(wrapper) {
  const source = wrapper.querySelector('table');
  const table = kept(source);
  append(table, source);
  const rest = hiddenRows(wrapper);
  if (rest) append(table.querySelector('tbody'), rest);
  return table;
}

/** Append the clipboard form of the children of `source` to `target`. */
function append(target, source) {
  for (const node of source.childNodes) {
    if (node.nodeType === 3) {
      if (!CONTAINERS.has(target.tagName) || node.data.trim()) target.append(node.data);
      continue;
    }
    if (node.nodeType !== 1 || node.matches(SKIPPED)) continue;
    if (node.matches('figure.doc')) append(target, node.querySelector('.doc-preview'));
    else if (node.matches('figure')) target.append(codeBlock(writtenText(node.querySelector('pre > code') || node)));
    else if (node.matches('.table')) target.append(tableOf(node));
    else if (node.matches('input.task-box')) target.append(node.checked ? '[x] ' : '[ ] ');
    else if (node.matches('a[data-url]')) {
      const link = h('a', { href: node.dataset.url });
      append(link, node);
      target.append(link);
    } else if (KEPT.has(node.tagName)) {
      const el = kept(node);
      append(el, node);
      // Here, once: the HTML, TSV, CSV and readable text are all made from this cell.
      if (CELLS.has(el.tagName) && isFormula(el.textContent)) el.prepend("'");
      target.append(el);
    } else append(target, node);
  }
}

const cellText = (cell) => cell.textContent.replace(/\s+/g, ' ').trim();
const rowsOf = (table) => [...table.querySelectorAll('tr')].map((row) => [...row.children].map(cellText));
const tsvOf = (table) => rowsOf(table).map((row) => row.join('\t')).join('\n');
const csvCell = (text) => (/[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
const csvOf = (table) => rowsOf(table).map((row) => row.map(csvCell).join(',')).join('\n');

/** The readable text of a clipboard node: paragraphs apart, lists marked, table rows tab separated. */
function textOf(node) {
  if (node.nodeType === 3) {
    const text = node.data.replace(/\s*\n\s*/g, ' ');
    return node.previousSibling && node.previousSibling.nodeName === 'BR' ? text.trimStart() : text;
  }
  const inner = () => [...node.childNodes].map(textOf).join('');
  switch (node.tagName) {
    case 'BR': return '\n';
    case 'HR': return '---\n\n';
    case 'PRE': return `${node.textContent.replace(/\n$/, '')}\n\n`;
    case 'TABLE': return `${tsvOf(node)}\n\n`;
    case 'UL':
    case 'OL': {
      const first = Number(node.getAttribute('start') || 1);
      const items = [...node.children].map((item, i) => `${node.tagName === 'OL' ? `${first + i}.` : '-'} ${textOf(item).trim().replace(/\n{2,}/g, '\n').replace(/\n/g, '\n  ')}`);
      return `\n${items.join('\n')}\n\n`;
    }
    case 'P': case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6': case 'BLOCKQUOTE': return `${inner().trim()}\n\n`;
    default: return inner();
  }
}

/** `{ text, html }` of the clipboard form of `preview`'s children: `text` is the readable text. */
function formatted(preview) {
  const box = h('div');
  append(box, preview);
  return { text: textOf(box).replace(/\n{3,}/g, '\n\n').trim(), html: htmlOf(box) };
}

/**
 * What a document (a card or a reply) copies as `format`: 'markdown' its source; 'plain' the readable text of `preview`; 'rich' the formatted
 * HTML, with the source as the plain-text part when it is Markdown (an editor gets the Markdown, a mail gets the formatting) and the readable
 * text otherwise (a message).
 */
function documentPayload({ source, preview, format, markdown }) {
  if (format === 'markdown') return { text: source };
  const { text, html } = formatted(preview);
  if (format === 'plain') return { text };
  return { text: markdown ? source : text, html };
}

/**
 * What a table box copies as `format`: 'rich' a real table with TSV, 'markdown' its source, 'csv'. The table is drawn again from its whole source
 * (`renderMarkdown`): a box of a long message holds only its part of the rows (long-text.js).
 */
function tablePayload(wrapper, format, renderMarkdown) {
  if (format === 'markdown') return { text: wrapper.dataset.md };
  const whole = markup(document.createElement('div'), renderMarkdown(wrapper.dataset.md)).querySelector('.table');
  const table = tableOf(whole || wrapper);
  if (format === 'csv') return { text: csvOf(table) };
  return { text: tsvOf(table), html: htmlOf(h('div', {}, table)) };
}

module.exports = { documentPayload, tablePayload };
