'use strict';
// WP5: ANSI colours, in the output of a command and in an `ansi` fence.
const { paint } = require('./view');
const { hasSgr } = require('./sgr');
const { h } = require('../../dom');

/** A longer text of sequences holds the page while its spans are laid out (1.4 MB on one line: 1.1 s): its preview waits for the reader. */
const PREVIEW_CHARS = 400000;

module.exports = {
  name: 'ansi',
  detect: require('./detect'),
  trust: 'inline',
  preview: {
    onDemand: (source) => source.length > PREVIEW_CHARS,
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
