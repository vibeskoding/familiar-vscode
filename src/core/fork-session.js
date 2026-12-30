'use strict';
// Fork: a copy of a saved conversation under a new session id (no `vscode` import). The CLI makes it, with one local command as the prompt:
//   claude -p --resume <id> --fork-session --setting-sources user --settings <no hooks> --strict-mcp-config --tools "" --output-format json -- "/rename <name>"
// Checked on CLI 2.1.347, 2.1.348 and 2.1.357 (2026-12-30), with a source that is idle, working, stopped, or has no job record:
// - `/rename` runs no turn, and the whole copy is on disk when the command returns. The source's file is not written, its process not touched.
// - The copy keeps the source's permission mode, also when its first message continues it with `--resume <new id> --bg`.
// - The records keep their `uuid`s and get no new `forkedFrom` (forks.js names the source), so the source does not count as replaced. The CLI's own
//   /branch marks them, writes into the source and moves its running job to the copy.
// - `--tools ""` holds for this call only: the copy's next message had its tools again.
// `--fork-session --bg` is not used: without a prompt it saves nothing before the first message; with `/rename` the CLI lists the job as
// `blocked` ("stuck on a startup dialog") after about a minute; it loses the permission mode; and for an unknown id it exits 0 and starts a job that crashes.
// `-p` skips the CLI's own folder trust. So nothing of the folder may run: without the project's settings, hooks and MCP servers a folder with a
// session hook, an MCP server and an `apiKeyHelper` ran none of them (without these three flags it ran all three). A program that the folder's git
// configuration names (fsmonitor) was not run by a fork in the check; `forkEnv` turns it off all the same, as every git call of Familiar does.
const ids = require('./ids');
const model = require('./model');
const { copy } = require('./panel-copy');
const { cleanReason } = require('./side-question');

const NO_HOOKS = JSON.stringify({ disableAllHooks: true });
/** The CLI answers in about 3 s; a very long conversation is read and written once. */
const FORK_TIMEOUT_MS = 120000;

/** The name of a fork of the session titled `title`, on one line; never empty, so `/rename` always has its argument. */
function forkName(title) {
  const clean = model.cleanName(title);
  return clean ? copy('smn.fork.name', { title: clean }) : copy('smn.fork');
}

/** The CLI arguments that copy session `sessionId` under a new id named `name`. Throws for an id that is not a session id. */
function forkArgs(sessionId, name) {
  if (!ids.isSessionId(sessionId)) throw new Error('the session has no valid id');
  return ['-p', '--resume', sessionId, '--fork-session', '--setting-sources', 'user', '--settings', NO_HOOKS, '--strict-mcp-config', '--tools', '', '--output-format', 'json', '--', `/rename ${name}`];
}

/** The environment `env` for the CLI call, with git's fsmonitor off after whatever configuration the environment already carries. O(variables). */
function forkEnv(env) {
  const given = /^\d+$/.test(env.GIT_CONFIG_COUNT || '') ? Number(env.GIT_CONFIG_COUNT) : 0;
  return { ...env, GIT_CONFIG_COUNT: String(given + 1), [`GIT_CONFIG_KEY_${given}`]: 'core.fsmonitor', [`GIT_CONFIG_VALUE_${given}`]: 'false' };
}

/**
 * What the CLI printed for a fork of `sourceId`: `{ ok: true, sessionId }` with the id of the copy, or `{ ok: false, reason }` (empty when it gave none).
 * Only an answer that says `/rename` ran as a command of the CLI itself (`local_command`) counts: otherwise the text went to the model. O(length).
 */
function forkResult(stdout, sourceId) {
  let body;
  try {
    body = JSON.parse(String(stdout));
  } catch {
    return { ok: false, reason: '' };
  }
  if (body === null || typeof body !== 'object') return { ok: false, reason: '' };
  if (body.is_error === true) return { ok: false, reason: cleanReason(typeof body.result === 'string' ? body.result : '') };
  const made = body.local_command === 'rename' && ids.isSessionId(body.session_id) && body.session_id !== sourceId;
  return made ? { ok: true, sessionId: body.session_id } : { ok: false, reason: '' };
}

module.exports = { FORK_TIMEOUT_MS, forkName, forkArgs, forkEnv, forkResult };
