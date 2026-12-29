'use strict';
// Is the text on the screen already in the transcript? (no `vscode` import). The screen shows rendered Markdown and the record holds the
// source, so both are compared as their letters and digits only. O(length) per text; the list of recorded replies is bounded. Where the
// screen holds the words of a record in another order (a table drawn as records or with wrapped cells) or with a fragment of the CLI's own
// next to them, the record still covers it when almost all of its words are in that record: the record always replaces its preview.

/** Recorded replies kept for the comparison: the last ones of the conversation, far more than a screen holds. */
const KEPT = 12;
/** Characters of the start of a screen block that must be found in a record, and how much of the block is folded to get them. */
const HEAD_CHARS = 48;
const HEAD_SOURCE_CHARS = 400;
/** The preview turns off for the session when more than this share of the last replies differ from the record that followed. */
const WINDOW = 20;
const MAX_MISMATCH_RATE = 0.05;
/** The share of a screen text's distinct words that one record must hold to cover it in any order, and the fewest words that may be compared so. */
const WORD_SHARE = 0.9;
const MIN_WORDS = 8;

const fold = (text) => String(text).replace(/^\s*(?:```|~~~).*$/gm, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const wordsOf = (text) => new Set(String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));

/** True when `record` (a set of words) holds at least WORD_SHARE of the MIN_WORDS or more distinct `words`. O(words). */
function holdsWords(record, words) {
  if (words.size < MIN_WORDS) return false;
  let found = 0;
  for (const word of words) if (record.has(word)) found += 1;
  return found >= words.size * WORD_SHARE;
}

class RecordedReplies {
  constructor() {
    this.folded = [];
    this.words = [];
  }

  add(texts) {
    for (const text of texts) {
      const folded = fold(text);
      if (folded && this.folded[this.folded.length - 1] !== folded) {
        this.folded.push(folded);
        this.words.push(wordsOf(text));
      }
    }
    if (this.folded.length > KEPT) {
      this.folded.splice(0, this.folded.length - KEPT);
      this.words.splice(0, this.words.length - KEPT);
    }
  }

  /** True when a record holds the start of `screen` or almost all of its words (or the screen text has no letters to compare). */
  covers(screen) {
    const head = fold(screen.slice(0, HEAD_SOURCE_CHARS)).slice(0, HEAD_CHARS);
    if (!head || this.folded.some((record) => record.includes(head))) return true;
    const words = wordsOf(screen);
    return this.words.some((record) => holdsWords(record, words));
  }

  /** True when a record holds all of `screen`. */
  holds(screen) {
    const folded = fold(screen);
    return this.folded.some((record) => record.includes(folded));
  }
}

/** Whether the preview matched the records that replaced it, over the last WINDOW of them. */
class Reliability {
  constructor() {
    this.outcomes = [];
  }

  note(matched) {
    this.outcomes.push(matched);
    if (this.outcomes.length > WINDOW) this.outcomes.shift();
  }

  /** The screen is being read wrong too often to be shown. */
  get unreliable() {
    return this.outcomes.filter((matched) => !matched).length > WINDOW * MAX_MISMATCH_RATE;
  }
}

module.exports = { RecordedReplies, Reliability, fold, wordsOf, holdsWords, KEPT };
