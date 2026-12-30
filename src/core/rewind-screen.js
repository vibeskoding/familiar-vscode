'use strict';
// The CLI's Rewind dialog (no `vscode` import): what its two screens say, and the drive through them. Observed 2026-12-23 on CLI 2.1.348:
// Esc twice at an empty prompt opens the list ("Restore the code and/or conversation to the point before…", one row per prompt, "(current)"
// last), with a draft in the box the first pair only clears it; Enter opens "Restore to the point before you sent this message:" with the
// message quoted and numbered choices, and a digit chooses at once. After a restore the CLI puts the old message back in its prompt box and
// writes nothing to the transcript. Every key is pressed only after the screen showed what it will act on, and a key other than Esc only
// after a second look right before it is written. Driven again on 2.1.357 (2026-12-24). Another version: not driven.
const { sessionScreen, READABLE } = require('./session-screen');
const { WRAPPER_LINE } = require('./message-images');
const { SIGNED_VERSIONS } = require('./dialog-signatures');
const { ESC, KEYS, REWIND_GAP_MS } = require('./input-frames');

// The titles name what can be restored ("the code and/or conversation", "the conversation", or nothing).
const LIST_TITLE = /Restore .*to the point before…/;
const CONFIRM_TITLE = /Restore .*to the point before you sent this message/;
/** The first and last line of either screen: the dialog is open while both are there, whatever it says in between. */
const DIALOG_TITLE = /^\s*Rewind\s*$/;
const DIALOG_FOOTER = /esc to (?:cancel|go back)/;
const OPTIONS = Object.freeze({ 'Restore code and conversation': 'both', 'Restore conversation': 'conversation', 'Restore code': 'code' });
const OPTION_ROW = /^\s*❯?\s*(\d)\. (Restore code and conversation|Restore conversation|Restore code)\s*$/;
const RULE_ROW = /^─{10,}/;
const PLACEHOLDER = /^(?:Try "|Press up )/;

/** How long a screen may take to show what a key did (an attach is slow on a loaded machine). */
const SETTLE_MAX_MS = 10000;
const OPEN_MAX_MS = 6000;
const POLL_MS = 150;
/** How long a screen that did not show in time is still waited for, to close it. */
const LATE_MS = 2000;
/** The draft in the box takes one Esc pair and the dialog one more; a third covers a lost key. */
const OPEN_ATTEMPTS = 3;

const flat = (s) => String(s).replace(/\s+/g, ' ').trim();
const uncut = (s) => flat(s).replace(/…$/, '').trim();

/** The first line of a prompt as the CLI's list shows it (without the CLI's own paste wrapper). */
const firstLine = (text) => flat(String(text).split('\n').find((l) => l.trim() && !WRAPPER_LINE.test(l.trim())) || '');

/** True when the row `shown` of the dialog can be the prompt whose first line is `first`. */
const sameLine = (shown, first) => uncut(shown) !== '' && first.startsWith(uncut(shown));

const texts = (rows) => rows.map((r) => r.text);
const after = (lines, title) => {
  const at = lines.findIndex((l) => title.test(l));
  return at < 0 ? undefined : lines.slice(at + 1);
};

/** The list: `{ cursor, key }` (the row the cursor is on; `key` differs after any move), or undefined. O(rows). */
function listOf(rows) {
  const body = after(texts(rows), LIST_TITLE);
  if (!body || !body.some((l) => l.includes('esc to cancel'))) return undefined;
  const cursor = body.map((l) => /^\s*❯ (.*)$/.exec(l)).find(Boolean);
  return cursor ? { cursor: cursor[1].trim(), key: body.map((l) => l.trimEnd()).join('\n') } : undefined;
}

/** The confirmation: `{ quote, options: { both?, conversation?, code? } }` (option number by kind), or undefined. O(rows). */
function confirmOf(rows) {
  const body = after(texts(rows), CONFIRM_TITLE);
  if (!body || !body.some((l) => l.includes('esc to go back'))) return undefined;
  const quote = body.map((l) => /^\s*│ (.*)$/.exec(l)).filter(Boolean).map((m) => m[1].trim()).filter((l) => !/^\(.* ago\)$/.test(l));
  const options = {};
  for (const line of body) {
    const found = OPTION_ROW.exec(line);
    if (found) options[OPTIONS[found[2]]] = found[1];
  }
  return { quote, options };
}

/** The rows of the CLI's prompt box without its prompt sign, or undefined when no prompt box is on the screen. O(rows). */
function boxRows(rows) {
  const lines = texts(rows);
  const rules = lines.map((l, k) => (RULE_ROW.test(l) ? k : -1)).filter((k) => k >= 0);
  if (rules.length < 2) return undefined;
  const box = lines.slice(rules[rules.length - 2] + 1, rules[rules.length - 1]);
  if (!box.length || !box[0].startsWith('❯')) return undefined;
  return [box[0].slice(1), ...box.slice(1)];
}

/** The text in the CLI's prompt box ('' when empty or a placeholder), or undefined when no prompt box is on the screen. O(rows). */
function draftOf(rows) {
  const box = boxRows(rows);
  if (!box) return undefined;
  const text = flat(box.join(' '));
  return PLACEHOLDER.test(text) ? '' : text;
}

/** True while a restore is running. O(rows). */
const restoringOf = (rows) => (rows.some((r) => r.text.includes('Restoring…')) ? true : undefined);

/** True while the dialog is on the screen, in a form read or not. O(rows). */
function dialogOf(rows) {
  const lines = texts(rows);
  const at = lines.findIndex((l) => DIALOG_TITLE.test(l));
  return at >= 0 && lines.slice(at + 1).some((l) => DIALOG_FOOTER.test(l)) ? true : undefined;
}

/**
 * Drive the rewind to the prompt whose first line is `first`, `skip` prompts with that same line further down. `io`: `press(bytes, onScreen)`
 * writes a known frame (throws when the session may no longer take keys; `onScreen()` says whether the screen a non-Esc key acts on is still there), `look(match)` resolves the first value of `match(rows)` or undefined,
 * `sleep`, `now`. Resolves `done`, `noDialog`, `notFound`, `noOption` (the CLI does not offer `choice` there) or `unconfirmed`; on every
 * result but `done`, and when a key is refused (the rejection passes on), the dialog is closed again unless a restore is running. O(prompts after the target) screen reads.
 */
async function driveRewind(io, { first, skip = 0, choice }) {
  const until = async (match, maxMs = SETTLE_MAX_MS) => {
    const end = io.now() + maxMs;
    for (;;) {
      const found = await io.look(match);
      if (found !== undefined || io.now() >= end) return found;
      await io.sleep(POLL_MS);
    }
  };
  /** For `press`: true while `match` still finds what the key is meant for. */
  const still = (match) => async () => await io.look((rows) => (match(rows) ? true : undefined)) === true;
  const escTwice = async () => {
    await io.press(ESC);
    await io.sleep(REWIND_GAP_MS);
    await io.press(ESC);
  };
  const close = async (result) => {
    // Confirmation, then list, then the prompt: at most one Esc each.
    for (let n = 0; n < 2 && await io.look(dialogOf) !== undefined; n += 1) {
      await io.press(ESC);
      await io.sleep(POLL_MS);
    }
    return result;
  };

  const steps = async () => {
    let list;
    for (let attempt = 0; attempt < OPEN_ATTEMPTS && !list; attempt += 1) {
      await escTwice();
      list = await until(listOf, OPEN_MAX_MS);
    }
    if (!list) {
      // A screen that is only now being drawn is closed too.
      await until(dialogOf, LATE_MS);
      return close('noDialog');
    }
    let left = skip;
    for (;;) {
      if (sameLine(list.cursor, first)) {
        if (left === 0) break;
        left -= 1;
      }
      const at = list.key;
      await io.press(KEYS.up, still((rows) => listOf(rows)?.key === at));
      list = await until((rows) => {
        const next = listOf(rows);
        return next && next.key !== at ? next : undefined;
      });
      if (!list) return close('notFound');
    }
    const chosen = list.key;
    await io.press(KEYS.enter, still((rows) => listOf(rows)?.key === chosen));
    const confirm = await until(confirmOf);
    if (!confirm) return close('notFound');
    if (!confirm.quote.length || !sameLine(confirm.quote[0], first)) return close('notFound');
    const digit = confirm.options[choice];
    if (!digit) return close('noOption');
    await io.press(digit, still((rows) => {
      const now = confirmOf(rows);
      return Boolean(now && now.options[choice] === digit && now.quote.length && sameLine(now.quote[0], first));
    }));
    const draft = await until((rows) => (dialogOf(rows) === undefined && !restoringOf(rows) ? draftOf(rows) : undefined));
    // A restore still running is left alone; a dialog that is merely still open is closed.
    if (draft === undefined) return await io.look(restoringOf) ? 'unconfirmed' : close('unconfirmed');
    // The old message is back in the CLI's box: left there, the next send from the panel would be appended to it.
    if (draft) {
      await escTwice();
      if (await until((rows) => (draftOf(rows) === '' ? true : undefined), OPEN_MAX_MS) === undefined) return 'unconfirmed';
    }
    return 'done';
  };
  try {
    return await steps();
  } catch (err) {
    // A key that was refused, or a look that failed: the dialog this drive opened is not left behind (Esc is refused over anything that waits).
    await close().catch(() => undefined);
    throw err;
  }
}

/** `{ supported(), look(sessionId, match) }` over the screen of a session. Parameters as in session-screen.js, plus `cliVersion()`. */
function rewindScreen({ cliVersion, versions = SIGNED_VERSIONS, ...options }) {
  const platform = options.platform || process.platform;
  const lookAt = sessionScreen(options);
  return {
    supported: () => READABLE.includes(platform) && versions.includes(cliVersion()),
    look: (sessionId, match) => lookAt(sessionId, () => match).catch(() => undefined),
  };
}

module.exports = { listOf, confirmOf, boxRows, draftOf, firstLine, sameLine, driveRewind, rewindScreen };
