'use strict';
// TeX to MathML on the page, with Temml (bundled, loaded on the first formula, no network, no font file). `trust: false` keeps links,
// images, ids and HTML classes out of the output; `clean` then removes anything that is not a plain MathML element all the same. Temml
// styles elements through the CSSOM, which the page's policy allows. O(length of the formula) to clean. A formula whose tables or macros would
// make far more than it is long is refused (checkSize; budget.js counts what macros produce).

const { install, withBudget } = require('./budget');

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
/**
 * Characters Temml's macros may produce for a formula (budget.js): a fixed allowance plus its length, so output stays linear in input. Just
 * under it the slowest formula found drew in about 100 ms (Node, string output); at 100,000 plus twice the length it was 366 ms.
 */
const MAX_PRODUCED = 20000;
const producedLimit = (tex) => MAX_PRODUCED + tex.length;
/** The longest formula drawn: a 64,000-character one took about a second with its macros. Real formulas are far shorter; a longer one keeps its source. */
const MAX_FORMULA = 32000;

/** Temml's options for one formula (a new object each time: Temml keeps `\gdef` macros in the options it is given). */
const optionsFor = (display) => ({ displayMode: display, throwOnError: true, trust: false, maxSize: MAX_SIZE });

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

/** Throws when the tables of `tex` would make more cells than MAX_CELLS and than `tex` has characters. Parsing is linear; padding is not. */
function checkSize(lib, tex, options) {
  const cells = withBudget(producedLimit(tex), () => tableCells(lib.__parse(tex, options)));
  if (cells > Math.max(MAX_CELLS, tex.length)) throw new Error(`the formula's tables make ${cells} cells, too many to draw`);
}

/**
 * A span holding the `<math>` of `tex` (more than one when Temml splits a long line); throws Temml's parse error, or the reason the
 * formula is too large (its tables, or what its macros produce). The library must be loaded.
 */
function toMath(tex, display) {
  if (tex.length > MAX_FORMULA) throw new Error(`the formula has ${tex.length} characters, more than the ${MAX_FORMULA} drawn`);
  const lib = loaded();
  install(lib);
  const options = optionsFor(display);
  checkSize(lib, tex, options);
  const out = document.createElement('span');
  out.className = 'math-out';
  withBudget(producedLimit(tex), () => lib.render(tex, out, options));
  return clean(out);
}

module.exports = { toMath, clean, loaded, optionsFor, checkSize, tableCells, producedLimit, TAGS, MATHML, MAX_CELLS, MAX_PRODUCED, MAX_FORMULA };
