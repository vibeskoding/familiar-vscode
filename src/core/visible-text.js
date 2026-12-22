'use strict';
// Text from a transcript that must not be able to mislead (no `vscode` import). A file name, a command, a tool's output or a hook's text
// is untrusted: a right-to-left override can reverse the visible end of a name, a terminal escape sequence can mean anything in a terminal,
// and a zero-width character hides. `visibleText` makes every such character a visible `<U+XXXX>` token (as a chip in the cards of E5),
// keeping line feeds and tabs; `visibleLine` also turns line breaks into spaces for a one-line label. O(length).

// C0 controls except tab and line feed, DEL, C1 controls, the bidirectional formatting characters, the zero-width characters, the line and
// paragraph separators, the byte order mark and the replacement of a lone carriage return.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

const token = (char) => `<U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>`;

/** `text` with every hidden or controlling character shown as `<U+XXXX>`; a carriage return before a line feed is dropped. */
function visibleText(text) {
  return String(text === undefined || text === null ? '' : text).replace(/\r\n/g, '\n').replace(HIDDEN, token);
}

/** `visibleText` as one line: line feeds and tabs become single spaces. */
const visibleLine = (text) => visibleText(text).replace(/[\n\t]+/g, ' ');

module.exports = { visibleText, visibleLine, HIDDEN };
