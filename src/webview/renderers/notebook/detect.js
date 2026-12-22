'use strict';
const { detector } = require('../detect-input');

module.exports = detector([
  { kind: 'notebook', langs: ['ipynb'], mimes: ['application/x-ipynb+json'], exts: ['ipynb'] },
]);
