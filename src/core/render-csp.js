'use strict';
// What rendering adds to the chat page's Content-Security-Policy (panel-html.js `policy`: nothing by default, scripts and styles by
// nonce). This is the one place a format widens it. Images are data URLs only: no remote address, no blob:, no webview resource.

/** `{ directive: sources }`, the widening `policy` checks. */
// `'wasm-unsafe-eval'` lets the Graphviz engine compile its bundled WebAssembly (renderers/graphviz); it allows no `eval` of script
// text and no script without the nonce.
const renderCsp = () => ({ 'img-src': ['data:'], 'script-src': ["'wasm-unsafe-eval'"] });

module.exports = { renderCsp };
