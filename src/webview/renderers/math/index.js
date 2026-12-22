'use strict';
// WP1: math. `$…$`, `$$…$$`, `\(…\)`, `\[…\]` in Markdown (syntax.js) and the `math` fence (the shared Source | Preview box), drawn as
// MathML by Temml (typeset.js). No font file ships: the system's math font draws.
const { mathMarkdown, bodyOf } = require('./syntax');
const { toMath } = require('./typeset');
const { typesetAll, load } = require('./draw');

module.exports = {
  name: 'math',
  detect: require('./detect'),
  trust: 'inline',
  markdown: mathMarkdown,
  preview: {
    render: async (source, { env }) => {
      await load(env);
      const node = document.createElement('div');
      node.className = 'math math-block';
      node.append(toMath(bodyOf(source).tex, true));
      return { node };
    },
  },
  page: (env) => ({ enhance: (node) => typesetAll(node, env) }),
};
