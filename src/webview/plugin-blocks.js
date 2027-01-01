'use strict';
// How each block of the plugin tray looks (core/plugin-panel.js makes the blocks). Every string reaches the page as text. What depends on the
// content is set through CSSOM: the page's policy refuses style attributes. Every function is linear in what it draws.
const { h } = require('./dom');
const { paint } = require('./renderers/ansi/view');

/** Above this many counted steps the summary draws one bar, not a segment for each. */
const MAX_SEGMENTS = 20;
const MAX_LEVEL = 4;

const textOf = (cell) => (typeof cell === 'string' ? cell : cell.glyph);
const levelOf = (level) => (level ? String(Math.min(level, MAX_LEVEL)) : undefined);
/** A state as a mark; the glyph it was drawn with stays as its name. */
const mark = ({ state, glyph }) => h('span', { class: 'plg-mark', role: 'img', 'aria-label': glyph, title: glyph, 'data-state': state });
const quiet = ({ kind }) => (kind === 'index' || kind === 'measure' ? `plg-m plg-${kind}` : undefined);
const track = (value, attrs) => h('progress', { class: 'plg-track', max: '1', value: String(value), ...attrs });

/** The line above a table that sums it up: the share, a segment for each step, the counts, and its other words; the row's own state is said, not drawn. */
function summaryNode({ percent, counts, mark: own, rest }) {
  const steps = counts.reduce((sum, { count }) => sum + count, 0);
  let progress;
  if (steps > 0 && steps <= MAX_SEGMENTS) {
    progress = h('span', { class: 'plg-seg', 'aria-hidden': 'true' }, counts.flatMap(({ state, count }) => Array.from({ length: count }, () => h('i', { 'data-state': state }))));
  } else if (percent !== undefined) progress = track(percent / 100, { 'aria-hidden': 'true' });
  return h('div', { class: 'plg-sum' }, own && h('span', { class: 'sr-only', text: own.glyph }), percent !== undefined && h('b', { text: `${percent}%` }), progress,
    counts.length > 0 && h('span', { class: 'plg-counts' }, counts.map((count) => h('span', null, mark(count), String(count.count)))),
    rest.length > 0 && h('span', { class: 'plg-rest' }, rest.map((text) => h('span', { class: 'plg-m', dir: 'auto', text }))));
}

/** A table with its columns kept: the column of states comes first, as marks. */
function grid({ columns, head, rows, levels }) {
  const marks = columns.findIndex((column) => column.kind === 'state');
  const order = [...columns.keys()].sort((a, b) => (b === marks) - (a === marks));
  const className = (i) => (i === marks ? 'plg-mc' : quiet(columns[i]));
  const heading = head && h('thead', null, h('tr', null, order.map((i) => h('th', { scope: 'col', class: className(i), dir: 'auto' },
    i === marks ? h('span', { class: 'sr-only', text: head[i] }) : head[i]))));
  const body = h('tbody', null, rows.map((cells, r) => h('tr', { 'data-state': cells[marks]?.state, 'data-level': levelOf(levels?.[r]) },
    order.map((i) => h('td', { class: className(i), dir: 'auto' }, i === marks ? cells[i] && mark(cells[i]) : textOf(cells[i]))))));
  const even = columns.every((column) => column.kind === 'text');
  return h('div', { class: 'plg-scroll' }, h('table', { class: even ? 'plg-table plg-even' : 'plg-table' }, heading, body));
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
function tableNodes(block) {
  const words = block.columns.filter((column) => column.kind === 'text').length;
  const draw = block.loose && !block.head && words <= 1 ? tiles : grid;
  return [block.summary && summaryNode(block.summary), draw(block)].filter(Boolean);
}

function barNode({ value, before, after }) {
  return h('div', { class: 'plg-bar' }, before && h('span', { dir: 'auto', text: before }),
    track(value, { 'aria-label': before || after || `${Math.round(value * 100)}%` }), after && h('span', { class: 'plg-m', text: after }));
}

/** The plugin's buttons work in the terminal only: a click opens it. */
function buttonsNode({ labels }, { title, press }) {
  return h('div', { class: 'plg-btns' }, labels.map((label) => {
    const button = h('button', { type: 'button', class: 'plg-btn', title, dir: 'auto', text: label });
    button.addEventListener('click', press);
    return button;
  }));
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
  pairs: ({ items }) => h('dl', { class: 'plg-pairs' }, items.map((item) => h('div', null, h('dt', { text: item.key.replace(/:$/, '') }), ' ', h('dd', { dir: 'auto', text: item.value })))),
  heading: ({ text }) => h('h3', { dir: 'auto', text }),
  text: ({ text }) => h('p', { dir: 'auto', text }),
  more: ({ text }) => h('p', { text }),
  drawn: drawnNode,
};

/** The elements of the blocks; a kind this page does not know is shown as its words. `button` is `{ title, press }` of the drawn buttons. */
const blockNodes = (blocks, button) => blocks.flatMap((block) => (NODES[block.kind] || NODES.text)(block, button));

module.exports = { blockNodes };
