'use strict';
// A running session keeps a credential that was taken out of the settings: it follows a new or changed one by itself, never a removed one, and
// `claude respawn` keeps it too (docs/chat-panel/spikes/login-change.md, CLI 2.1.357). Whether a session holds such a login, whether Familiar may start it
// again before the next message, and with which arguments (no `vscode` import).
const model = require('./model');
const { LOGIN_VARIABLES } = require('./login-env');
const { MODES } = require('./composer-protocol');
const { canStopSafely } = require('./tasks');

/** What a job record's `providerEnv.CLAUDE_BG_SESSION_CREDENTIAL` says it was started with, and the variable that gave it. */
const TOKEN_VARIABLE = Object.freeze({ 'env-token': 'ANTHROPIC_AUTH_TOKEN', 'env-key': 'ANTHROPIC_API_KEY', 'env-oauth': 'CLAUDE_CODE_OAUTH_TOKEN' });
/**
 * Removed, these leave the session where it was, whatever its marker says: addresses, providers, the credentials no marker names, and everything that
 * belongs to a login, such as headers that carry the authorization, also when another login is set now (login-env.js).
 */
const ALWAYS_HELD = Object.freeze(LOGIN_VARIABLES.filter((name) => !Object.values(TOKEN_VARIABLE).includes(name)));
const BYPASS = 'bypassPermissions';
const SKIP = '--dangerously-skip-permissions';
const ALLOW_SKIP = '--allow-dangerously-skip-permissions';
/** The launch flags a session keeps over a restart. */
const KEPT_WITH_VALUE = Object.freeze(['--model', '--effort', '--permission-mode', '--add-dir', '--agent']);
const KEPT_ALONE = Object.freeze([SKIP, ALLOW_SKIP]);
/** Flags that the new start says itself, or that choose which conversation was started: safe to leave out. */
const DROPPED_WITH_VALUE = Object.freeze(['--name', '-n', '--resume', '-r', '--session-id']);
const DROPPED_ALONE = Object.freeze(['--bg', '--background', '--continue', '-c', '--fork-session']);
const FLAG_VALUE = /^[\w.[\]:/-]{1,100}$/;
/**
 * Whether the job still signs in with what the settings no longer hold. `job` is its state record; `removedSince(time)` the credential variables removed
 * from the user settings after `time` (login-state.js). O(names).
 */
function holdsOldLogin(job, removedSince) {
  if (!job || !job.providerEnv) return false;
  const created = Date.parse(job.createdAt);
  // Without the time it was started, it cannot be said that a removal is later than it.
  if (!Number.isFinite(created)) return false;
  const removed = removedSince(created);
  const own = TOKEN_VARIABLE[job.providerEnv.CLAUDE_BG_SESSION_CREDENTIAL];
  return removed.some((name) => name === own || ALWAYS_HELD.includes(name));
}

/**
 * What to do with a session that holds the old login before a message goes to it: `restart`, `later` (it works or waits for an answer: the message goes
 * to it as it is), or the reason Familiar leaves it alone: `elsewhere`, `background`, `unknown`, `worktree`. `row` is its listing row (undefined for a
 * session that does not run), `held` whether another window or a terminal has it, `pending` its background work (undefined: not known), `sharesFolder`
 * whether its job is known to have no worktree of its own. A restart removes the job, which deletes a worktree: anything not known keeps it. O(1).
 */
function restartPlan({ row, held, pending, sharesFolder }) {
  // A status this version does not know is not idle.
  if (row && ((row.status !== undefined && row.status !== 'idle') || ['working', 'waiting'].includes(model.stateOf(row)))) return 'later';
  if (held) return 'elsewhere';
  const safe = canStopSafely(row || { state: 'done' }, pending);
  if (!safe.ok) return safe.unknown ? 'unknown' : 'background';
  return sharesFolder === true ? 'restart' : 'worktree';
}

/**
 * What a job's `respawnFlags` say, for a start again: `{ kept, settings }`, or undefined when they are no list or one of them is neither kept nor known to
 * be safe to leave out. Everything that restricts a session (tools, MCP servers, setting sources, a system prompt) is of that kind, so none is ever lost silently.
 * `ownSettings(value)` names the key of a settings file Familiar wrote itself, which it writes anew; any other `--settings` stays with the session.
 * O(flags).
 */
function readFlags(given, ownSettings = () => undefined) {
  const list = given;
  if (!Array.isArray(list) || !list.every((item) => typeof item === 'string')) return undefined;
  const read = { kept: [], settings: undefined };
  // What follows `--` is the first prompt, not a flag.
  for (let i = 0; i < list.length && list[i] !== '--'; i += 1) {
    const [name, joined] = list[i].split(/=(.*)/s);
    if (joined === undefined && (KEPT_ALONE.includes(name) || DROPPED_ALONE.includes(name))) {
      if (KEPT_ALONE.includes(name)) read.kept.push([name]);
      continue;
    }
    if (name !== '--settings' && !KEPT_WITH_VALUE.includes(name) && !DROPPED_WITH_VALUE.includes(name)) return undefined;
    const value = joined === undefined ? list[i += 1] : joined;
    if (value === undefined || value === '' || value.startsWith('-')) return undefined;
    if (name === '--settings') {
      read.settings = ownSettings(value);
      if (!read.settings) return undefined;
    } else if (KEPT_WITH_VALUE.includes(name)) {
      read.kept.push([name, value]);
      // `--add-dir` takes more than one folder.
      while (name === '--add-dir' && joined === undefined && i + 1 < list.length && !list[i + 1].startsWith('-')) read.kept.push([name, list[i += 1]]);
    }
  }
  return read;
}

/**
 * The flags of a start again with `current` (`{ model, effort, permissionMode }` of now) in place of what the session started with, or undefined without
 * a mode of now that is known: any mode taken instead could let more run than the session does. Out of Bypass it never starts skipping permissions:
 * Bypass only stays a choice. O(flags).
 */
function flagsNow(read, current = {}) {
  const valid = (value) => typeof value === 'string' && FLAG_VALUE.test(value) && !value.startsWith('-');
  const mode = current.permissionMode;
  if (!MODES.includes(mode)) return undefined;
  const strict = mode !== BYPASS;
  const kept = read.kept.map((flag) => (strict && flag[0] === SKIP ? [ALLOW_SKIP] : flag))
    .filter((flag, at, all) => flag[0] !== ALLOW_SKIP || all.findIndex((other) => other[0] === ALLOW_SKIP) === at);
  const now = [['--model', current.model], ['--effort', current.effort], ['--permission-mode', mode]].filter(([, value]) => valid(value));
  const replaced = new Set(now.map(([name]) => name));
  return [...kept.filter(([name]) => !replaced.has(name)), ...now].flat();
}

/** A record of this conversation's own main line: not of a subagent, not copied from the conversation it was forked from. */
const isOwn = (record, sessionId) => Boolean(record) && record.isSidechain !== true && !record.forkedFrom && (!record.sessionId || record.sessionId === sessionId);

/** The mode the conversation is in, as far as its records say: the last one they name. A Shift+Tab with no prompt after it is not in them. O(records). */
function lastMode(records, sessionId) {
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i];
    if (isOwn(record, sessionId) && (record.type === 'permission-mode' || record.type === 'user') && typeof record.permissionMode === 'string') return record.permissionMode;
  }
  return undefined;
}

/** The model of the last reply of the main conversation. O(records). */
function lastModel(records, sessionId) {
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i];
    if (!isOwn(record, sessionId) || record.type !== 'assistant' || record.isApiErrorMessage === true) continue;
    const id = record.message && record.message.model;
    if (typeof id === 'string' && id !== '<synthetic>') return id;
  }
  return undefined;
}

/** argv that starts the conversation again in the background under its id and name, with `flags`. */
function restartArgs({ sessionId, name, flags = [] }) {
  return [...model.moveToBackgroundArgs({ sessionId, name }), ...flags];
}

module.exports = { TOKEN_VARIABLE, ALWAYS_HELD, holdsOldLogin, restartPlan, readFlags, flagsNow, lastMode, lastModel, restartArgs };
