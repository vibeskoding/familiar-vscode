'use strict';
// Pure rules of the Familiar chat panel cards, shared by the page (loaded as a plain script before cards.js: it sets
// `window.familiarCardLogic`) and by the tests (`require`, through src/core/card-logic.js). No DOM, no `vscode`, no dependency.
// Contract rows are named in the comments (FC-CRD).
(function define(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.familiarCardLogic = api;
}(typeof globalThis === 'object' ? globalThis : this, function factory() {
  // FC-CRD-10: these are drawn as a chip "U+" and their hexadecimal code, never as themselves: C0 controls except line feed (tab and a
  // lone carriage return included), DEL, C1 controls, the bidirectional formatting characters, the zero-width characters and the line and
  // paragraph separators. A CR LF pair is a real line break and matches first. Beyond the contract's list: the soft hyphen, the invisible
  // operators (U+2061 to U+2064), the interlinear annotation marks and the tag characters (U+E0000 to U+E007F), which also draw nothing.
  const SPECIAL = /\r\n|[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\uFFF9-\uFFFB\u{E0000}-\u{E007F}]/gu;
  const MIN_HEX_DIGITS = 4;

  /** The hexadecimal code of a code point, upper case, at least four digits. */
  function hex(codePoint) {
    return codePoint.toString(16).toUpperCase().padStart(MIN_HEX_DIGITS, '0');
  }

  /**
   * `text` as a list of `{ text }` and `{ chip }` parts, in written order. A chip holds the hexadecimal code of one character that must not be
   * drawn as itself; every other character, a line feed and a CR LF pair (as one line feed) included, stays in a `text` part. The parts joined
   * (chips as their characters) are the input, but for CR LF. O(length).
   */
  function segments(text) {
    const source = String(text === undefined || text === null ? '' : text);
    const parts = [];
    let from = 0;
    for (const match of source.matchAll(SPECIAL)) {
      if (match.index > from) parts.push({ text: source.slice(from, match.index) });
      parts.push(match[0] === '\r\n' ? { text: '\n' } : { chip: hex(match[0].codePointAt(0)) });
      from = match.index + match[0].length;
    }
    if (from < source.length) parts.push({ text: source.slice(from) });
    return parts;
  }

  /** The option index that digit key `key` selects among `count` numbered options, or -1. Only "1" to "9"; no other key chooses. */
  function optionForKey(key, count) {
    if (typeof key !== 'string' || !/^[1-9]$/.test(key)) return -1;
    const index = Number(key) - 1;
    return index < count ? index : -1;
  }

  /**
   * FC-CRD-11, the Needs you bar. `cards` is `[{ pending, inView }]`, oldest first. The bar shows while a card is pending and at least one
   * pending card is outside the visible part of the list; `waiting` is the number of pending cards, and Review goes to the oldest pending one.
   */
  function needsBar(cards) {
    const pending = cards.filter((c) => c.pending);
    const show = pending.some((c) => !c.inView);
    return { show, waiting: pending.length, target: pending.length ? cards.indexOf(pending[0]) : -1 };
  }

  /** The bit mask of the options chosen in one question (`checked` is a list of booleans, one per option). */
  function maskOf(checked) {
    return checked.reduce((mask, on, bit) => (on ? mask | (2 ** bit) : mask), 0);
  }

  return { segments, hex, optionForKey, needsBar, maskOf };
}));
