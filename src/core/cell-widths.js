'use strict';
// How many columns a character takes on a session's screen (no `vscode` import), for the emulator that reads it. The emulator of @xterm/headless
// counts an emoji as one column (Unicode 6) and the CLI counts two and places everything after it by that, so without this a row with an emoji
// that is drawn again keeps the end of what stood there before, and what follows moves one column to the left for each emoji.

const VERSION = 'familiar';
const NARROW_BELOW = 0x300;
const EMOJI_SELECTOR = 0xFE0F;
const WIDE = /\p{Emoji_Presentation}|[\u1100-\u115F\u2E80-\u303E\u3041-\uA4CF\uA960-\uA97C\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6\u{1F200}-\u{1F2FF}\u{20000}-\u{3FFFD}]/u;
const NONE = /[\p{Mn}\p{Me}\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF\p{Emoji_Modifier}]/u;

/** The widths already told, one entry for each character met above Latin; at most every character there is. */
const known = new Map();

function measure(codepoint) {
  const char = String.fromCodePoint(codepoint);
  if (NONE.test(char)) return 0;
  return WIDE.test(char) ? 2 : 1;
}

/** The columns of one character: 0 for one that joins the one before, 2 for an emoji or an East Asian wide one, else 1. O(1). */
function wcwidth(codepoint) {
  if (codepoint < NARROW_BELOW) return 1;
  let width = known.get(codepoint);
  if (width === undefined) known.set(codepoint, width = measure(codepoint));
  return width;
}

// The emulator packs what it keeps of a character: whether it joins the one before in bit 0, its columns in bits 1 and 2.
const packed = (width, joins) => (width << 1) | Number(joins);
const columnsIn = (properties) => (properties >> 1) & 3;

/** A character of no width joins the cell before it, and the emoji selector makes that cell an emoji of two columns. */
function charProperties(codepoint, preceding) {
  const width = wcwidth(codepoint);
  const before = width === 0 && preceding !== 0 ? columnsIn(preceding) : 0;
  if (!before) return packed(width, false);
  return packed(codepoint === EMOJI_SELECTOR ? 2 : before, true);
}

/** Makes `term` (@xterm/headless, with `allowProposedApi`) count columns as the CLI does. */
function countAsCli(term) {
  term.unicode.register({ version: VERSION, wcwidth, charProperties });
  term.unicode.activeVersion = VERSION;
  return term;
}

module.exports = { countAsCli, wcwidth };
