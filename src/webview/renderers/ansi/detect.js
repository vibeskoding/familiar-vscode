'use strict';
const { detector } = require('../detect-input');

module.exports = detector([
  // An SGR colour or style sequence (ESC [ numbers m) anywhere in the head; other escapes alone do not make text ANSI.
  { kind: 'ansi', langs: ['ansi'], exts: ['ans', 'ansi'], magic: (head) => /\x1b\[[0-9;]*m/.test(head) },
]);
