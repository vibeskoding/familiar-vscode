'use strict';
// How each block of the plugin tray looks (core/plugin-panel.js makes the blocks). Every string reaches the page as text, and a word that is not
// drawn as one (an icon, a column name, a count) is still there as a title or an accessible name. What depends on the content is set through
// CSSOM: the page's policy refuses style attributes. Every function is linear in what it draws.
const { h } = require('./dom');
const { glyph } = require('./glyph');
const { buttonIcon, keyIcon, iconNode } = require('./plugin-icons');
const { paint } = require('./renderers/ansi/view');

/** Above this many counted steps the summary draws one bar, not a segment for each. */
const MAX_SEGMENTS = 20;
const MAX_LEVEL = 4;
/** Blocks that share a line when they fit. */
const ONE_LINE = new Set(['heading', 'pairs', 'buttons']);

const textOf = (cell) => (typeof cell === 'string' ? cell : cell.glyph);
const levelOf = (level) => (level ? String(Math.min(level, MAX_LEVEL)) : undefined);
/** A state as a mark; the glyph it was drawn with stays as its name. */
const mark = ({ state, glyph }) => h('span', { class: 'plg-mark', role: 'img', 'aria-label': glyph, title: glyph, 'data-state': state });
const unseen = (text) => h('span', { class: 'sr-only', text });
const quiet = ({ kind }) => (kind === 'index' || kind === 'measure' ? `plg-m plg-${kind}` : undefined);
const track = (value, attrs) => h('progress', { class: 'plg-track', max: '1', value: String(value), ...attrs });

/** True when the counted steps may stand as the picture of the share: the done ones make that share, to the point a figure is rounded by. */
function segmented(percent, counts) {
  const steps = counts.reduce((sum, { count }) => sum + count, 0);
  const done = counts.reduce((sum, { state, count }) => sum + (state === 'done' ? count : 0), 0);
  return percent !== undefined && steps > 0 && steps <= MAX_SEGMENTS && Math.abs((100 * done) / steps - percent) <= 1;
}

/**
 * The line above a table that sums it up: the share, a bar, and its other words. Where the counts make the share, the bar has a segment for each
 * step and is named by them; else it is the share's own and the counts are written out. The row's own state is said, not drawn.
 */
function summaryNode({ percent, counts, mark: own, rest }, names) {
  const steps = segmented(percent, counts);
  const said = counts.map(({ state, glyph, count }) => `${glyph} ${count} ${names[state]}`).join(', ');
  let progress;
  if (steps) {
    const segments = counts.flatMap(({ state, count }) => Array.from({ length: count }, () => h('i', { 'data-state': state })));
    progress = h('span', { class: 'plg-steps', role: 'img', 'aria-label': said, title: said }, segments);
  } else if (percent !== undefined) progress = track(percent / 100, { 'aria-hidden': 'true' });
  return h('div', { class: 'plg-sum' }, own && unseen(own.glyph), percent !== undefined && h('b', { text: `${percent}%` }), progress,
    !steps && counts.length > 0 && h('span', { class: 'plg-counts' }, counts.map((count) => h('span', null, mark(count), String(count.count)))),
    rest.map((text) => h('span', { class: 'plg-m', dir: 'auto', text })));
}

/**
 * A table with its columns kept. One with states has them first, as marks, and shows neither its column names nor its numbers: a name is the title
 * of a measure and a number joins the title of its row's words.
 */
function grid({ columns, head, rows, levels }) {
  const marks = columns.findIndex((column) => column.kind === 'state');
  const compact = marks >= 0;
  const numbers = columns.findIndex((column) => column.kind === 'index');
  const words = columns.findIndex((column) => column.kind === 'text');
  const order = [...columns.keys()].sort((a, b) => (b === marks) - (a === marks));
  const className = (i) => (i === marks ? 'plg-mc' : quiet(columns[i]));
  const heading = head && h('thead', null, h('tr', null, order.map((i) => h('th', { scope: 'col', class: className(i), dir: 'auto' },
    compact ? unseen(head[i]) : head[i]))));
  const content = (cells, i) => {
    const text = cells[i] && textOf(cells[i]);
    if (i === marks) return cells[i] && mark(cells[i]);
    if (compact && i === numbers) return unseen(text);
    if (columns[i].kind === 'text') {
      const title = compact && i === words && numbers >= 0 ? `${cells[numbers]} ${text}`.trim() : text;
      return h('span', { class: 'plg-words', title: title || undefined, text });
    }
    return h('span', { title: compact && columns[i].kind === 'measure' && head ? head[i] : undefined, text });
  };
  const body = h('tbody', null, rows.map((cells, r) => h('tr', { 'data-state': cells[marks]?.state, 'data-level': levelOf(levels?.[r]) },
    order.map((i) => h('td', { class: className(i), dir: 'auto' }, content(cells, i))))));
  const even = columns.every((column) => column.kind === 'text');
  const name = ['plg-table', even && 'plg-even', compact && 'plg-compact'].filter(Boolean).join(' ');
  return h('div', { class: 'plg-scroll' }, h('table', { class: name }, heading, body));
}

/** The widest tile in characters: its words, a blank after each, and room for a mark. */
const tileChars = (rows) => rows.reduce((widest, cells) => Math.max(widest, cells.reduce((sum, cell) => sum + (typeof cell === 'string' ? cell.length + 1 : 0), 0)), 0) + 4;

/** A check list or an aligned list without lines: tiles that fill the width, as many on a line as fit the longest, each with its measures at its end. */
function tiles({ columns, rows, levels }) {
  const marks = columns.findIndex((column) => column.kind === 'state');
  const order = [...columns.keys()].filter((i) => i !== marks).sort((a, b) => (columns[a].kind === 'measure') - (columns[b].kind === 'measure'));
  const items = rows.map((cells, r) => h('li', { 'data-state': cells[marks]?.state, 'data-level': levelOf(levels?.[r]) },
    marks >= 0 && (cells[marks] ? mark(cells[marks]) : h('span', { class: 'plg-mark' })),
    order.filter((i) => cells[i]).map((i) => h('span', { class: quiet(columns[i]), dir: 'auto', text: textOf(cells[i]) }))));
  const nested = Boolean(levels?.some(Boolean));
  const list = h('ul', { class: nested ? 'plg-tiles plg-lines' : 'plg-tiles' }, items);
  if (!nested) list.style.setProperty('--plg-tile', `${tileChars(rows)}ch`);
  return list;
}

/** One model for every table; without lines and with at most one column of words it is drawn as tiles. */
function tableNodes(block, { names }) {
  const words = block.columns.filter((column) => column.kind === 'text').length;
  const draw = block.loose && !block.head && words <= 1 ? tiles : grid;
  return [block.summary && summaryNode(block.summary, names), block.rows.length > 0 && draw(block)].filter(Boolean);
}

function barNode({ value, before, after }) {
  return h('div', { class: 'plg-bar' }, before && h('span', { dir: 'auto', text: before }),
    track(value, { 'aria-label': before || after || `${Math.round(value * 100)}%` }), after && h('span', { class: 'plg-m', text: after }));
}

/**
 * The plugin's buttons: a click presses the one of that name in the session, the `nth` of them where several have it. A well-known label is an icon,
 * named by the word. A plug stands before them and says whose they are, so that none passes for a request of ours.
 */
function buttonsNode({ labels }, { press, nth, drawnBy, ensureIcon }) {
  const plug = h('span', { class: 'plg-plug', role: 'img', 'aria-label': drawnBy, title: drawnBy }, glyph('cv-plug'));
  return h('div', { class: 'plg-btns' }, plug, labels.map((label) => {
    const icon = buttonIcon(label);
    const attrs = icon ? { class: 'plg-btn plg-icon-btn', 'aria-label': label, title: label } : { class: 'plg-btn', dir: 'auto', text: label };
    const node = h('button', { type: 'button', 'data-n': String(nth(label)), ...attrs }, icon && iconNode(icon, ensureIcon));
    node.addEventListener('click', () => press(label, Number(node.dataset.n)));
    return node;
  }));
}

/** Keys and values on one flowing line; a well-known key is an icon, named by the word. */
function pairsNode({ items }, { ensureIcon }) {
  return h('dl', { class: 'plg-pairs' }, items.map(({ key, value }) => {
    const word = key.replace(/:$/, '');
    const icon = keyIcon(word);
    const term = icon ? h('dt', null, h('span', { role: 'img', 'aria-label': word, title: word }, iconNode(icon, ensureIcon))) : h('dt', { text: word });
    return h('div', null, term, ' ', h('dd', { dir: 'auto', text: value }));
  }));
}

/** A line of words, after its label when it has one. */
function textNode({ label, text }) {
  if (!label) return h('p', { dir: 'auto', text });
  return h('p', { dir: 'auto' }, h('span', { class: 'plg-tag', text: label }), ' ', text);
}

function drawnNode({ text }) {
  const node = h('pre', { class: 'plg-drawn' });
  paint(node, text);
  return node;
}

const NODES = {
  table: tableNodes,
  bar: barNode,
  buttons: buttonsNode,
  list: ({ items }) => h('ul', { class: 'plg-list' }, items.map((item) => h('li', { dir: 'auto', 'data-level': levelOf(item.level), text: item.text }))),
  pairs: pairsNode,
  heading: ({ text }) => h('h3', { dir: 'auto', text }),
  text: textNode,
  more: ({ text }) => h('p', { text }),
  drawn: drawnNode,
};

/**
 * The elements of the blocks. A heading, pairs and buttons share one line, also with a bar drawn between them: the bar then follows the line. A
 * kind this page does not know is shown as its words. `page` is `{ press(label, n), drawnBy, names: { state: word }, ensureIcon }`.
 */
function blockNodes(blocks, page) {
  const out = [];
  const seen = new Map();
  const nth = (label) => {
    const n = seen.get(label) ?? 0;
    seen.set(label, n + 1);
    return n;
  };
  let line;
  for (const block of blocks) {
    const nodes = [(NODES[block.kind] || NODES.text)(block, { ...page, nth })].flat();
    if (!ONE_LINE.has(block.kind)) {
      if (block.kind !== 'bar') line = undefined;
      out.push(...nodes);
    } else if (line) line.push(...nodes);
    else {
      line = [...nodes];
      out.push({ line });
    }
  }
  return out.map((entry) => {
    if (!entry.line) return entry;
    return entry.line.length > 1 ? h('div', { class: 'plg-line' }, entry.line) : entry.line[0];
  });
}

module.exports = { blockNodes };
