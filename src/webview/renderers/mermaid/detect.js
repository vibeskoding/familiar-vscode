'use strict';
const { detector } = require('../detect-input');

module.exports = detector([
  { kind: 'mermaid', langs: ['mermaid'], mimes: ['text/vnd.mermaid'], exts: ['mmd', 'mermaid'] },
]);
