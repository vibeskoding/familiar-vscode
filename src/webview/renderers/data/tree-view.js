'use strict';
// A JSON value as a tree (role tree): containers open and close by click, or by keyboard with one tab stop (arrows, Home, End, Enter,
// Space). Only the lines on screen are drawn. Keys and values are the text of the source, as text nodes.
const { h } = require('../../dom');
const { mountVirtualRows } = require('./virtual');
const { MASK } = require('../../source-view');

let serial = 0;

/** The summary of a closed or open container: `{…} 3 keys`, `[…] 1 item`. */
function summary(node, t) {
  const n = node.children.length;
  const object = node.type === 'object';
  const word = t(`render.data.${object ? 'key' : 'item'}${n === 1 ? '' : 's'}`, { n });
  return `${object ? '{…}' : '[…]'} ${word}`;
}

const VALUE_CLASS = Object.freeze({ '"': 'hljs-string', t: 'hljs-literal', f: 'hljs-literal', n: 'hljs-literal' });

/** The number of a row is its line in the source, given once per line, like a folded editor. */
const lineNumber = (lines, i) => (i > 0 && lines[i - 1].line === lines[i].line ? '' : String(lines[i].line));

/** A value in the colour of its type; a credential (`mask`, the preview panel) is hidden until its Show button, Enter or Space. */
function valueOf(node, { t, mask }) {
  if (!mask || !node.secret || node.revealed) return h('span', { class: `data-value ${VALUE_CLASS[node.value[0]] || 'hljs-number'}`, text: node.value });
  const label = t('prv.reveal');
  return h('span', { class: 'data-value src-secret' }, MASK, h('button', { type: 'button', class: 'src-show', tabindex: '-1', 'data-label': label, 'aria-label': label }));
}

/**
 * `{ node }`: the tree of `model` (json-tree.js `createTree`). `env`: `t`, `resized`, `mask` (hide credentials); `full` is the taller copy of
 * the full view.
 */
function treeView(model, { t, resized, mask = false }, { full = false } = {}) {
  serial += 1;
  const prefix = `data-tree-${serial}`;
  const tree = h('div', { class: `data-scroll data-tree${full ? ' full' : ''}`, tabindex: '0', role: 'tree', 'aria-label': t('render.data.tree') });
  let active = 0;

  const lineAt = (i) => {
    const node = model.lines[i];
    const branch = Boolean(node.children);
    const line = h('div', {
      class: `data-line${i === active ? ' active' : ''}`, id: `${prefix}-${i}`, role: 'treeitem', 'data-row': String(i), 'aria-level': String(node.depth + 1),
      'aria-selected': String(i === active), 'aria-expanded': branch ? String(node.open) : undefined,
      'aria-posinset': node.parent ? String(node.position) : '1', 'aria-setsize': String(node.parent ? node.parent.children.length : 1),
    },
    h('span', { class: 'ui-hit' },
      h('span', { class: 'data-twist', 'aria-hidden': 'true', text: branch ? (node.open ? '▾' : '▸') : '' }),
      node.key === undefined ? undefined : h('span', { class: 'data-key hljs-attr', text: `${node.key}: ` }),
      branch ? h('span', { class: 'muted', text: summary(node, t) }) : valueOf(node, { t, mask })));
    line.dataset.n = lineNumber(model.lines, i);
    line.firstChild.style.marginInlineStart = `${node.depth * 2}ch`;
    return line;
  };

  const list = mountVirtualRows({
    scroller: tree,
    resized,
    count: () => model.lines.length,
    draw: ({ first, last, top, bottom }) => {
      const above = h('div', { role: 'presentation' });
      const below = h('div', { role: 'presentation' });
      above.style.height = `${top}px`;
      below.style.height = `${bottom}px`;
      const lines = [];
      for (let i = first; i < last; i += 1) lines.push(lineAt(i));
      tree.style.setProperty('--familiar-src-digits', String(model.lines[model.lines.length - 1].line).length);
      tree.replaceChildren(above, ...lines, below);
      if (active >= first && active < last) tree.setAttribute('aria-activedescendant', `${prefix}-${active}`);
      else tree.removeAttribute('aria-activedescendant');
    },
  });

  const select = (index) => {
    active = Math.max(0, Math.min(model.lines.length - 1, index));
    list.reveal(active);
  };
  const toggle = (index) => {
    if (!model.toggle(index)) return;
    select(index);
    resized();
  };
  const reveal = (index) => {
    const node = model.lines[index];
    if (!mask || !node.secret) return;
    node.revealed = true;
    active = index;
    list.refresh();
  };
  const activate = (index) => (model.lines[index].children ? toggle(index) : reveal(index));
  const parentLine = (index) => {
    let at = index;
    while (at > 0 && model.lines[at] !== model.lines[index].parent) at -= 1;
    return at;
  };
  const KEYS = {
    ArrowDown: () => select(active + 1),
    ArrowUp: () => select(active - 1),
    Home: () => select(0),
    End: () => select(model.lines.length - 1),
    ArrowRight: () => {
      const node = model.lines[active];
      if (node.children && !node.open) toggle(active);
      else if (node.children && node.children.length) select(active + 1);
    },
    ArrowLeft: () => {
      const node = model.lines[active];
      if (node.open) toggle(active);
      else if (node.parent) select(parentLine(active));
    },
    Enter: () => activate(active),
    ' ': () => activate(active),
  };
  tree.addEventListener('keydown', (event) => {
    if (!Object.prototype.hasOwnProperty.call(KEYS, event.key) || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    KEYS[event.key]();
  });
  tree.addEventListener('click', (event) => {
    const line = event.target.closest('[data-row]');
    if (!line) return;
    active = Number(line.dataset.row);
    // The text opens and closes a branch; the empty rest of the line only selects it. A click without a pointer (detail 0, a screen reader) lands on the line.
    const onText = event.detail === 0 || event.target.closest('.ui-hit');
    const selection = window.getSelection();
    if (event.target.closest('.src-show')) reveal(active);
    else if (selection && !selection.isCollapsed && selection.containsNode(line, true)) return;
    else if (onText && model.lines[active].children) toggle(active);
    else list.refresh();
  });
  return { node: h('div', { class: 'data-view' }, tree) };
}

module.exports = { treeView, summary };
