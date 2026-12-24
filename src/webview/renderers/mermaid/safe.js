'use strict';
// The library reads YAML (the front matter of a diagram, the `@{ … }` data of a node) with anchors and aliases, and a kilobyte of aliases that
// name each other expands without bound: the page hangs before anything is drawn. A source that has both is passed on with the `*` of every
// alias taken away, so each is a plain word. Pure. O(length).

/** The mark of an anchor and of an alias: not after a letter or digit, and before a character YAML takes as part of a name. */
const ANCHOR = /(?<![A-Za-z0-9])&(?=[^ \t\r\n,[\]{}])/;
const ALIAS = /(?<![A-Za-z0-9])\*(?=[^ \t\r\n,[\]{}])/g;

/** True when the library reads YAML out of `source`. */
const readsYaml = (source) => /^\s*---/.test(source) || source.includes('@{');

/** `source` as the library may get it: nothing in it can expand. */
function withoutAliases(source) {
  return readsYaml(source) && ANCHOR.test(source) ? source.replace(ALIAS, '') : source;
}

module.exports = { withoutAliases };
