'use strict';
// A running session keeps a credential that was taken out of the settings: it follows a new or changed one by itself, never a removed one, and
// `claude respawn` keeps it too (docs/chat-panel/spikes/login-change.md, CLI 2.1.357). Whether a session holds such a login, whether Familiar may start it
// again before the next message, and with which arguments (no `vscode` import).
const model = require('./model');
const { LOGIN_VARIABLES } = require('./login-env');
const { canStopSafely } = require('./tasks');

/** What a job record's `providerEnv.CLAUDE_BG_SESSION_CREDENTIAL` says it was started with, and the variable that gave it. */
const TOKEN_VARIABLE = Object.freeze({ 'env-token': 'ANTHROPIC_AUTH_TOKEN', 'env-key': 'ANTHROPIC_API_KEY', 'env-oauth': 'CLAUDE_CODE_OAUTH_TOKEN' });
/**
 * Removed, these leave the session where it was, whatever its marker says: addresses, providers, the credentials no marker names, and everything that
 * belongs to a login, such as headers that carry the authorization, also when another login is set now (login-env.js).
 */
const ALWAYS_HELD = Object.freeze(LOGIN_VARIABLES.filter((name) => !Object.values(TOKEN_VARIABLE).includes(name)));
/** The launch flags a session keeps over a restart. `--settings` is left out: it can carry the old variables back in. */
const KEPT_WITH_VALUE = Object.freeze(['--model', '--effort', '--permission-mode', '--add-dir', '--agent']);
const KEPT_ALONE = Object.freeze(['--dangerously-skip-permissions', '--allow-dangerously-skip-permissions']);

/**
 * Whether the job still signs in with what the settings no longer hold. `job` is its state record; `removedSince(time)` the credential variables removed
 * from the user settings after `time` (login-state.js). O(names).
 */
function holdsOldLogin(job, removedSince) {
  if (!job || !job.providerEnv) return false;
  const created = Date.parse(job.createdAt);
  const removed = removedSince(Number.isFinite(created) ? created : 0);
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
  if (row && (row.status === 'busy' || row.status === 'waiting' || ['working', 'waiting'].includes(model.stateOf(row)))) return 'later';
  if (held) return 'elsewhere';
  const safe = canStopSafely(row || { state: 'done' }, pending);
  if (!safe.ok) return safe.unknown ? 'unknown' : 'background';
  return sharesFolder === true ? 'restart' : 'worktree';
}

/** The flags of `given` (a job's `respawnFlags`) that are kept, with `current` (`{ model, effort, permissionMode }` of now) in place of what it started with. O(flags). */
function keptFlags(given, current = {}) {
  const flags = [];
  const list = Array.isArray(given) ? given.filter((item) => typeof item === 'string') : [];
  for (let i = 0; i < list.length; i += 1) {
    const [name, joined] = list[i].split(/=(.*)/s);
    if (KEPT_ALONE.includes(name)) flags.push([name]);
    if (!KEPT_WITH_VALUE.includes(name)) continue;
    const value = joined === undefined ? list[i += 1] : joined;
    if (value !== undefined && value !== '' && !value.startsWith('-')) flags.push([name, value]);
  }
  const now = [['--model', current.model], ['--effort', current.effort], ['--permission-mode', current.permissionMode]].filter(([, value]) => typeof value === 'string' && /^[\w.[\]:/-]{1,100}$/.test(value) && !value.startsWith('-'));
  const replaced = new Set(now.map(([name]) => name));
  return [...flags.filter(([name]) => !replaced.has(name)), ...now].flat();
}

/** The mode the conversation is in: the last one its records name. O(records). */
function lastMode(records) {
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const mode = records[i] && records[i].permissionMode;
    if (typeof mode === 'string') return mode;
  }
  return undefined;
}

/** The model of the last reply of the main conversation. O(records). */
function lastModel(records) {
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i];
    if (!record || record.type !== 'assistant' || record.isSidechain === true || record.isApiErrorMessage === true) continue;
    const id = record.message && record.message.model;
    if (typeof id === 'string' && id !== '<synthetic>') return id;
  }
  return undefined;
}

/** argv that starts the conversation again in the background under its id, name and flags. */
function restartArgs({ sessionId, name, job, current }) {
  return [...model.moveToBackgroundArgs({ sessionId, name }), ...keptFlags(job && job.respawnFlags, current)];
}

module.exports = { TOKEN_VARIABLE, ALWAYS_HELD, holdsOldLogin, restartPlan, keptFlags, lastMode, lastModel, restartArgs };
