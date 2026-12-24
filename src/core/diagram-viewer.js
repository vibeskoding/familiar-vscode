'use strict';
// The page of the extension's own viewer tabs (preview and image viewer; no `vscode` import) and the title of a diagram. A viewer page
// shows a drawing as an `<img>` of a `data:` URL, so no script, style or link of its content can run in it. Its policy is the chat page's
// own (`policy` of panel-html.js with the widening it is given, `img-src data:` by default): nothing by default, scripts only with the
// page's nonce, styles from the extension's folder and the nonce'd tokens. No `connect-src`, `frame-src` or `form-action`.
const { policy, escapeHtml, jsonForPage, sourceTokens, NONCE_PATTERN } = require('./panel-html');
const { toCss } = require('./panel-tokens');
const { cleanTitle } = require('./panel-protocol');
const { COPY } = require('./panel-copy');

/** The head of a source read for its title: the type word and a `title` come first. */
const HEAD_CHARS = 4096;
const TYPES = Object.freeze([
  [/^(?:flowchart(?:-elk)?|graph)\b/, 'flowchart'], [/^sequenceDiagram\b/, 'sequence'], [/^classDiagram(?:-v2)?\b/, 'class'], [/^stateDiagram(?:-v2)?\b/, 'state'],
  [/^erDiagram\b/, 'er'], [/^gantt\b/, 'gantt'], [/^pie\b/, 'pie'], [/^journey\b/, 'journey'], [/^gitGraph\b/, 'git'], [/^mindmap\b/, 'mindmap'], [/^timeline\b/, 'timeline'],
]);

/**
 * The title of the tab: the `title` of the diagram's front matter or its own `title` line when it has one, else the name of its type, else
 * "Diagram". Only the first HEAD_CHARS characters are read (the title and the type word come first). O(HEAD_CHARS).
 */
function diagramTitle(source, t = (key) => COPY[key]) {
  let lines = String(source || '').slice(0, HEAD_CHARS).split('\n').map((l) => l.trim());
  let named;
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    named = end > 0 ? lines.slice(1, end).map((l) => /^title:\s*(.+)$/.exec(l)).find(Boolean) : undefined;
    lines = lines.slice(end > 0 ? end + 1 : 1);
  }
  const body = lines.filter((l) => l && !l.startsWith('%%'));
  const type = body.length ? TYPES.find(([pattern]) => pattern.test(body[0])) : undefined;
  if (!named) named = body.map((l) => /^title\s+(.+)$/.exec(l)).find(Boolean);
  const label = named ? named[1].replace(/^["']|["']$/g, '') : '';
  return cleanTitle(label, type ? t(`dgv.type.${type[1]}`) : t('dgv.title'));
}

/** Throws unless the nonce, the webview source and the addresses are safe to write into the page. */
function assertSafe({ cspSource, nonce, addresses }) {
  if (!NONCE_PATTERN.test(nonce)) throw new Error('the nonce must be 16 to 64 letters and digits');
  if (!sourceTokens(cspSource)) throw new Error('the webview source of the page holds a character that is not allowed');
  for (const value of addresses) if (typeof value !== 'string' || /["'<>\s;]/.test(value)) throw new Error('an address of the page holds a character that is not allowed');
}

/**
 * The page of a viewer tab. Its elements are built by the page script from the strings in the JSON block, so every string reaches the page
 * as text. `csp` widens the policy (core/render-csp.js), `extraStyleUris` are more style sheets and `assetBase` is where the script loads
 * further scripts from. Throws on a nonce, webview source or address that could leave its attribute. O(tokens).
 */
function viewerHtml({ cspSource, nonce, scriptUri, styleUri, copy, title = COPY['dgv.title'], lang = 'en', csp = { 'img-src': ['data:'] }, extraStyleUris = [], assetBase }) {
  assertSafe({ cspSource, nonce, addresses: [scriptUri, styleUri, ...extraStyleUris, ...(assetBase === undefined ? [] : [assetBase])] });
  const json = jsonForPage(copy);
  const sheets = [...extraStyleUris, styleUri].map((uri) => `<link rel="stylesheet" href="${uri}">`).join('\n');
  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy(cspSource, nonce, csp)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style nonce="${nonce}">
${toCss()}</style>
${sheets}
</head>
<body class="dgv"${assetBase === undefined ? '' : ` data-assets="${assetBase}"`}>
<div id="dgv" class="dgv-root"></div>
<script type="application/json" id="dgv-copy" nonce="${nonce}">${json}</script>
<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>
`;
}

module.exports = { diagramTitle, viewerHtml };
