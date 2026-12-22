'use strict';
// An SVG fence as a picture: a `data:` address in an <img>, so no script of it runs and nothing it names is fetched. The text is never
// put into the page's own DOM. Pure apart from the decode check of `render`.

const NAMESPACE = 'http://www.w3.org/2000/svg';
const ROOT = /<svg(?=[\s/>])/i;

/** `source` with the SVG namespace on its root when it has none (a picture without it does not decode). O(length). */
function withNamespace(source) {
  const root = ROOT.exec(source);
  if (!root) return source;
  const end = source.indexOf('>', root.index);
  const tag = source.slice(root.index, end === -1 ? undefined : end);
  if (/\sxmlns\s*=/.test(tag)) return source;
  const at = root.index + root[0].length;
  return `${source.slice(0, at)} xmlns="${NAMESPACE}"${source.slice(at)}`;
}

const svgUrl = (source) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(withNamespace(source))}`;

module.exports = { withNamespace, svgUrl };
