'use strict';
// The entry of dist/webview/drawio.js (bundled by build.js): the drawing code, kept out of the page script until a diagram is shown.
globalThis.__familiarDrawio = { pagesOf: require('./source').pagesOf, drawPage: require('./svg').drawPage };
