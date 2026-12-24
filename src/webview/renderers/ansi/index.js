'use strict';
// WP5: ANSI colours, in the output of a command and in an `ansi` fence.
const { paint } = require('./view');
const { hasSgr } = require('./sgr');
const { h } = require('../../dom');

module.exports = {
  name: 'ansi',
  detect: require('./detect'),
  trust: 'inline',
  preview: {
    render: async (source) => {
      const node = h('pre', { class: 'ansi-block code-text' });
      paint(node, source);
      return { node };
    },
  },
  page: ({ resized }) => ({
    enhance(node) {
      for (const out of node.querySelectorAll('pre.out')) {
        const text = out.textContent;
        if (hasSgr(text)) paint(out, text, resized);
      }
    },
  }),
};
