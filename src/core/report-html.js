'use strict';
// The page of the Report Issue tab, used when no chat tab is open (no `vscode` import): the same policy as the chat panel.
// The dialog itself is built by the page script (src/webview/report-dialog.js), the same one the chat panel uses.
const { policy } = require('./panel-html');
const { toCss } = require('./panel-tokens');

const NONCE_PATTERN = /^[A-Za-z0-9]{16,64}$/;

function reportHtml({ cspSource, nonce, protocol, styleUri, reportStyleUri, scriptUri }) {
  if (!NONCE_PATTERN.test(nonce)) throw new Error('the nonce must be 16 to 64 letters and digits');
  for (const value of [styleUri, reportStyleUri, scriptUri]) if (typeof value !== 'string' || /["'<>\s;]/.test(value)) throw new Error('an address of the page holds a character that is not allowed');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy(cspSource, nonce, { 'img-src': ['data:'] })}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Report Issue</title>
<style nonce="${nonce}">
${toCss()}</style>
<link rel="stylesheet" href="${styleUri}">
<link rel="stylesheet" href="${reportStyleUri}">
</head>
<body data-protocol="${protocol}">
<div class="panel" id="panel"></div>
<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

module.exports = { reportHtml };
