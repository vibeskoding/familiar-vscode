'use strict';
// The permission mode of a live session as its screen says it, and the verified way from one mode to another (no `vscode` import). The CLI has
// one input for this, Shift+Tab, which cycles; only the screen tells where it is (observed 2026-12-23, CLI 2.1.348: `⏵⏵ bypass permissions on`,
// `⏵⏵ auto mode on`, `⏸ manual mode on`, `⏵⏵ accept edits on`, `⏸ plan mode on`). So the screen is read before the first press and after every
// press, and the presses stop at the target, at a full turn without it, or at a screen that no longer says a mode. Nothing is pressed blind.
const { sessionScreen, READABLE } = require('./session-screen');
const { MODES } = require('./composer-protocol');

const LINES = Object.freeze([
  ['bypass permissions', 'bypassPermissions'], ['auto mode', 'auto'], ['manual mode', 'default'], ['accept edits', 'acceptEdits'], ['plan mode', 'plan'],
]);
/** The status line starts with the mode's own mark; text of the conversation that only names a mode does not count. */
const STATUS = /^\s*(?:⏵⏵|⏸)\s+(bypass permissions|auto mode|manual mode|accept edits|plan mode) on\b/;
/** The status line is under the input box: only the last rows with text are looked at. */
const STATUS_ROWS = 3;

/** How much a mode lets run without asking; a step through a mode above both ends is a step the user did not ask for. */
const LOOSENESS = Object.freeze({ plan: 0, default: 1, acceptEdits: 2, auto: 3, bypassPermissions: 4 });

const POLL_MS = 120;
/** A press that changed nothing on the screen after this long is taken as lost. */
const CHANGE_MS = 2500;
/** After the target is on the screen it is read once more, so a late second press cannot leave a wrong answer. */
const CONFIRM_MS = 300;
/** A lost press is made again once; with a full turn of the cycle this bounds the presses. */
const MAX_PRESSES = MODES.length + 1;

/** The mode on the screen `rows`, or undefined. O(rows). */
function modeOfRows(rows) {
  const last = rows.filter((r) => r.text.trim()).slice(-STATUS_ROWS);
  for (const row of last) {
    const found = STATUS.exec(row.text);
    if (found) return LINES.find(([words]) => words === found[1])[1];
  }
  return undefined;
}

/**
 * The first mode on the way from `current` to `target` that lets more run than both, or undefined: what a switch would pass through. The order is
 * the CLI's with Bypass in it, because whether the session has Bypass cannot be read from outside. O(modes).
 */
function looserOnTheWay(current, target) {
  const start = MODES.indexOf(current);
  const limit = Math.max(LOOSENESS[current], LOOSENESS[target]);
  if (start < 0) return undefined;
  for (let i = 1; i < MODES.length; i += 1) {
    const mode = MODES[(start + i) % MODES.length];
    if (mode === target) return undefined;
    if (LOOSENESS[mode] > limit) return mode;
  }
  return undefined;
}

/** `{ supported(), read(sessionId) }`: `read` resolves the mode on the screen, or undefined. Parameters as in session-screen.js. */
function modeReader(options) {
  const platform = options.platform || process.platform;
  const lookAt = sessionScreen(options);
  return {
    supported: () => READABLE.includes(platform),
    read: (sessionId) => lookAt(sessionId, () => modeOfRows).catch(() => undefined),
  };
}

const delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** The first screen mode other than `before` within CHANGE_MS; `before` when nothing changed; undefined when the screen cannot be read. */
async function changedFrom(before, { read, sleep, now }) {
  const until = now() + CHANGE_MS;
  for (;;) {
    await sleep(POLL_MS);
    const mode = await read();
    if (mode !== before || now() >= until) return mode;
  }
}

/**
 * Press Shift+Tab (`press()`, resolves `sent` or the reason it was not) until `read()` shows `target`, starting from the mode `from` read just
 * before. Resolves `{ result, mode }`: `done`; `absent` (a full turn without the target: the session does not offer it); `stuck` (two presses
 * changed nothing); `lost` (the screen says no mode any more; `mode` is then unknown); or the reason of `press`. At most MAX_PRESSES presses.
 */
async function walkTo({ from, target, read, press, sleep = delay, now = Date.now }) {
  if (from === target) return { result: 'done', mode: from };
  let mode = from;
  let unchanged = 0;
  for (let presses = 0; presses < MAX_PRESSES; presses += 1) {
    const sent = await press();
    if (sent !== 'sent') return { result: sent, mode };
    const next = await changedFrom(mode, { read, sleep, now });
    if (next === undefined) return { result: 'lost', mode: undefined };
    if (next === mode) {
      unchanged += 1;
      if (unchanged > 1) return { result: 'stuck', mode };
      continue;
    }
    mode = next;
    if (mode === target) {
      await sleep(CONFIRM_MS);
      mode = await read();
      if (mode === target) return { result: 'done', mode };
      if (mode === undefined) return { result: 'lost', mode };
    } else if (mode === from) return { result: 'absent', mode };
  }
  return { result: 'stuck', mode };
}

module.exports = { modeOfRows, modeReader, walkTo, looserOnTheWay, CHANGE_MS, MAX_PRESSES };
