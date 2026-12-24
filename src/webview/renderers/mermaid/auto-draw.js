'use strict';
// Which Mermaid source is drawn by itself. The library parses and lays out in one synchronous task and no reading of the text predicts how
// long that takes (29 characters of a block diagram can hold the page for half a minute), so there is one rule that allows: a small plain
// diagram is drawn; every other one shows its source with a button, and the reader's click draws it (renderers/shell.js `onDemand`).
// Pure. O(length), and O(1) past MAX_CHARS.

const MAX_CHARS = 3000;
const MAX_LINE_CHARS = 300;
/** Lines and `;` statements. A class diagram of 50 relations takes 1 s. */
const MAX_STATEMENTS = 50;
const MAX_LINKS = 80;
/** Words in all: hundreds of state or entity names on a few lines take seconds to lay out. */
const MAX_WORDS = 400;
/** `a & b --> c & d` makes a link per pair, so a few are all that stays small. */
const MAX_AMPERSANDS = 8;
/** Tags and literal `\n` in labels: hundreds of line breaks take seconds; a few make a two-line label. */
const MAX_BREAKS = 10;
/** What a small diagram does not use: directives, front matter, node data, control and line separator characters. */
// Any `@`: the library rewrites a line, which can join an `@` to the `{` of node data.
const NOT_PLAIN = [/%%\{/, /^\s*---/, /@/, /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/,
  // Types whose numbers or dates set the work, not their length.
  /^[^\S\r\n]*(?:gantt|packet|block)/im,
  // Styling can make a small diagram take seconds to draw or to paint, in more spellings than can be listed (CSS escapes and comments,
  // Mermaid's `#…;` entities), so its contents are not read: any style statement, "font" or entity waits.
  /style\b|classDef/i, /font/i, /#\w+;/,
  // Maths in a label is set by the library one macro at a time, which can take half a minute; sanitising can join two `$` into the
  // opening pair, so four anywhere wait as well.
  /\$\$/, /(?:\$[^$]*){4}/,
  // A character reference can spell any of the above (`&dollar;`), so any named or numeric one waits.
  /&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i];
/** A tag (`<br>`, `<b>`; not an arrow) or a literal `\n`. */
const BREAK = /<\/?[a-z]|\\n/gi;
/** A link between two things, in any of the types' spellings. */
const LINK = /--+>?|==+>?|-\.+->?|->+|\.\.+|~~~/g;

const count = (text, pattern) => (text.match(pattern) || []).length;

/** True when `source` is to wait for the reader's button. */
function drawsOnDemand(source) {
  const text = String(source);
  if (text.length > MAX_CHARS || NOT_PLAIN.some((pattern) => pattern.test(text))) return true;
  const lines = text.split(/\r\n?|\n/);
  const statements = lines.length + count(text, /;(?=[^\r\n]*\S)/g);
  return statements > MAX_STATEMENTS || lines.some((line) => line.length > MAX_LINE_CHARS)
    || count(text, LINK) > MAX_LINKS || count(text, /&/g) > MAX_AMPERSANDS
    || count(text, BREAK) > MAX_BREAKS
    // Names as the library separates them (space) and as punctuation separates them.
    || count(text, /\S+/g) > MAX_WORDS || count(text, /[\p{L}\p{N}_]+/gu) > MAX_WORDS;
}

module.exports = { drawsOnDemand };
