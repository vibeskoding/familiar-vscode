'use strict';
// The library reads YAML (the front matter of a diagram, the `@{ … }` data of a node) with anchors and aliases, and a kilobyte of aliases that
// name each other expands without bound: the page hangs. The library also removes directives (`%%{…}%%`) before it reads node data, sometimes
// only in part, so what stands next to what cannot be told from the raw text. An alias needs a `*` and an anchor, so a source that may be
// read as YAML and holds the mark of an anchor is passed on with every `*` taken away. Pure. O(length).

/** An anchor mark: `&` before anything that can be a name (`a & b`, the link of a flowchart, is none). */
const ANCHOR = /&[^ \t\r\n]/;
/** Where the library may read YAML: front matter, node data, or node data whose `{` a directive hides. */
const YAML = /---|@(?:\{|%%\{)/;

/** `source` as the library may get it: nothing in it can expand. */
function withoutAliases(source) {
  return ANCHOR.test(source) && YAML.test(source) ? source.replaceAll('*', '') : source;
}

module.exports = { withoutAliases };
