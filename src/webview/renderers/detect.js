'use strict';
// Which format a fence, a file or a tool output is. Pure and platform-neutral (usable by the extension host too). One entry per
// detector folder; the strongest clue wins, ties go to the earlier entry. Nothing matches: `source` (the escaped text, always safe).
const { normalise, langOf, CONFIDENCE, HEAD_CHARS } = require('./detect-input');

// drawio and excalidraw come before data: inside a container type they tie with it, and the earlier entry wins.
const DETECTORS = [
  require('./diff/detect'), require('./mermaid/detect'), require('./math/detect'), require('./drawio/detect'), require('./excalidraw/detect'),
  require('./images/detect'), require('./ansi/detect'), require('./data/detect'), require('./notebook/detect'), require('./graphviz/detect'), require('./html/detect'),
];
const SOURCE = Object.freeze({ kind: 'source', confidence: 0 });

/** `{ kind, confidence }` of `{ lang, mime, name, head }`. O(length of the input strings). */
function detect(input) {
  const clean = normalise(input);
  let best = SOURCE;
  for (const match of DETECTORS) {
    const found = match(clean);
    if (found && found.confidence > best.confidence) best = found;
  }
  return best;
}

module.exports = { detect, langOf, CONFIDENCE, HEAD_CHARS };
