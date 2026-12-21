'use strict';
// The page of the Familiar chat panel (no `vscode` import): a strict Content-Security-Policy, nonce on every script and style, no
// inline event handler and no style attribute. The host passes the webview's own `cspSource` and the two resource addresses; the
// design tokens go into one nonce'd style element, the rest of the look is `media/panel/panel.css`, the behaviour `panel.js`.
const { PROTOCOL_VERSION } = require('./panel-protocol');
const { toCss } = require('./panel-tokens');
const { svg } = require('./panel-icons');
const { webviewCopy } = require('./panel-copy');

const NONCE_PATTERN = /^[A-Za-z0-9]{16,64}$/;
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** `value` safe in element text and in a double-quoted attribute. O(length). */
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

/** The policy: nothing by default; scripts only with the nonce; styles from the extension's own folder and the nonce'd tokens. */
function policy(cspSource, nonce) {
  return [
    "default-src 'none'",
    `style-src ${cspSource} 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}'`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/** A header icon button: the name is on the button, the glyph is decorative. */
function iconButton({ id, icon, label, extra = '' }) {
  return `<button type="button" class="icon-button" id="${id}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}"${extra}>${svg(icon)}</button>`;
}

/**
 * The HTML of one panel. `title` is the session label shown until the `init` message arrives. Throws when the nonce is not a
 * random-looking token or the addresses hold anything that could leave an attribute (`cspSource` goes into a meta attribute).
 * O(length).
 */
function buildHtml({ cspSource, nonce, scriptUri, styleUri, title, copy = webviewCopy(), lang = 'en' }) {
  if (!NONCE_PATTERN.test(nonce)) throw new Error('the nonce must be 16 to 64 letters and digits');
  for (const value of [cspSource, scriptUri, styleUri]) if (typeof value !== 'string' || /["'<>\s;]/.test(value)) throw new Error('an address of the page holds a character that is not allowed');
  const t = (key) => copy[key];
  const bookmark = iconButton({
    id: 'bookmark', icon: 'bookmark', label: t('hdr.bookmark'),
    extra: ` aria-pressed="false" aria-controls="pane" data-label="${escapeHtml(t('hdr.bookmark'))}" data-label-on="${escapeHtml(t('hdr.bookmark.on'))}"`,
  });
  const addDir = iconButton({
    id: 'add-dir', icon: 'root-folder', label: t('hdr.addDir'),
    extra: ` aria-disabled="true" data-label="${escapeHtml(t('hdr.addDir'))}" data-label-off="${escapeHtml(t('hdr.addDir.off'))}"`,
  });
  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy(cspSource, nonce)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style nonce="${nonce}">
${toCss()}</style>
<link rel="stylesheet" href="${styleUri}">
</head>
<body data-protocol="${PROTOCOL_VERSION}">
<div class="panel" id="panel" data-pane="closed">
  <header class="header">
    <div class="header-inner">
      <h1 class="title" id="title" title="${escapeHtml(title)}">${escapeHtml(title)}</h1>
      <button type="button" class="pill" id="pill" hidden><span class="figure added" id="pill-added"></span><span class="figure removed" id="pill-removed" hidden></span></button>
      <div class="actions">
        ${bookmark}
        ${iconButton({ id: 'history', icon: 'history', label: t('hdr.history') })}
        ${addDir}
        ${iconButton({ id: 'new-chat', icon: 'add', label: t('hdr.new') })}
      </div>
    </div>
  </header>
  <div class="body">
    <main class="column" id="column"></main>
    <aside class="pane" id="pane" aria-labelledby="pane-title" hidden>
      <div class="pane-header">
        ${svg('bookmark')}
        <h2 class="pane-title" id="pane-title">${escapeHtml(t('bm.title'))}</h2>
        ${iconButton({ id: 'pane-close', icon: 'close', label: t('bm.close') })}
      </div>
      <div class="pane-body">
        <p class="pane-text">${escapeHtml(t('bm.empty'))}</p>
        <p class="pane-text">${escapeHtml(t('bm.empty.hint'))}</p>
      </div>
    </aside>
  </div>
</div>
<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>
`;
}

module.exports = { buildHtml, escapeHtml, policy };
