'use strict';
// TeX to MathML on the page, with Temml (bundled, loaded on the first formula, no network, no font file). `trust: false` keeps links,
// images, ids and HTML classes out of the output; `clean` then removes anything that is not a plain MathML element all the same. Temml
// styles elements through the CSSOM, which the page's policy allows. O(length of the formula) to clean. A formula whose tables or macros would
// make far more than it is long is refused before Temml builds it (checkSize, optionsFor).

const MATHML = 'http://www.w3.org/1998/Math/MathML';
/** MathML Core plus what Temml draws accents and boxes with. */
const TAGS = new Set(['math', 'semantics', 'annotation', 'merror', 'mfrac', 'mi', 'mmultiscripts', 'mn', 'mo', 'mover', 'mpadded', 'mphantom', 'mprescripts', 'mroot', 'mrow', 'ms', 'mspace', 'msqrt', 'mstyle', 'msub', 'msubsup', 'msup', 'mtable', 'mtd', 'mtext', 'mtr', 'munder', 'munderover', 'menclose', 'none', 'span']);
const BAD_ATTR = /^(on|id$|name$|href$|src$|xlink:|data-)/i;
/** The largest size `\rule`, `\kern` and the like may ask for, in em and in pt: a formula cannot cover the conversation. */
const MAX_SIZE = [100, 1000];

/** Remove from `root` every element outside TAGS and every attribute that could link, load or take a page id. O(elements). */
function clean(root) {
  for (const el of root.querySelectorAll('*')) {
    if (!TAGS.has(el.localName)) {
      el.remove();
      continue;
    }
    for (const { name } of [...el.attributes]) if (BAD_ATTR.test(name)) el.removeAttribute(name);
  }
  return root;
}

const loaded = () => (typeof temml === 'undefined' ? undefined : temml); // eslint-disable-line no-undef

/**
 * Cells Temml may build for the tables of a formula beyond its length. Temml pads every row of a matrix to its widest row, so a few kilobytes
 * of `&` and `\\` make millions of cells (4,000 characters took 6 s; 8,000 ran out of memory). A full table has fewer cells than characters.
 */
const MAX_CELLS = 10000;
/** Tokens the formula's own macros may expand to: each expansion copies a body as long as the formula at most (`\def\a{…}\a\a…`). */
const MAX_EXPANDED = 100000;
const MAX_EXPAND = 1000;
/**
 * Plain substring tests on the whole formula, failing closed: no attempt to read it the way Temml's lexer does (`\\`, `\verb` spans and the
 * like gave three bypasses). DEFINER: a defining command's name after any backslash. ALIAS: `\let` or `\futurelet`, which can rename a
 * definer. EXPANDS: `\edef` or `\xdef`, whose body is an expansion. Temml bounds how many expansions run, not what they produce: a
 * parameter used twice doubles its argument at each step (`\def\a#1{\b{#1#1}}…`: 1,100 characters made 640,000).
 */
const DEFINER = /\\(?:[gex]?def|(?:new|renew|provide)command|(?:future)?let)/;
const ALIAS = /\\(?:future)?let/;
const EXPANDS = /\\[ex]def/;

/** `{ defines, grows }`: `grows` when the formula also holds a `#` anywhere, an EXPANDS name or an ALIAS. O(length). */
function macrosOf(tex) {
  const defines = DEFINER.test(tex);
  return { defines, grows: defines && (tex.includes('#') || EXPANDS.test(tex) || ALIAS.test(tex)) };
}

/** Temml's options for `tex`: a formula that defines macros may expand them only as often as keeps its output near MAX_EXPANDED tokens. */
function optionsFor(tex, display) {
  const maxExpand = macrosOf(tex).defines ? Math.min(MAX_EXPAND, Math.max(1, Math.floor(MAX_EXPANDED / Math.max(tex.length, 1)))) : MAX_EXPAND;
  return { displayMode: display, throwOnError: true, trust: false, maxSize: MAX_SIZE, maxExpand };
}

/** The cells the tables (`array` nodes) of Temml's parse `tree` make once padded: rows times the widest row, summed. O(nodes), no recursion. */
function tableCells(tree) {
  let cells = 0;
  const seen = new Set();
  const stack = [tree];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const each of node) stack.push(each);
      continue;
    }
    if (node.type === 'array' && Array.isArray(node.body)) cells += node.body.length * node.body.reduce((n, row) => Math.max(n, row.length), 0);
    for (const key of Object.keys(node)) if (key !== 'loc') stack.push(node[key]);
  }
  return cells;
}

/**
 * Throws when `tex` defines macros that could grow (macrosOf), or when its tables would make more cells than MAX_CELLS and than `tex` has
 * characters. Parsing is linear; padding is not.
 */
function checkSize(lib, tex, options) {
  if (macrosOf(tex).grows) throw new Error('macros with parameters or \\edef are not drawn: they can grow without bound');
  const cells = tableCells(lib.__parse(tex, options));
  if (cells > Math.max(MAX_CELLS, tex.length)) throw new Error(`the formula's tables make ${cells} cells, too many to draw`);
}

/** A span holding the `<math>` of `tex` (more than one when Temml splits a long line); throws Temml's parse error. The library must be loaded. */
function toMath(tex, display) {
  const lib = loaded();
  const options = optionsFor(tex, display);
  checkSize(lib, tex, options);
  const out = document.createElement('span');
  out.className = 'math-out';
  lib.render(tex, out, options);
  return clean(out);
}

module.exports = { toMath, clean, loaded, optionsFor, checkSize, tableCells, macrosOf, TAGS, MATHML, MAX_CELLS };
