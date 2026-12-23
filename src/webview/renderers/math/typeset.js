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
/** The control words that define a macro (Temml's `\def` family, `\newcommand` family, and `\let`/`\futurelet`, which alias any of them). */
const DEFINERS = new Set(['def', 'gdef', 'edef', 'xdef', 'let', 'futurelet', 'global', 'long', 'newcommand', 'renewcommand', 'providecommand']);
/** Definers whose body is an expansion: the stored macro can be longer than the formula. */
const EXPANDING = new Set(['edef', 'xdef']);
const isWordChar = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '@';

/**
 * `{ defines, grows }` of `tex`, read as Temml's lexer reads it: `\` and a run of letters (or `@`) is one control word, `\` and any other
 * character is one control symbol (`\\`, `\#`, `\%`), so `\\#1` is a line break and then a parameter. `defines`: a DEFINERS word is used.
 * `grows`: a bare `#` (a macro parameter) or an EXPANDING word is. Temml bounds how many expansions run, not what they produce: a parameter
 * used twice doubles its argument at each step (`\def\a#1{\b{#1#1}}…`: 1,100 characters made 640,000), and `\edef` stores an expansion as a
 * new body. Anything else Temml reads as `#` comes from a `#` here; a `#` this counts that Temml would not (in a comment, in `\verb`) only
 * refuses more. O(length).
 */
function scanMacros(tex) {
  let defines = false;
  let grows = false;
  for (let at = 0; at < tex.length; at++) {
    if (tex[at] === '#') grows = true;
    if (tex[at] !== '\\') continue;
    let end = at + 1;
    while (end < tex.length && isWordChar(tex[end])) end++;
    if (end === at + 1) {
      at++;
      continue;
    }
    const word = tex.slice(at + 1, end);
    if (DEFINERS.has(word)) defines = true;
    if (EXPANDING.has(word)) grows = true;
    at = end - 1;
  }
  return { defines, grows };
}

/** Temml's options for `tex`: a formula that defines macros may expand them only as often as keeps its output near MAX_EXPANDED tokens. */
function optionsFor(tex, display) {
  const maxExpand = scanMacros(tex).defines ? Math.min(MAX_EXPAND, Math.max(1, Math.floor(MAX_EXPANDED / Math.max(tex.length, 1)))) : MAX_EXPAND;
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
 * Throws when `tex` defines macros that could grow (scanMacros), or when its tables would make more cells than MAX_CELLS and than `tex` has
 * characters. Parsing is linear; padding is not.
 */
function checkSize(lib, tex, options) {
  const macros = scanMacros(tex);
  if (macros.defines && macros.grows) throw new Error('macros with parameters or \\edef are not drawn: they can grow without bound');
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

module.exports = { toMath, clean, loaded, optionsFor, checkSize, tableCells, scanMacros, TAGS, MATHML, MAX_CELLS };
