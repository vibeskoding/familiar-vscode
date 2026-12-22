'use strict';
// A CSV or TSV as a table: the header stays at the top and columns beyond the first hundred are added by a button. Every cell is a
// text node. A table of up to WRAP_ROWS rows is drawn whole and wraps to the box like a Markdown table (table-fit.js). A larger one
// draws only the rows on screen, which need one height: its cells stay on one line, with column widths worked out once from all rows
// (monospace characters), and the box scrolls.
const { h } = require('../../dom');
const { mountVirtualRows } = require('./virtual');
const { columnAlignment } = require('../../table-columns');

/** Columns drawn at first, and added by each "more columns". */
const COLUMN_STEP = 100;
const MIN_COLUMN_CHARS = 3;
/** Rows up to which every row is in the page and cells wrap. */
const WRAP_ROWS = 200;
/** A cell longer than this many characters may break anywhere, as a long path in a Markdown table does. */
const LONG_CELL = 24;
/** East Asian wide and emoji characters take two monospace cells. */
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/gu;

/** A cell on one line: a line break inside it is shown as an arrow. */
const oneLine = (text) => (text === undefined ? '' : text.replace(/\r\n|\n|\r/g, '↵'));
const cellWidth = (text) => text.length + (text.match(WIDE) || []).length;

/** The character width of each of the first `columns` columns. O(cells). */
function widths({ header, rows }, columns) {
  const out = new Array(columns).fill(MIN_COLUMN_CHARS);
  for (const row of [header, ...rows]) {
    for (let c = 0; c < Math.min(columns, row.length); c += 1) out[c] = Math.max(out[c], cellWidth(oneLine(row[c])));
  }
  return out;
}

/** The class of each of the first `columns` columns' cells. O(cells). */
function alignments({ header, rows }, columns) {
  return Array.from({ length: columns }, (_, c) => {
    const align = columnAlignment(header[c] || '', rows.map((row) => row[c] || ''));
    return align ? `align-${align}` : '';
  });
}

/** `{ node }`: the table of `model` ({ header, rows, columns }). `env`: `t`, `resized`; `full` is the taller copy of the full view. */
function tableView(model, { t, resized }, { full = false } = {}) {
  let columns = Math.min(COLUMN_STEP, model.columns);
  const colgroup = h('colgroup');
  const head = h('tr');
  const body = h('tbody');
  const wraps = model.rows.length <= WRAP_ROWS;
  let aligned = [];
  const table = h('table', { class: 'data-table', 'aria-rowcount': String(model.rows.length + 1) }, colgroup, h('thead', {}, head), body);
  const scroller = h('div', { class: `data-scroll${full ? ' full' : ''}${wraps ? ' wraps' : ''}`, tabindex: '0', role: 'region', 'aria-label': t('render.data.table', { rows: model.rows.length, columns: model.columns }) }, table);
  const more = h('button', { type: 'button', class: 'link-button data-more' });
  const node = h('div', { class: 'data-view' }, scroller, more);

  const spacer = (height) => {
    const cell = h('td', { colspan: String(columns) });
    cell.style.height = `${height}px`;
    return h('tr', { 'aria-hidden': 'true', class: 'data-space' }, cell);
  };
  const cellClass = (tag, c, text) => [tag === 'th' ? 'align-center' : aligned[c], text.length > LONG_CELL ? 'long' : ''].filter(Boolean).join(' ') || undefined;
  const cells = (tag, values) => Array.from({ length: columns }, (_, c) => {
    const text = wraps ? values[c] || '' : oneLine(values[c]);
    return h(tag, { text, class: cellClass(tag, c, text) });
  });
  const rowAt = (i) => h('tr', { 'data-row': String(i), 'aria-rowindex': String(i + 2), class: i % 2 ? 'odd' : undefined }, cells('td', model.rows[i]));

  const drawColumns = () => {
    aligned = alignments(model, columns);
    colgroup.replaceChildren(...(wraps ? [] : widths(model, columns)).map((chars) => {
      const col = h('col');
      col.style.width = `${chars}ch`;
      return col;
    }));
    head.replaceChildren(...cells('th', model.header));
    more.hidden = columns >= model.columns;
    more.textContent = t('render.data.moreColumns', { n: Math.min(COLUMN_STEP, model.columns - columns) });
  };

  const drawAll = () => body.replaceChildren(...model.rows.map((_, i) => rowAt(i)));
  drawColumns();
  const list = wraps ? { refresh: drawAll } : mountVirtualRows({
    scroller,
    resized,
    count: () => model.rows.length,
    draw: ({ first, last, top, bottom }) => {
      const drawn = [];
      for (let i = first; i < last; i += 1) drawn.push(rowAt(i));
      body.replaceChildren(spacer(top), ...drawn, spacer(bottom));
    },
  });
  if (wraps) drawAll();
  more.addEventListener('click', () => {
    columns = Math.min(model.columns, columns + COLUMN_STEP);
    drawColumns();
    list.refresh();
    resized();
  });
  return { node };
}

module.exports = { tableView, widths, oneLine, COLUMN_STEP, WRAP_ROWS };
