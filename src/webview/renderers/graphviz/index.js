'use strict';
// Graphviz (DOT) shows its source only (docs/rendering.md, WP10; security review, 2026-12-23): a DOT fence is the highlighted code box.
module.exports = {
  name: 'graphviz',
  detect: require('./detect'),
  trust: 'never',
};
