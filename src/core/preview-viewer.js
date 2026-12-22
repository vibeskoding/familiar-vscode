'use strict';
// What the preview panel accepts (no `vscode` import): which files may be drawn at all, what a restored tab may hold, and the titles.
// The formats themselves are the page's (webview/renderers): the host adds only these refusals.
const path = require('path');
const { hasUnsafe, isNetworkPath } = require('./path-scan');
const { cleanTitle } = require('./panel-protocol');
const { diagramTitle } = require('./diagram-viewer');

/** Source only, whatever the content looks like: markup, programs, scripts and plain text never render (2.0.0 scope, docs/rendering.md). */
const SOURCE_ONLY = new Set([
  'html', 'htm', 'xhtml', 'xht', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'go', 'py', 'pyw', 'rb', 'pl', 'php', 'lua',
  'sh', 'bash', 'zsh', 'fish', 'ksh', 'ps1', 'psm1', 'bat', 'cmd', 'txt', 'log',
]);

/** True when a file of this name is never drawn. O(length). */
const isSourceOnly = (name) => SOURCE_ONLY.has(path.extname(String(name)).slice(1).toLowerCase());

/** True for an absolute local path with no control or bidirectional character: what a file preview may name. */
const isLocalPath = (file) => typeof file === 'string' && path.isAbsolute(file) && !hasUnsafe(file) && !isNetworkPath(file);

/**
 * `{ file }` or `{ lang, source, title }` of the state a restored tab gives back, or undefined. The page wrote it, so it is checked like
 * any other input of the page.
 */
function restoredState(state) {
  if (!state || typeof state !== 'object') return undefined;
  if (state.file !== undefined) return isLocalPath(state.file) ? { file: state.file } : undefined;
  const { lang, source, title } = state;
  return [lang, source, title].every((v) => typeof v === 'string') ? { lang, source, title: cleanTitle(title, '') } : undefined;
}

/** The tab title of a block: a diagram's own title or type, else the fence's language. `t` is the copy lookup. */
const blockTitle = (lang, source, t) => (lang === 'mermaid' ? diagramTitle(source, t) : cleanTitle(t('prv.title', { name: lang }), lang));

module.exports = { SOURCE_ONLY, isSourceOnly, isLocalPath, restoredState, blockTitle };
