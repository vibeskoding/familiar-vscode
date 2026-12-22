'use strict';
// Drawing one Mermaid source to an SVG data URL.
const { libraryOptions, tokenReader } = require('../../diagram-theme');

/** Configuration keys that a diagram's own `%%{init}%%` directive or front matter must not change: the page's choices stay. */
const SECURE_KEYS = Object.freeze(['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering', 'htmlLabels', 'flowchart', 'sequence', 'themeCSS', 'themeVariables', 'fontFamily', 'theme', 'look', 'dompurifyConfig']);
/** Drawings kept for a re-render of the same source in the same theme (a transcript row scrolled out and back): a memory bound, each can be megabytes. */
const CACHE_ENTRIES = 24;

/** The page's colour theme kind as the library's `darkMode` flag (the `vscode-*` class of the body). */
function isDark(body) {
  const list = body.classList;
  return list.contains('vscode-dark') || list.contains('vscode-high-contrast');
}

/** `draw(source, width)`: resolves the data URL, rejects with the parser's error. `load()` brings the library in (once, again after a failure). */
function createDrawer({ load, body = document.body }) {
  const cache = new Map();
  let counter = 0;
  return async (source, width) => {
    const options = libraryOptions(tokenReader(body), isDark(body), width);
    const key = `${JSON.stringify(options)}\n${source}`;
    if (cache.has(key)) {
      const url = cache.get(key);
      cache.delete(key);
      cache.set(key, url);
      return url;
    }
    await load();
    const mermaid = globalThis.mermaid;
    if (!mermaid) throw new Error('diagram library missing');
    mermaid.initialize({ ...options, secure: [...SECURE_KEYS] });
    await mermaid.parse(source);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { svg } = await mermaid.render(`familiar-diagram-${counter += 1}`, source);
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    cache.set(key, url);
    if (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value);
    return url;
  };
}

module.exports = { createDrawer, isDark, SECURE_KEYS, CACHE_ENTRIES };
