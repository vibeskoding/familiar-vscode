'use strict';
// The separate diagram panel (no `vscode` import): the title of its tab, the check of what the chat page may hand it, and its page. The
// page shows the drawing as an `<img>` of a `data:` URL, so no script, style or link of a diagram can run in it. Its policy is the chat
// page's own (`policy` of panel-html.js with the one widening `img-src data:`): nothing by default, scripts only with the page's nonce,
// styles from the extension's folder and the nonce'd tokens, images only as `data:`. No `connect-src`, `font-src`, `frame-src` or `form-action`.
const { policy, escapeHtml, jsonForPage, sourceTokens, NONCE_PATTERN } = require('./panel-html');
const { toCss } = require('./panel-tokens');
const { cleanTitle } = require('./panel-protocol');
const { COPY, viewerCopy } = require('./panel-copy');

/** What every drawing's address starts with: the page's own encoding of the SVG text (`encodeURIComponent`, so `<` is `%3C`). */
const URL_PREFIX = 'data:image/svg+xml;charset=utf-8,';
/** The rest of an address: only what `encodeURIComponent` leaves or writes, no quote, space, angle bracket or backslash. */
const URL_BODY = /^[A-Za-z0-9\-_.!~*'()%]*$/;
/** The SVG text always opens with `<svg` (`%3Csvg`): anything else is not a drawing of the diagram library. */
const SVG_START = '%3Csvg';
/** The head of a source read for its title: the type word and a `title` come first. */
const HEAD_CHARS = 4096;
const TYPES = Object.freeze([
  [/^(?:flowchart(?:-elk)?|graph)\b/, 'flowchart'], [/^sequenceDiagram\b/, 'sequence'], [/^classDiagram(?:-v2)?\b/, 'class'], [/^stateDiagram(?:-v2)?\b/, 'state'],
  [/^erDiagram\b/, 'er'], [/^gantt\b/, 'gantt'], [/^pie\b/, 'pie'], [/^journey\b/, 'journey'], [/^gitGraph\b/, 'git'], [/^mindmap\b/, 'mindmap'], [/^timeline\b/, 'timeline'],
]);

/** True when `url` is a drawing the chat page made: the data prefix, the SVG start and only encoded characters. O(length). */
function isDiagramUrl(url) {
  if (typeof url !== 'string' || !url.startsWith(URL_PREFIX)) return false;
  const body = url.slice(URL_PREFIX.length);
  return body.startsWith(SVG_START) && URL_BODY.test(body);
}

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

/** Throws unless the nonce, the webview source and the two addresses are safe to write into the page. */
function assertSafe({ cspSource, nonce, scriptUri, styleUri }) {
  if (!NONCE_PATTERN.test(nonce)) throw new Error('the nonce must be 16 to 64 letters and digits');
  if (!sourceTokens(cspSource)) throw new Error('the webview source of the page holds a character that is not allowed');
  for (const value of [scriptUri, styleUri]) if (typeof value !== 'string' || /["'<>\s;]/.test(value)) throw new Error('an address of the page holds a character that is not allowed');
}

/**
 * The page of the diagram panel. Its elements are built by the page script (`dist/webview/diagram-viewer.js`) from the strings in the
 * JSON block, so every string reaches the page as text. Throws on a nonce, webview source or address that could leave its attribute. O(tokens).
 */
function viewerHtml({ cspSource, nonce, scriptUri, styleUri, title = COPY['dgv.title'], copy = viewerCopy(), lang = 'en' }) {
  assertSafe({ cspSource, nonce, scriptUri, styleUri });
  const json = jsonForPage(copy);
  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy(cspSource, nonce, { 'img-src': ['data:'] })}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style nonce="${nonce}">
${toCss()}</style>
<link rel="stylesheet" href="${styleUri}">
</head>
<body class="dgv">
<div id="dgv" class="dgv-root"></div>
<script type="application/json" id="dgv-copy" nonce="${nonce}">${json}</script>
<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>
`;
}

module.exports = { URL_PREFIX, isDiagramUrl, diagramTitle, viewerHtml };
