'use strict';
// TeX to MathML on the page, with Temml (bundled, loaded on the first formula, no network, no font file). `trust: false` keeps links,
// images, ids and HTML classes out of the output; `clean` then removes anything that is not a plain MathML element all the same. Temml
// styles elements through the CSSOM, which the page's policy allows. O(length of the formula) to clean.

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

/** A span holding the `<math>` of `tex` (more than one when Temml splits a long line); throws Temml's parse error. The library must be loaded. */
function toMath(tex, display) {
  const out = document.createElement('span');
  out.className = 'math-out';
  loaded().render(tex, out, { displayMode: display, throwOnError: true, trust: false, maxSize: MAX_SIZE });
  return clean(out);
}

module.exports = { toMath, clean, loaded, TAGS, MATHML };
