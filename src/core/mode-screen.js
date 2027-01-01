'use strict';
// The permission mode of a live session as its screen says it, and the verified way from one mode to another (no `vscode` import). The CLI has
// one input for this, Shift+Tab, which cycles; only the screen tells where it is (observed 2026-12-23, CLI 2.1.348: `⏵⏵ bypass permissions on`,
// `⏵⏵ auto mode on`, `⏸ manual mode on`, `⏵⏵ accept edits on`, `⏸ plan mode on`). So the screen is read before the first press and after every
// press, and the presses stop at the target, at a full turn without it, or at a screen that no longer says a mode. Nothing is pressed blind.
const { sessionScreen, READABLE } = require('./session-screen');
const { startsAgentTree } = require('./agent-tree');
const { MODES } = require('./composer-protocol');

const LINES = Object.freeze([
  ['bypass permissions', 'bypassPermissions'], ['auto mode', 'auto'], ['manual mode', 'default'], ['accept edits', 'acceptEdits'], ['plan mode', 'plan'],
]);
/** The status line starts with the mode's own mark; text of the conversation that only names a mode does not count. */
const STATUS = /^\s*(?:⏵⏵|⏸)\s+(bypass permissions|auto mode|manual mode|accept edits|plan mode) on\b/;
/** A rule of the input box: the upper one can carry the session's name, the lower one is rule from end to end. */
const RULE = /^─{20,}/;
const SOLID_RULE = /^─{20,}\s*$/;
const PROMPT = '❯';

/** How much a mode lets run without asking; a step through a mode above both ends is a step the user did not ask for. */
const LOOSENESS = Object.freeze({ plan: 0, default: 1, acceptEdits: 2, auto: 3, bypassPermissions: 4 });

const POLL_MS = 120;
/** A press that changed nothing on the screen after this long is taken as lost. */
const CHANGE_MS = 2500;
/** After the target is on the screen it is read once more, so a late second press cannot leave a wrong answer. */
const CONFIRM_MS = 300;
/** A lost press is made again once; with a full turn of the cycle this bounds the presses. */
const MAX_PRESSES = MODES.length + 1;

/**
 * The index of the lower rule of the input box, or -1 when the screen shows no box (a dialog took its place, or another layout): the rule
 * nearest under the last rule whose next row starts with the prompt sign. O(rows).
 */
function boxEnd(rows) {
  let lower = -1;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (!RULE.test(rows[i].text)) continue;
    if (lower >= 0 && rows[i + 1].text.startsWith(PROMPT)) return lower;
    if (SOLID_RULE.test(rows[i].text)) lower = i;
  }
  return -1;
}

/**
 * The mode on the screen `rows`, or undefined. The status line is found by its place: the first one under the input box, whatever rows of a
 * status line of the user's stand around it, and never in the tree of running agents further down. Text of the conversation is above the box.
 * O(rows).
 */
function modeOfRows(rows) {
  const end = boxEnd(rows);
  if (end < 0) return undefined;
  for (let i = end + 1; i < rows.length && !startsAgentTree(rows[i].text); i += 1) {
    const found = STATUS.exec(rows[i].text);
    if (found) return LINES.find(([words]) => words === found[1])[1];
  }
  return undefined;
}

/** The mode after `mode` in the CLI's cycle, Bypass taken to be in it: whether a session has it cannot be read from outside. */
const nextOf = (mode) => MODES[(MODES.indexOf(mode) + 1) % MODES.length];

/** The modes the cycle passes from `from` up to and with `target`. O(modes). */
function wayFrom(from, target) {
  const way = [nextOf(from)];
  while (way[way.length - 1] !== target && way.length < MODES.length) way.push(nextOf(way[way.length - 1]));
  return way;
}

const limitOf = (from, target) => Math.max(LOOSENESS[from], LOOSENESS[target]);

/** The first mode on the way from `current` to `target` that lets more run than both, or undefined: what a switch would pass through. O(modes). */
function looserOnTheWay(current, target) {
  if (!MODES.includes(current) || current === target) return undefined;
  return wayFrom(current, target).find((mode) => LOOSENESS[mode] > limitOf(current, target));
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

/**
 * The first screen mode other than `before` within CHANGE_MS, else what the last look said: `before` when nothing changed, undefined when
 * the screen still says no mode (one unreadable frame, caught while the CLI redraws, is looked at again).
 */
async function changedFrom(before, { read, sleep, now }) {
  const until = now() + CHANGE_MS;
  for (;;) {
    await sleep(POLL_MS);
    const mode = await read();
    if ((mode !== undefined && mode !== before) || now() >= until) return mode;
  }
}

/**
 * Press Shift+Tab until `arrived(mode)`, from the mode `from` read just before; `mayPress(mode)` is asked before each press. Resolves
 * `{ result, mode, pressed }`. At most MAX_PRESSES presses.
 */
async function pressUntil({ from, arrived, mayPress = () => true, read, press, sleep, now }) {
  let mode = from;
  let unchanged = 0;
  let pressed = false;
  for (let presses = 0; presses < MAX_PRESSES; presses += 1) {
    if (!(await mayPress(mode))) return { result: 'busy', mode, pressed };
    const sent = await press();
    if (sent !== 'sent') return { result: sent, mode, pressed };
    pressed = true;
    const next = await changedFrom(mode, { read, sleep, now });
    if (next === undefined) return { result: 'lost', mode: undefined, pressed };
    if (next === mode) {
      unchanged += 1;
      if (unchanged > 1) return { result: 'stuck', mode, pressed };
      continue;
    }
    mode = next;
    if (arrived(mode)) {
      await sleep(CONFIRM_MS);
      mode = await read();
      if (mode !== undefined && arrived(mode)) return { result: 'done', mode, pressed };
      if (mode === undefined) return { result: 'lost', mode, pressed };
    } else if (mode === from) return { result: 'absent', mode, pressed };
  }
  return { result: 'stuck', mode, pressed };
}

/** The loosest mode on the way from `from` to `target` that `looser` names, or undefined. O(modes log modes). */
const loosestOnTheWay = (from, target, looser) => wayFrom(from, target).filter(looser).sort((a, b) => LOOSENESS[b] - LOOSENESS[a])[0];

/**
 * Press Shift+Tab (`press()`, resolves `sent` or the reason it was not) until `read()` shows `target`, starting from the mode `from` read just
 * before. `mayEnter()` is asked before a press that leaves the modes no looser than both ends for a looser one: false stops the walk there.
 * A walk that fails while it stands in a looser mode goes on until it is out of it. Resolves `{ result, mode, mayBeLooser, stray }`: `result`
 * is `done`; `absent` (a full turn without the target: the session does not offer it); `stuck` (two presses changed nothing); `lost` (the
 * screen says no mode any more); `busy` (`mayEnter` said no); or the reason of `press`. `mode` is what the screen said last, undefined when
 * unknown. `mayBeLooser` says that the session is not known to stand in a mode no looser than both ends; `stray` then names the loosest
 * mode it may be in, undefined when no mode on the way is looser. At most 2 x MAX_PRESSES presses.
 */
async function walkTo({ from, target, read, press, mayEnter = async () => true, sleep = delay, now = Date.now }) {
  if (from === target) return { result: 'done', mode: from, mayBeLooser: false };
  const looser = (mode) => LOOSENESS[mode] > limitOf(from, target);
  const io = { read, press, sleep, now };
  const walk = await pressUntil({ ...io, from, arrived: (mode) => mode === target, mayPress: (mode) => looser(mode) || !looser(nextOf(mode)) || mayEnter() });
  if (walk.result === 'done') return { result: 'done', mode: walk.mode, mayBeLooser: false };
  const back = walk.mode !== undefined && looser(walk.mode) ? await pressUntil({ ...io, from: walk.mode, arrived: (mode) => !looser(mode) }) : undefined;
  const mode = back ? back.mode : walk.mode;
  if (mode === target) return { result: 'done', mode, mayBeLooser: false };
  // Unknown after a press: any mode of the way, or one more, may be the one the session is in.
  const mayBeLooser = mode === undefined ? walk.pressed : looser(mode);
  const stray = mayBeLooser ? mode || loosestOnTheWay(from, target, looser) : undefined;
  return { result: walk.result, mode, mayBeLooser, stray };
}

module.exports = { modeOfRows, modeReader, walkTo, looserOnTheWay, CHANGE_MS, MAX_PRESSES };
