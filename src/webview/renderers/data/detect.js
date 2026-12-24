'use strict';
const { detector } = require('../detect-input');

module.exports = detector([
  { kind: 'csv', langs: ['csv'], mimes: ['text/csv'], exts: ['csv'] },
  { kind: 'tsv', langs: ['tsv'], mimes: ['text/tab-separated-values'], exts: ['tsv'] },
  { kind: 'json', langs: ['json'], mimes: ['application/json'], exts: ['json'] },
]);
