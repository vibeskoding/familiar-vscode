'use strict';
const { detector } = require('../detect-input');

module.exports = detector([
  // `latex` and `tex` fences are LaTeX source code more often than one formula: they stay code.
  { kind: 'math', langs: ['math'] },
]);
