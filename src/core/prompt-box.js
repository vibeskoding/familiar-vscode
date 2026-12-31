'use strict';
// What stands in the CLI's prompt box (no `vscode` import), and whether Familiar may empty it. After a Stop before the first token, or a paste
// whose Enter was lost, the box holds text Familiar typed, and the next message would be joined to it. It may as well hold a draft the user
// typed in a terminal of his own, which is never deleted. Measured on CLI 2.1.357 (2026-12-29).
const { boxRows, draftOf } = require('./rewind-screen');
const { typedText } = require('./message-images');

/** How the CLI folds a long paste: 5 lines are `[Pasted text #2 +4 lines]`, one very long line is `[Pasted text #4]`. */
const FOLDED = /^\[Pasted text #\d+(?: \+(\d+) lines?)?\]$/;
/** One line shorter than this is never folded (one of about 900 characters was). */
const FOLDED_LINE_MIN = 400;
/** The argument hint the CLI draws behind a command without one (`/compact  <optional …>`): two blanks, where a typed argument has one. */
const HINT = /^\s{2,}[<[]/;

/** What is said when the box was not emptied: `draft` with a refused send, `unread` with a send that went out. */
const NOTES = Object.freeze({
  draft: 'Not sent: the session\'s input box in the terminal holds a text you typed there. Send or clear it there, then send this again',
  unread: 'Familiar could not read the session\'s input box, so it cleared nothing there. Text left in that box went out with your message',
});

// The box wraps at words and indents the rows after the first, so only the letters can be compared.
const letters = (text) => String(text).replace(/\s+/g, '');

/** The text in the prompt box of the screen `rows`, its spacing kept; '' when empty or a placeholder, undefined when no box is on the screen. O(rows). */
function boxText(rows) {
  const draft = draftOf(rows);
  return draft ? boxRows(rows).join('\n').trim() : draft;
}

const hinted = (box, typed) => /^\/\S+$/.test(typed) && box.startsWith(typed) && HINT.test(box.slice(typed.length));

function foldedFrom(box, typed) {
  const folded = FOLDED.exec(box);
  if (!folded) return false;
  return folded[1] === undefined ? typed.length >= FOLDED_LINE_MIN && !typed.includes('\n') : Number(folded[1]) === typed.split('\n').length - 1;
}

/**
 * What the box holds, given that Familiar typed `typed` last: 'empty', 'ours' (that text and nothing else), 'draft' (anything else, also that text
 * with more behind it), or 'unread' when `box` is undefined. Of a folded paste only the number of lines can be compared. O(characters).
 */
function boxHolds(box, typed) {
  if (box === undefined) return 'unread';
  if (letters(box) === '') return 'empty';
  // The transcript wraps a folded paste in two lines of its own, which the box does not count.
  const last = typedText(typed).trim();
  return letters(box) === letters(last) || foldedFrom(box, last) || hinted(box, last) ? 'ours' : 'draft';
}

module.exports = { boxText, boxHolds, NOTES };
