'use strict';
// Diffs: a ```diff fence is a coloured code box (the highlighter's diff grammar); the diff snippet of a tool row (render.js) keeps the
// syntax colours of its file, the language taken from the file's extension.
module.exports = {
  name: 'diff',
  // Colour only, over the whole source: allowed in text the person approves (registry.js).
  verbatim: true,
  detect: require('./detect'),
  trust: 'inline',
  page: ({ colour }) => ({
    enhance(node) {
      for (const box of node.querySelectorAll('.block.diff[data-file]')) {
        const ext = (box.dataset.file.match(/\.([A-Za-z0-9]+)$/) || [])[1];
        if (ext) for (const code of box.querySelectorAll('.diff-row code')) colour(code, ext);
      }
    },
  }),
};
