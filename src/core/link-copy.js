'use strict';
// What Copy link puts on the clipboard (no `vscode` import): a web address as its real target, never its label; a path as the absolute path
// with `:line` (and `:col`) when the link names one, and, as the second choice, the path relative to the session folder when it is inside it.
// The page and the webview context menu (`data-vscode-context`, read by the host's commands) use the same texts. O(length of the path).
const { absoluteOf, displayPath, isAbsolute } = require('./path-scan');

/** The largest line or column a link carries (file-links.js sends no larger one either). */
const LINE_MAX = 2147483647;

/** `value` (a `data-*` string) as a line or column number, or undefined when it is not a whole number in 1..LINE_MAX. */
function position(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return undefined;
  const n = Number(value);
  return n >= 1 && n <= LINE_MAX ? n : undefined;
}

/** `:line`, `:line:col`, or '' when there is no valid line. */
function suffixOf(line, col) {
  const l = position(line);
  if (l === undefined) return '';
  const c = position(col);
  return c === undefined ? `:${l}` : `:${l}:${c}`;
}

/**
 * The texts of a link: `{ url }` for a web address, `{ path, line?, col? }` (the path as written) for a file, `where` the session folder and
 * home. Returns `{ kind: 'url', full }`, `{ kind: 'file', full, relative? }`, or undefined when the link names nothing.
 */
function copyTargets(link, where = {}) {
  if (!link) return undefined;
  if (typeof link.url === 'string') return link.url ? { kind: 'url', full: link.url } : undefined;
  if (typeof link.path !== 'string' || !link.path) return undefined;
  const suffix = suffixOf(link.line, link.col);
  const absolute = absoluteOf(link.path, where);
  const shown = displayPath(absolute, where);
  const inside = shown !== absolute && !isAbsolute(shown) && !shown.startsWith('~');
  return inside ? { kind: 'file', full: absolute + suffix, relative: shown + suffix } : { kind: 'file', full: absolute + suffix };
}

/** The text field `field` of a webview context menu's context, or undefined when it is not a non-empty string. */
function contextText(context, field) {
  if (!context || typeof context !== 'object') return undefined;
  const value = context[field];
  return typeof value === 'string' && value ? value : undefined;
}

module.exports = { copyTargets, contextText, LINE_MAX };
