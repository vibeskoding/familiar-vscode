'use strict';
// Is the text on the screen already in the transcript? (no `vscode` import). The screen shows rendered Markdown and the record holds the
// source, so both are compared as their letters and digits only. O(length) per text; the list of recorded replies is bounded.

/** Recorded replies kept for the comparison: the last ones of the conversation, far more than a screen holds. */
const KEPT = 12;
/** Characters of the start of a screen block that must be found in a record, and how much of the block is folded to get them. */
const HEAD_CHARS = 48;
const HEAD_SOURCE_CHARS = 400;
/** The preview turns off for the session when more than this share of the last replies differ from the record that followed. */
const WINDOW = 20;
const MAX_MISMATCH_RATE = 0.05;

const fold = (text) => String(text).replace(/^\s*(?:```|~~~).*$/gm, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

class RecordedReplies {
  constructor() {
    this.folded = [];
  }

  add(texts) {
    for (const text of texts) {
      const folded = fold(text);
      if (folded && this.folded[this.folded.length - 1] !== folded) this.folded.push(folded);
    }
    if (this.folded.length > KEPT) this.folded.splice(0, this.folded.length - KEPT);
  }

  /** True when a record holds the start of `screen` (or the screen text has no letters to compare). */
  covers(screen) {
    const head = fold(screen.slice(0, HEAD_SOURCE_CHARS)).slice(0, HEAD_CHARS);
    return !head || this.folded.some((record) => record.includes(head));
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

module.exports = { RecordedReplies, Reliability, fold, KEPT };
