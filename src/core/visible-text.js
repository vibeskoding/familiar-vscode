'use strict';
// Text from a transcript that must not be able to mislead (no `vscode` import). A file name, a command, a tool's output or a hook's text
// is untrusted: a right-to-left override can reverse the visible end of a name, a terminal escape sequence can mean anything in a terminal,
// and a zero-width character hides. `visibleText` makes every such character a visible `<U+XXXX>` token (as a chip in the cards of E5),
// keeping line feeds and tabs; `visibleLine` also turns line breaks into spaces for a one-line label. O(length).
const { HIDDEN_SOURCE } = require('./card-logic');

// The set is the cards' own (media/panel/card-logic.js), so a row and a card never differ in what they show.
const HIDDEN = new RegExp(HIDDEN_SOURCE, 'gu');

const token = (char) => `<U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>`;

/** `text` with every hidden or controlling character shown as `<U+XXXX>`; a carriage return before a line feed is dropped. */
function visibleText(text) {
  return String(text === undefined || text === null ? '' : text).replace(/\r\n/g, '\n').replace(HIDDEN, token);
}

/** `visibleText` as one line: line feeds and tabs become single spaces. */
const visibleLine = (text) => visibleText(text).replace(/[\n\t]+/g, ' ');

// In what a person approves, the braille blank is shown too: it reads as a space and is none. Output draws with it, so it stays there.
const BRAILLE_BLANK = /\u2800/g;
/** `visibleText` of an input: a command, a tool's name or field, a plan. */
const visibleInput = (text) => visibleText(text).replace(BRAILLE_BLANK, token);
/** `visibleInput` as one line. */
const visibleInputLine = (text) => visibleLine(text).replace(BRAILLE_BLANK, token);

module.exports = { visibleText, visibleLine, visibleInput, visibleInputLine, HIDDEN };
