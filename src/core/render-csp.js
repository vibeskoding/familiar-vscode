'use strict';
// What rendering adds to the chat page's Content-Security-Policy (panel-html.js `policy`: nothing by default, scripts and styles by
// nonce). This is the one place a format widens it. Images are data URLs only: no remote address, no blob:, no webview resource.

/** `{ directive: sources }`, the widening `policy` checks. */
const renderCsp = () => ({ 'img-src': ['data:'] });

module.exports = { renderCsp };
