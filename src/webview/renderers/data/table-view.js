'use strict';
// A CSV or TSV as a table: the header stays at the top, only the rows on screen are drawn, and columns beyond the first hundred are
// added by a button. Every cell is a text node. Column widths are worked out once from all rows (monospace characters), so nothing is
// cut and the columns do not move while scrolling.
const { h } = require('../../dom');
const { mountVirtualRows } = require('./virtual');

/** Columns drawn at first, and added by each "more columns". */
const COLUMN_STEP = 100;
const MIN_COLUMN_CHARS = 3;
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

/** `{ node }`: the table of `model` ({ header, rows, columns }). `env`: `t`, `resized`; `full` is the taller copy of the full view. */
function tableView(model, { t, resized }, { full = false } = {}) {
  let columns = Math.min(COLUMN_STEP, model.columns);
  const colgroup = h('colgroup');
  const head = h('tr');
  const body = h('tbody');
  const table = h('table', { class: 'data-table', 'aria-rowcount': String(model.rows.length + 1) }, colgroup, h('thead', {}, head), body);
  const scroller = h('div', { class: `data-scroll${full ? ' full' : ''}`, tabindex: '0', role: 'region', 'aria-label': t('render.data.table', { rows: model.rows.length, columns: model.columns }) }, table);
  const more = h('button', { type: 'button', class: 'link-button data-more' });
  const node = h('div', { class: 'data-view' }, scroller, more);

  const spacer = (height) => {
    const cell = h('td', { colspan: String(columns) });
    cell.style.height = `${height}px`;
    return h('tr', { 'aria-hidden': 'true', class: 'data-space' }, cell);
  };
  const cells = (tag, values) => Array.from({ length: columns }, (_, c) => h(tag, { text: oneLine(values[c]) }));
  const rowAt = (i) => h('tr', { 'data-row': String(i), 'aria-rowindex': String(i + 2), class: i % 2 ? 'odd' : undefined }, cells('td', model.rows[i]));

  const drawColumns = () => {
    colgroup.replaceChildren(...widths(model, columns).map((chars) => {
      const col = h('col');
      col.style.width = `${chars}ch`;
      return col;
    }));
    head.replaceChildren(...cells('th', model.header));
    more.hidden = columns >= model.columns;
    more.textContent = t('render.data.moreColumns', { n: Math.min(COLUMN_STEP, model.columns - columns) });
  };

  drawColumns();
  const list = mountVirtualRows({
    scroller,
    resized,
    count: () => model.rows.length,
    draw: ({ first, last, top, bottom }) => {
      const drawn = [];
      for (let i = first; i < last; i += 1) drawn.push(rowAt(i));
      body.replaceChildren(spacer(top), ...drawn, spacer(bottom));
    },
  });
  more.addEventListener('click', () => {
    columns = Math.min(model.columns, columns + COLUMN_STEP);
    drawColumns();
    list.refresh();
    resized();
  });
  return { node };
}

module.exports = { tableView, widths, oneLine, COLUMN_STEP };
