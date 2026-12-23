'use strict';
// TeX delimiters in Markdown, as pure string functions (no DOM): `$…$`, `$$…$$`, `\(…\)` and `\[…\]`. Prose is full of dollar signs, so a
// `$` opens math only when the text around it cannot be money or a shell variable. A body never holds an unescaped closing character of its
// own kind, so every scan stops at the next one: O(length) over a whole text, however many delimiters are unmatched.

const { paragraphWindow } = require('../../markdown-limits');

/** One `$` pair on one line: the body has no space at either end and no backtick (code wins), and the closer is not followed by a word. */
const INLINE_DOLLAR = /^\$(?!\s)((?:\\[^\n]|[^$\\\n`])+?)(?<!\s)\$(?![A-Za-z0-9_$({])/;
const INLINE_DOUBLE = /^\$\$((?:\\[\s\S]|[^$\\])+?)\$\$/;
const INLINE_PAREN = /^\\\(((?:\\(?![()])[^\n]|[^\\\n`])+?)\\\)/;
const BLOCK = /^ {0,3}(?:\$\$((?:\\[\s\S]|[^$\\])+?)\$\$|\\\[((?:\\(?![[\]])[\s\S]|[^\\])+?)\\\])[ \t]*(?:\n+|$)/;
const BLOCK_OPEN = /\n {0,3}(?:\$\$|\\\[)/;
const BLANK_LINE = /\n[ \t]*\n/;
/** What `\(` and `\[` must hold to be math: they are also how Markdown writes a literal bracket (`\[1\]`). */
const TEX_SIGN = /[\\^_=<>{}]|[A-Za-z0-9] ?[+*/-] ?[A-Za-z0-9]/;
/** A body that starts with a digit and reads as words is money ("$5 or 10$"), unless it holds one of these. */
const TEX_OPERATOR = /[\\^_=<>{}]| [+\-*/] /;
/** A `$` right after one of these is part of a word or a price (`US$5`), not an opening delimiter. */
const GLUED = /[A-Za-z0-9_$\\]/;

const isMoney = (body) => /^\d/.test(body) && /\s/.test(body) && !TEX_OPERATOR.test(body);

/** `{ raw, display }` of the math that starts `src`, or undefined. `before` is the character in front of `src` (''). O(match). */
function matchInline(src, before = '') {
  if (src.startsWith('$$')) {
    const found = INLINE_DOUBLE.exec(src);
    return found && !BLANK_LINE.test(found[1]) && found[1].trim() ? { raw: found[0], display: true } : undefined;
  }
  if (src.startsWith('$')) {
    if (GLUED.test(before)) return undefined;
    const found = INLINE_DOLLAR.exec(src);
    return found && !isMoney(found[1]) ? { raw: found[0], display: false } : undefined;
  }
  const found = INLINE_PAREN.exec(src);
  return found && TEX_SIGN.test(found[1]) ? { raw: found[0], display: false } : undefined;
}

/** `{ raw, tex }` of the display block that starts `src` (on its own lines), or undefined. O(match). */
function matchBlock(src) {
  const found = BLOCK.exec(src);
  if (!found) return undefined;
  const [raw, dollars, brackets] = found;
  const tex = dollars === undefined ? brackets : dollars;
  if (!tex.trim() || BLANK_LINE.test(tex) || (dollars === undefined && !TEX_SIGN.test(tex))) return undefined;
  return { raw, tex };
}

/** `{ tex, display }` of a delimited piece (`raw` as the matchers return it, or a bare body). */
function bodyOf(raw) {
  const text = raw.trim();
  for (const [open, close, display] of [['$$', '$$', true], ['\\[', '\\]', true], ['\\(', '\\)', false], ['$', '$', false]]) {
    if (text.length >= open.length + close.length && text.startsWith(open) && text.endsWith(close)) return { tex: text.slice(open.length, -close.length), display };
  }
  return { tex: text, display: false };
}

/**
 * A `$`, or a place marked's plain text stops at or after (its GFM text rule: `\ < ! [ ` * ~ _`, a web address, `www.`, an email or
 * `mailto:` before its `@` or colon, two spaces before a line break). Every one is a stop: without `_`, `@` and the addresses, a reply
 * such as `_a_a…` was searched to its end once per piece of text, quadratic (64,000 characters took 2 s). The line-break stop is tried
 * only where a run of spaces starts: tried at every space of a long run that ends in no line break, it was quadratic too (64,000: 3.8 s).
 */
const DOLLAR_OR_STOP = /[$\\<![`*~_@]|(?<![a-zA-Z])(?:[hH][tT][tT][pP][sS]?|[fF][tT][pP]):\/\/|(?<![^\s*_~(])www\.|(?:mailto|xmpp):|(?<! ) {2,}\n/g;

/**
 * Where marked must cut its plain text so the inline tokenizer gets a turn: a `$` that could open math (`\(` needs no cut, marked stops
 * at every backslash). marked asks again after every token, so the search ends where marked would stop anyway: linear over a text.
 */
function inlineStart(src) {
  DOLLAR_OR_STOP.lastIndex = 0;
  for (let found = DOLLAR_OR_STOP.exec(src); found && found[0] === '$'; found = DOLLAR_OR_STOP.exec(src)) {
    if (!(found.index && GLUED.test(src[found.index - 1]))) return found.index;
  }
  return undefined;
}

/**
 * Where a paragraph ends because a whole display block follows. Only the first line that opens one is tried: marked asks once a
 * paragraph, and trying every one would be quadratic over many unfinished blocks.
 */
function blockStart(src, lexer) {
  // Only the current paragraph can be cut: searching the rest of the text again for every paragraph is quadratic. `indexOf` first: most
  // paragraphs hold no math, and it is far faster than the pattern.
  const window = paragraphWindow(lexer, src);
  if (window.indexOf('$$') < 0 && window.indexOf('\\[') < 0) return undefined;
  const found = BLOCK_OPEN.exec(window);
  return found && matchBlock(src.slice(found.index + 1)) ? found.index : undefined;
}

const holder = (tag, raw, block, escapeHtml) => `<${tag} class="math${block ? ' math-block' : ''}"><code class="math-tex">${escapeHtml(raw.trim())}</code></${tag}>`;

/** The marked extension: each piece of math becomes its escaped source in a holder; the page draws it (index.js). */
function mathMarkdown({ escapeHtml }) {
  return {
    extensions: [
      {
        name: 'mathBlock',
        level: 'block',
        start(src) {
          return blockStart(src, this.lexer);
        },
        tokenizer(src) {
          const found = matchBlock(src);
          return found && { type: 'mathBlock', raw: found.raw };
        },
        renderer: ({ raw }) => `${holder('div', raw, true, escapeHtml)}\n`,
      },
      {
        name: 'mathInline',
        level: 'inline',
        start: inlineStart,
        tokenizer(src, tokens) {
          const found = matchInline(src);
          if (!found) return undefined;
          // The character in front matters only to a single `$`, and is read only once a formula matched: marked joins plain text into one
          // growing string, and reading its end flattens it, which done at every `$` was quadratic.
          const last = tokens[tokens.length - 1];
          if (src[1] !== '$' && src[0] === '$' && last && GLUED.test(last.raw.slice(-1))) return undefined;
          return { type: 'mathInline', raw: found.raw, display: found.display };
        },
        renderer: ({ raw, display }) => holder('span', raw, display, escapeHtml),
      },
    ],
  };
}

module.exports = { mathMarkdown, matchInline, matchBlock, bodyOf };
