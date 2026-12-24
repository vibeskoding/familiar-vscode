'use strict';
// Drawing one Mermaid source to an SVG data URL.
const { libraryOptions, tokenReader } = require('../../diagram-theme');
const { extendOptions, recolourAnchors, clearFishboneHead } = require('./theme');
const { fitSelfMessages } = require('./bounds');
const { fitActorFigures } = require('./actor');
const { placeNumbers } = require('./numbers');
const { refusalOf } = require('./refusal');

/** Configuration keys that a diagram's own `%%{init}%%` directive or front matter must not change: the page's choices stay. */
const SECURE_KEYS = Object.freeze(['secure', 'securityLevel', 'startOnLoad', 'fontSize', 'maxTextSize', 'maxEdges', 'suppressErrorRendering', 'htmlLabels', 'flowchart', 'sequence', 'themeCSS', 'themeVariables', 'fontFamily', 'theme', 'look', 'dompurifyConfig']);
/** Drawings kept for a re-render of the same source in the same theme (a transcript row scrolled out and back): a memory bound, each can be megabytes. */
const CACHE_ENTRIES = 24;

/** A least-recently-used map of at most `limit` entries: `get` and `set` are O(1). */
function createCache(limit = CACHE_ENTRIES) {
  const entries = new Map();
  return {
    get(key) {
      const value = entries.get(key);
      if (value !== undefined) {
        entries.delete(key);
        entries.set(key, value);
      }
      return value;
    },
    set(key, value) {
      entries.set(key, value);
      if (entries.size > limit) entries.delete(entries.keys().next().value);
    },
  };
}

/** The address of an SVG text (a lone surrogate would make the encoding throw). */
const svgUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.toWellFormed())}`;

/** The page's colour theme kind as the library's `darkMode` flag (the `vscode-*` class of the body). */
function isDark(body) {
  const list = body.classList;
  // A light contrast theme carries the `vscode-high-contrast` class too.
  return list.contains('vscode-dark') || (list.contains('vscode-high-contrast') && !list.contains('vscode-high-contrast-light'));
}

/** `draw(source, width)`: resolves the data URL, rejects with the parser's error. `load()` brings the library in (once, again after a failure). */
function createDrawer({ load, body = document.body }) {
  const cache = createCache();
  let counter = 0;
  return async (source, width) => {
    const read = tokenReader(body);
    const options = extendOptions(libraryOptions(read, isDark(body), width), read);
    const key = `${JSON.stringify(options)}\n${source}`;
    const cached = cache.get(key);
    if (cached) return cached;
    await load();
    const mermaid = globalThis.mermaid;
    if (!mermaid) throw new Error('diagram library missing');
    mermaid.initialize({ ...options, secure: [...SECURE_KEYS] });
    const refused = refusalOf(source);
    if (refused) throw new Error(refused);
    await mermaid.parse(source);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { svg } = await mermaid.render(`familiar-diagram-${counter += 1}`, source);
    const sequence = fitSelfMessages(placeNumbers(fitActorFigures(svg)));
    const url = svgUrl(clearFishboneHead(recolourAnchors(sequence, read)));
    cache.set(key, url);
    return url;
  };
}

module.exports = { createDrawer, createCache, svgUrl, isDark, SECURE_KEYS, CACHE_ENTRIES };
