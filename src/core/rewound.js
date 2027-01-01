'use strict';
// A rewind made in the session's own terminal, read from its screen (no `vscode` import). The CLI writes nothing when a rewind is confirmed (2.1.357,
// observed 2026-12-29: the transcript, the job file and every file named after the session stay as they were; only the status in `sessions/<pid>.json`
// goes from `dialog open` back to `idle`, as it does when the dialog is cancelled). The screen is the one place that shows it: the message rewound to is
// back in the prompt box and the conversation above ends before it. Neither is enough alone (Up recalls an old message, a scrolled view ends early), so
// `findRewound` compares the screen with the conversation as it would be after each possible rewind and as it is without one, and answers only when
// one rewind alone fits and "no rewind" is ruled out. Anything else is undefined: the next prompt shows the rewind in the transcript anyway.
const { boxText, boxHolds } = require('./prompt-box');
const { typedText } = require('./message-images');
const { fold, wordsOf, holdsWords } = require('./reply-match');
const { E } = require('./transcript-index');
const { aboveBand, REPLY_INDENT } = require('./screen-reply');

const PROMPT = '❯';
const RULE = /^─{10,}/;
/** The upper rule of the box while an old message is recalled with Up. */
const RECALL_RULE = /^─+ History \d+\/\d+ ─/;
/** The banner the CLI draws above the first message: while it shows, nothing of the conversation is above the screen. */
const BANNER = /^\s*▐▛\S*\s+Claude Code v\d/;
/** The first row of anything the agent said or did. */
const SAID = /^●/m;
/** What a prompt row that is not a message starts with: a command or a shell line. */
const NOT_A_MESSAGE = /^[/!]/;
/** The end of a reply that must stand on the screen, in letters and digits. */
const TAIL_CHARS = 40;
/** A shorter reply ("ok") is looked for as whole words, and says which one it is only beside its message. */
const TELLING_CHARS = 12;
/** A message drawn only in part (an empty line inside it) is told by this many letters of its start. */
const PART_CHARS = 20;
const TAIL_WORDS = 12;
/** Only the end of a reply is compared: the patterns that read Markdown are quadratic on a hostile text, and a reply has no limit. */
const MAX_REPLY_CHARS = 4000;
/** The address of a Markdown link, which a terminal may leave out. */
const LINK_TARGET = /\]\([^)\n]*\)/g;
const ANSWERS = new Set([E.ASSISTANT, E.LARGE, E.TOOLS]);

const letters = (text) => String(text).replace(/\s+/g, '');

/** The index of the box's upper rule, or -1. O(rows). */
function boxTop(rows) {
  let rules = 0;
  for (let i = rows.length - 1; i >= 0; i -= 1) if (RULE.test(rows[i].text) && (rules += 1) === 2) return i;
  return -1;
}

/** The messages drawn in `rows` (typed commands left out), newest first, and the row after the newest one. One cut at the top of the screen is left out. O(rows). */
function messagesIn(rows) {
  const found = [];
  let open;
  rows.forEach((row, i) => {
    if (!row.bg) return;
    if (row.indent === 0 && row.text.startsWith(PROMPT)) {
      open = { text: row.text.slice(PROMPT.length).trim() };
      if (NOT_A_MESSAGE.test(open.text)) open = undefined;
      else found.push(open);
    } else if (open) open.text += `\n${row.text.trim()}`;
    if (open) open.after = i + 1;
  });
  return { prompts: found.map((message) => message.text).reverse(), after: found.length ? found[found.length - 1].after : 0 };
}

/**
 * What the screen `rows` (screen-reply.js) shows: `{ box, prompts, reply, whole }`: the text in the prompt box, the messages above it newest first, the
 * text under the newest of them, and whether the conversation is on the screen from its start. `{ box: '' }` when the box is empty or holds a recalled
 * message; undefined while no box shows (a dialog is open), or under a band that begins where a reply's rows stand: what is above it is not certain. O(rows).
 */
function readRewound(rows) {
  if (rows.some((row) => RECALL_RULE.test(row.text))) return { box: '' };
  const box = boxText(rows);
  if (!box) return box === undefined ? undefined : { box: '' };
  const top = boxTop(rows);
  const end = aboveBand(rows, top);
  if (end !== top && rows[end].indent >= REPLY_INDENT) return undefined;
  const above = rows.slice(0, end);
  const { prompts, after } = messagesIn(above);
  return { box, prompts, reply: above.slice(after).map((row) => row.text).join('\n'), whole: above.some((row) => BANNER.test(row.text)) };
}

/** True when `shown` (a message as the screen draws it) can be `text`. O(length). */
function isMessage(shown, text) {
  if (boxHolds(shown, text) === 'ours') return true;
  const part = letters(shown);
  return part.length >= PART_CHARS && letters(typedText(text)).startsWith(part);
}

/** True when the end of the reply `text` stands in `shown`; a table or a wrapped cell is found by its words. O(length). */
function endsWith(shown, text) {
  const words = wordsOf(shown);
  if (fold(text).length < TELLING_CHARS) return [...wordsOf(text)].every((word) => words.has(word));
  const on = fold(shown);
  if ([text, text.replace(LINK_TARGET, ']')].some((form) => on.includes(fold(form).slice(-TAIL_CHARS)))) return true;
  const last = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(-TAIL_WORDS);
  return holdsWords(words, new Set(last));
}

/** The conversation of `session` (a TranscriptSession) read back from any message. Each text is read once. */
class Conversation {
  constructor(session) {
    this.session = session;
    this.entries = session.index.entries;
    this.texts = new Map();
    /** The entries of the messages, and the last entry of the agent. */
    this.users = [];
    this.answered = -1;
    this.entries.forEach(({ kind }, i) => {
      if (kind === E.USER) this.users.push(i);
      else if (ANSWERS.has(kind)) this.answered = i;
    });
  }

  async textOf(i) {
    if (!this.texts.has(i)) this.texts.set(i, String(await this.session.textOf(i) || ''));
    return this.texts.get(i);
  }

  /** The end of the last reply between the message before entry `end` and `end`, or ''. O(entries of the turn). */
  async replyBefore(end) {
    for (let i = end - 1; i >= 0 && this.entries[i].kind !== E.USER; i -= 1) {
      if (this.entries[i].kind === E.ASSISTANT || this.entries[i].kind === E.LARGE) return (await this.textOf(i)).slice(-MAX_REPLY_CHARS);
    }
    return '';
  }

  /**
   * Whether the screen `seen` shows the conversation that ends before entry `end`, its last message `users[last]`: true, false, or undefined when
   * nothing on the screen speaks for or against it. O(messages on the screen).
   */
  async fits(seen, last, end) {
    let k = last;
    for (const shown of seen.prompts) {
      while (k >= 0 && NOT_A_MESSAGE.test(await this.textOf(this.users[k]))) k -= 1;
      if (k < 0 || !isMessage(shown, await this.textOf(this.users[k]))) return false;
      k -= 1;
    }
    // The start of the conversation is on the screen, and no message of it.
    if (seen.whole && !seen.prompts.length) return last < 0 && !SAID.test(seen.reply);
    const reply = await this.replyBefore(end);
    if (reply && !endsWith(seen.reply, reply)) return false;
    if (seen.prompts.length) return true;
    return fold(reply).length >= TELLING_CHARS ? true : undefined;
  }
}

/**
 * The rewind that the screen `seen` (`readRewound`) shows of `session`: `{ uuid, last }` for `TranscriptSession.cutBefore`, or undefined. A message
 * nobody answered is no rewind (Stop before the first word puts it back in the box too), nor is one over a compaction ("Summarize from here" keeps the
 * message in the box as well). O(bytes of the messages), each read once.
 */
async function findRewound(session, seen) {
  if (!seen || !seen.box) return undefined;
  const talk = new Conversation(session);
  const { index } = session;
  const last = index.lastUuid();
  if (await talk.fits(seen, talk.users.length - 1, talk.entries.length) !== false) return undefined;
  const found = [];
  for (let k = talk.users.length - 1, end = talk.entries.length; k >= 0 && found.length < 2; k -= 1) {
    const i = talk.users[k];
    if (talk.entries.slice(i, end).some((entry) => entry.kind === E.COMPACT)) break;
    end = i;
    if (boxHolds(seen.box, await talk.textOf(i)) !== 'ours') continue;
    const fits = await talk.fits(seen, k - 1, i);
    if (fits !== false) found.push({ i, sure: fits === true && i < talk.answered });
  }
  if (found.length !== 1 || !found[0].sure || index.entries !== talk.entries) return undefined;
  return { uuid: index.uuid[index.recordsOf(found[0].i)[0]], last };
}

module.exports = { readRewound, findRewound };
