'use strict';
// "Show all {n} rows" of a long Markdown table (markdown.js keeps the rows past the first in the button's `data-more`). O(rows) once, on the first opening.
const { markup } = require('./dom');

/** Open or close the rows of the table of `button`; `t(key, vars)` is the copy lookup. */
function showRows(button, open, t) {
  const body = button.closest('.table').querySelector('tbody');
  if (open && !body.querySelector('tr.extra') && button.dataset.more) {
    const holder = document.createElement('tbody');
    markup(holder, button.dataset.more);
    body.append(...holder.children);
  }
  button.setAttribute('aria-expanded', String(open));
  button.textContent = t(open ? 'tbl.showLess' : 'tbl.showAll', { n: button.dataset.rows });
  body.querySelectorAll('tr.extra').forEach((row) => { row.hidden = !open; });
}

module.exports = { showRows };
