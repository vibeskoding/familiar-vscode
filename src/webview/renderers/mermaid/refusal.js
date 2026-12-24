'use strict';
// The library reads YAML (front matter, the `@{ … }` data of a node) with anchors and aliases, and a kilobyte of aliases that name each other
// expands without bound: the page hangs, also on the reader's click. Such a source is not handed to the library, and one that is, is handed
// over as written. The library removes directives before it reads node data, sometimes only in part, so the marks are looked for anywhere in
// a source that may be read as YAML. Pure. O(length).

/** An anchor mark: `&` before anything that can be a name (`a & b`, the link of a flowchart, is none). */
const ANCHOR = /&[^ \t\r\n]/;
const ALIAS = /\*[^ \t\r\n,[\]{}]/;
/** Where the library may read YAML: front matter, node data, or node data whose `{` a directive or comment hides. */
const YAML = /---|@(?:\{|%%)/;
const REASON = 'YAML anchors and aliases are not drawn';

/** Why `source` is not drawn, or undefined. */
const refusalOf = (source) => (YAML.test(source) && ANCHOR.test(source) && ALIAS.test(source) ? REASON : undefined);

module.exports = { refusalOf };
