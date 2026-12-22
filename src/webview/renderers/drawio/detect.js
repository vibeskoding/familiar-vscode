'use strict';
const { detector } = require('../detect-input');

module.exports = detector([
  // draw.io XML, also inside a ```xml fence.
  { kind: 'drawio', langs: ['drawio'], mimes: ['application/vnd.jgraph.mxfile'], exts: ['drawio'], inside: { langs: ['xml'] }, magic: (head) => /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[^]*?-->\s*)?<(?:mxfile|mxGraphModel)[\s/>]/.test(head) },
]);
