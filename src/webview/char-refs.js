'use strict';
// Character references of Markdown text (CommonMark 2.5): `&amp;`, `&copy;`, `&#8364;`, `&#x20AC;` outside code are the character they name.
// A numeric reference and the few names that stand for markup or a space become the character before the text is read for paths and escaped,
// so a decoded `<` is text and never a tag. Any other name is left as a reference for the browser, which knows the whole HTML list and shows
// a name it does not know as written. O(length).

const REFERENCE = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,31}));/g;
const NAMED = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['nbsp', '\u00a0']]);
const REPLACEMENT = '\ufffd';
const LAST_CODE_POINT = 0x10ffff;

const isSurrogate = (code) => code >= 0xd800 && code <= 0xdfff;
const charOf = (code) => (code === 0 || code > LAST_CODE_POINT || isSurrogate(code) ? REPLACEMENT : String.fromCodePoint(code));

/** The character of one match, or undefined for a name the browser resolves. */
const decoded = (decimal, hex, name) => (name ? NAMED.get(name) : charOf(decimal ? Number.parseInt(decimal, 10) : Number.parseInt(hex, 16)));

/** `text` as HTML: `draw` turns each run of plain characters into HTML, the references the browser resolves stay between them. */
function drawReferences(text, draw) {
  if (!text.includes('&')) return draw(text);
  let out = '';
  let run = '';
  let at = 0;
  for (const match of text.matchAll(REFERENCE)) {
    run += text.slice(at, match.index);
    at = match.index + match[0].length;
    const char = decoded(match[1], match[2], match[3]);
    if (char === undefined) {
      out += (run && draw(run)) + match[0];
      run = '';
    } else run += char;
  }
  run += text.slice(at);
  return out + (run && draw(run));
}

module.exports = { drawReferences };
