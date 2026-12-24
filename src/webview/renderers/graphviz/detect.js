'use strict';
const { detector } = require('../detect-input');

module.exports = detector([
  { kind: 'graphviz', langs: ['dot', 'graphviz'], mimes: ['text/vnd.graphviz'], exts: ['dot', 'gv'] },
]);
