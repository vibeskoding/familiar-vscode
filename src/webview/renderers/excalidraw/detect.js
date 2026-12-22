'use strict';
const { detector } = require('../detect-input');

module.exports = detector([
  // An Excalidraw scene, also inside a ```json fence or served as application/json.
  { kind: 'excalidraw', langs: ['excalidraw'], mimes: ['application/vnd.excalidraw+json'], exts: ['excalidraw'], inside: { langs: ['json'], mimes: ['application/json'] }, magic: (head) => /^\s*\{[^]*?"type"\s*:\s*"excalidraw(?:\/clipboard)?"/.test(head) },
]);
