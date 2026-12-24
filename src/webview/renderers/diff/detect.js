'use strict';
const { detector } = require('../detect-input');

module.exports = detector([
  { kind: 'diff', langs: ['diff', 'patch'], mimes: ['text/x-diff', 'text/x-patch'], exts: ['diff', 'patch'], magic: (head) => head.startsWith('diff --git ') },
]);
