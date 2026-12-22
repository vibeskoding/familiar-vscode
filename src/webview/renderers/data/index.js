'use strict';
// CSV and TSV fences as tables, JSON fences as a tree (WP6, docs/rendering.md), each with the shared Source | Preview box. A JSON block
// that is not a complete object or array stays a plain code box.
const { shellFigure } = require('../shell');
const { parseTable } = require('./parse');
const { isTreeJson, createTree } = require('./json-tree');
const { tableView } = require('./table-view');
const { treeView } = require('./tree-view');

/** The view of `model` (`{ kind, data }`), built anew for the box and for the full view. */
const viewOf = ({ kind, data }, env, options) => (kind === 'json' ? treeView(data, env, options) : tableView(data, env, options));

const read = (source, kind) => ({ kind, data: kind === 'json' ? createTree(source) : parseTable(source, kind) });

async function render(source, { kind, env }) {
  return { ...viewOf(read(source, kind), env), kind };
}

/** The box of a data fence, or undefined (the code box): JSON that is open, broken or a bare value has no tree. */
function fence(ctx) {
  if (ctx.kind === 'json' && !(ctx.closed && isTreeJson(ctx.text))) return undefined;
  return shellFigure({ ...ctx, format: 'data' });
}

module.exports = {
  name: 'data',
  detect: require('./detect'),
  trust: 'inline',
  fence,
  preview: {
    render,
    strings: { aria: 'render.data.aria' },
    // Read again, so opening and closing lines in the full view leaves the box as it was.
    open: ({ kind }, source, env) => env.fullView.open(viewOf(read(source, kind), env, { full: true }).node, env.t('render.data.aria')),
  },
  page: ({ colour }) => ({
    enhance(node) {
      for (const code of node.querySelectorAll('figure.rnd[data-format="data"][data-kind="json"] .rnd-source code')) colour(code, 'json');
    },
  }),
};
