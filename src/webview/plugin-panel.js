'use strict';
// The plugin panel: what plugins of the CLI draw above its input box, shown above the message box (the host reads it from the session's screen,
// core/plugin-panel.js). The words are untrusted: every one reaches the page as text. Nothing here is a control of a plugin: its buttons and
// inputs work in the terminal only, which the button in the header opens. The user's fold holds for every chat, so the host keeps it. While a
// request waits for an answer in the card above, the panel is its one line, so the card has the room; the user can still open it.
const { h } = require('./dom');
const { paint: paintAnsi } = require('./renderers/ansi/view');

/** A card the user can answer (the others are read-only copies). */
const OPEN_CARD = '.crd-card:not(.crd-readonly, .crd-terminal-card)';

const levelAttribute = (level) => (level ? String(Math.min(level, 4)) : undefined);

/** A row of cells; `level` indents the first one, as a list item is indented. */
const cellRow = (tag, cells, level) => h('tr', null, cells.map((cell, i) => h(tag, { dir: 'auto', text: cell, 'data-level': i ? undefined : levelAttribute(level) })));

/** With `levels` the table is a list in columns: no lines, and only as wide as its words. */
function tableNode({ head, rows, levels }) {
  const table = h('table', null, head && h('thead', null, cellRow('th', head)), h('tbody', null, rows.map((cells, i) => cellRow('td', cells, levels && levels[i]))));
  return h('div', { class: levels ? 'plugin-columns' : 'md' }, h('div', { class: 'table' }, h('div', { class: 'table-scroll' }, table)));
}

function barNode({ value, before, after }) {
  return h('div', { class: 'plugin-bar' }, before && h('span', { dir: 'auto', text: before }),
    h('progress', { max: '1', value: String(value), 'aria-label': before || after || `${Math.round(value * 100)}%` }), after && h('span', { text: after }));
}

function drawnNode({ text }) {
  const node = h('pre', { class: 'plugin-drawn' });
  paintAnsi(node, text);
  return node;
}

const NODES = {
  table: tableNode,
  bar: barNode,
  list: ({ items }) => h('ul', { class: 'plugin-list' }, items.map((item) => h('li', { dir: 'auto', 'data-level': String(Math.min(item.level, 4)), text: item.text }))),
  pairs: ({ items }) => h('dl', { class: 'plugin-pairs' }, items.map((item) => h('div', null, h('dt', { text: item.key }), ' ', h('dd', { dir: 'auto', text: item.value })))),
  heading: ({ text }) => h('h3', { class: 'plugin-heading', dir: 'auto', text }),
  text: ({ text }) => h('p', { class: 'plugin-text', dir: 'auto', text }),
  more: ({ text }) => h('p', { class: 'plugin-more', text }),
  drawn: drawnNode,
};

/** The element of one block; a kind this page does not know is shown as its words. O(length). */
const blockNode = (block) => (NODES[block.kind] || NODES.text)(block);

/**
 * `root` is the (hidden while there is nothing to show) section of the page, `cards` the element the request cards stand in, `focusNext()` what
 * takes the focus when a panel that had it goes. `set(message)` draws what the host sends with `transcript.pluginPanel`.
 */
function mountPluginPanel({ root, cards, post, focusNext }) {
  const head = root.querySelector('.plugin-head');
  const name = root.querySelector('.plugin-name');
  const title = root.querySelector('.plugin-title');
  const open = root.querySelector('.plugin-open');
  const body = root.querySelector('.plugin-body');
  const label = title.textContent;
  let drawn = '[]';
  let summary = '';
  let choice = false;
  let waiting = false;
  let openedWhileWaiting = false;

  function paint() {
    const folded = waiting ? !openedWhileWaiting : choice;
    head.setAttribute('aria-expanded', String(!folded));
    body.hidden = folded;
    open.hidden = folded;
    name.hidden = !folded;
    root.toggleAttribute('data-folded', folded);
    const shown = folded ? summary : label;
    if (title.textContent !== shown) title.textContent = shown;
    head.title = folded ? summary : '';
  }

  head.addEventListener('click', () => {
    if (waiting) openedWhileWaiting = !openedWhileWaiting;
    else {
      choice = !choice;
      post('plugin.fold', { folded: choice });
    }
    paint();
  });
  new MutationObserver(() => {
    const now = Boolean(cards.querySelector(OPEN_CARD));
    if (now === waiting) return;
    waiting = now;
    openedWhileWaiting = false;
    paint();
  }).observe(cards, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  open.addEventListener('click', () => post('plugin.terminal'));

  return {
    set({ blocks, summary: said, folded }) {
      const next = JSON.stringify(blocks);
      if (next !== drawn) {
        drawn = next;
        body.replaceChildren(...blocks.map(blockNode));
      }
      summary = said;
      choice = folded === true;
      paint();
      const hadFocus = root.contains(document.activeElement);
      root.hidden = blocks.length === 0;
      if (root.hidden && hadFocus && focusNext()) focusNext().focus();
    },
  };
}

module.exports = { mountPluginPanel };
