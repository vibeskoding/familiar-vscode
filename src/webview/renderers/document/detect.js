'use strict';
// Which fenced block is rich text, drawn as a document card (preview by default, source on request). The fence word decides first; `text` and
// unlabeled content only when it is clearly prose. When unsure it stays a code box. Pure. O(length of the text).

/** Fence words that are a document whatever they hold. */
const WORDS = Object.freeze({ email: 'email', letter: 'letter', markdown: 'markdown', md: 'markdown' });
/** Fence words whose content is a document only when it is prose. */
const PLAIN_WORDS = Object.freeze(['text', 'txt']);
const SUBJECT = /^subject: \S/i;
const GREETING = /^(?:dear|hi|hello|hey|halo|hai|yth\.?|kepada|selamat (?:pagi|siang|sore|malam))\b[^\n]{0,80}[,:]$/i;
/** A line that belongs to code, a log, a tree or a table: an indent, a prompt, a statement, a box drawing character, a pipe row. */
const CODE_LINE = /^(?:\t| {4})[ \t]*\S|^[ \t]*(?:[$>#] |[{}<]|\/\/|\/\*|import |from \S+ import |export |const |let |var |function |def |class |SELECT )|[{};][ \t]*$|[─-╿]|^[ \t]*\|.*\||^\d{4}-\d{2}-\d{2}[T ]\d{2}:/m;
/** Characters that prose holds few of. */
const CODE_MARKS = /[{}[\]<>=;$\\|`^~]/g;
const MAX_CODE_MARK_SHARE = 0.02;
const MIN_LETTER_SHARE = 0.75;
/** Words of a line that reads as a sentence. */
const SENTENCE_WORDS = 6;
/** Sentences that make `text` prose without a sign of a message. */
const PROSE_SENTENCES = 2;

const isSentence = (line) => /[.!?…]["'”’)]?$/.test(line) && line.split(/\s+/).length >= SENTENCE_WORDS;

/** `{ sentences, opening }` of prose, or undefined when `text` is not prose; `opening` is 'email' (a Subject line), 'letter' (a greeting) or ''. */
function prose(text) {
  const source = String(text);
  const lines = source.split('\n').map((line) => line.trim()).filter(Boolean);
  if (!lines.length || CODE_LINE.test(source)) return undefined;
  const marks = (source.match(CODE_MARKS) || []).length;
  const letters = (source.match(/[\p{L}\p{M}\s]/gu) || []).length;
  if (marks > source.length * MAX_CODE_MARK_SHARE || letters < source.length * MIN_LETTER_SHARE) return undefined;
  const opening = (SUBJECT.test(lines[0]) && 'email') || (GREETING.test(lines[0]) && 'letter') || '';
  return { opening, sentences: lines.filter(isSentence).length };
}

/** `'email' | 'letter' | 'markdown' | 'text'` of a fenced block `{ lang, info, text }` (`lang` normalised), or undefined: a code box. */
function documentKind({ lang, info, text }) {
  if (Object.prototype.hasOwnProperty.call(WORDS, lang)) return WORDS[lang];
  const unlabeled = !lang && !String(info || '').trim();
  if (!unlabeled && !PLAIN_WORDS.includes(lang)) return undefined;
  const found = prose(text);
  if (!found) return undefined;
  if (unlabeled) return found.opening && found.sentences ? found.opening : undefined;
  return found.sentences >= (found.opening ? 1 : PROSE_SENTENCES) ? 'text' : undefined;
}

module.exports = { documentKind };
