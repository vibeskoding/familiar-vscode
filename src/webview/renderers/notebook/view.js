'use strict';
// The cells of a notebook as page elements. Markdown cells go through the reply renderer (raw HTML stays text, no remote image), code is
// coloured text, outputs are text, formulas or an image from a data: URL. Built in slices: a large notebook never blocks a frame.
const { h, markup } = require('../../dom');
const { inSlices } = require('../queue');
const { paint } = require('../ansi/view');
const { typesetAll, load } = require('../math/draw');
const { toMath } = require('../math/typeset');
const { bodyOf } = require('../math/syntax');

/** Markdown of a cell, with its formulas and code drawn. A fence that would draw something else stays as its source. */
function prose(text, env, renderMarkdown) {
  const node = markup(h('div', { class: 'md' }), renderMarkdown(text));
  for (const figure of node.querySelectorAll('figure.rnd, figure.diagram')) figure.replaceWith(h('pre', { class: 'nb-source code-text', text: figure.textContent }));
  for (const code of node.querySelectorAll('figure.code code')) env.colour(code, code.closest('figure').dataset.lang);
  typesetAll(node, env);
  return node;
}

function formula(text, env) {
  const node = h('div', { class: 'math math-block' });
  try {
    node.append(toMath(bodyOf(text).tex, true));
  } catch {
    node.append(h('code', { class: 'math-tex', text }));
  }
  return node;
}

function output(item, env, renderMarkdown, n) {
  if (item.type === 'image') return h('img', { class: 'nb-image', src: item.url, alt: env.t('render.notebook.image', { n }), draggable: 'false' });
  if (item.type === 'markdown') return prose(item.text, env, renderMarkdown);
  if (item.type === 'latex') return formula(item.text, env);
  const pre = h('pre', { class: `nb-output code-text${item.stderr ? ' nb-stderr' : ''}`, tabindex: '0' });
  paint(pre, item.text, env.resized);
  return pre;
}

function cellNode(cell, n, language, env, renderMarkdown) {
  const node = h('div', { class: `nb-cell nb-${cell.type}`, role: 'group', 'aria-label': env.t(`render.notebook.${cell.type}`, { n }) });
  if (cell.type === 'markdown') {
    node.append(prose(cell.source, env, renderMarkdown));
    return node;
  }
  const code = h('code', { text: cell.source });
  if (cell.type === 'code') {
    env.colour(code, language);
    node.append(h('div', { class: 'nb-count', 'aria-hidden': 'true', text: `[${cell.count === undefined ? ' ' : cell.count}]` }));
  }
  node.append(h('pre', { class: 'nb-source code-text', tabindex: '0' }, code));
  if (cell.outputs) node.append(...cell.outputs.map((item) => output(item, env, renderMarkdown, n)));
  return node;
}

/** The element of a parsed notebook (model.js). O(size). */
async function notebookNode({ cells, language }, env, renderMarkdown) {
  const root = h('div', { class: 'nbk' });
  if (cells.some((cell) => cell.outputs && cell.outputs.some((item) => item.type === 'latex'))) await load(env);
  await inSlices(cells.length, (i) => root.append(cellNode(cells[i], i + 1, language, env, renderMarkdown)));
  if (!cells.length) root.append(h('p', { class: 'muted', text: env.t('render.notebook.empty') }));
  return root;
}

module.exports = { notebookNode };
