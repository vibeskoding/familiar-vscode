'use strict';
// The settings that put the approval hook into a session (no `vscode` import). For a session Familiar starts they are a file handed to the
// CLI with `--settings <file>` for that one session. The hooks set no permission mode, so the owner's mode and rules apply as they always do.
// Nothing here reads or writes the owner's own settings files.
const fs = require('fs');
const path = require('path');
const ids = require('./ids');
const spoolAuth = require('./spool-auth');

/** How long a request waits for an answer; the CLI shows its own dialog meanwhile, so a long wait costs the terminal user nothing (E5b, H3). */
const WAIT_SECONDS = 600;
/** Seconds the hook may run beyond its wait before the CLI gives up on it. */
const HOOK_MARGIN_S = 15;
const LOG_ONLY_TIMEOUT_S = 10;
/** The hook program's own patience while no window listens (media/hook/familiar-hook.js DEFAULT_PATIENCE_S); passed on only to reach the argument after it. */
const PATIENCE_SECONDS = 600;
/** Events that only append a metadata line (the panel learns the session's mode, and when a turn or a tool call ended). */
const LOG_EVENTS = Object.freeze(['PostToolUse', 'PostToolUseFailure', 'SessionStart', 'Stop', 'Interrupt', 'PermissionDenied']);
const KEY = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * The guard of a hook that lives in the user's own settings: it may outlive Familiar (uninstalled, storage removed, editor updated). `sh` exits 2
 * for a script it cannot open and an exit code of 2 blocks some events (a `Stop` hook), so a missing program or file must end with 0 and no
 * output. `$0` is a name, then the program and its arguments; `exec` keeps one process, so the CLI's signals reach the hook.
 */
/** A shell test of the file in `$<n>`: it can be read and belongs to this user or root, and not everyone can write it (a file someone else put there is never run). */
const trusted = (n) => `[ -r "$${n}" ] && [ -n "$(command -p find -L "$${n}" -prune \\( -user 0 -o -user "$(command -p id -u)" \\) ! -perm -002 2>/dev/null)" ]`;
const SH_GUARD = `${trusted(1)} || exit 0; exec /bin/sh "$@"`;
// A program named by a link (hook-program.js) is read once: the path that is checked is the path that runs.
const FOLLOW = `[ ! -L "$2" ] || { p=$(command -p readlink "$2") && a=$1 && shift 2 && set -- "$a" "$p" "$@"; } || exit 0; `;
const NODE_GUARD = `${FOLLOW}[ -x "$2" ] && ${trusted(2)} && ${trusted(3)} || exit 0; exec /usr/bin/env "$@"`;
const NODE_HOOK = 'familiar-hook.js';
const SH_HOOK = 'familiar-hook.sh';

/**
 * The program and arguments that run the hook file of `event` on `platform`. The blocking PermissionRequest always runs the Node version (it
 * checks the signature of a decision), as the editor's own program (`execPath`) with ELECTRON_RUN_AS_NODE set for that one process through
 * `/usr/bin/env`: never in the session's environment, never a bare `node` that the search path could resolve to another program. The
 * log-only events run the small sh version. If the editor's program is gone (the editor was updated), the hook cannot start: a non-blocking
 * error, so the terminal dialog stays. `tail` are the arguments after the file: the event and the spool folder.
 *
 * Windows: not supported. A command hook has no environment of its own (https://code.claude.com/docs/en/hooks, read 2026-12-22), so the
 * editor could only run as Node through a session-wide variable, which would make every editor started from the agent's shell run as Node, or
 * through cmd.exe with quoting that cannot be verified here. The call throws; the session keeps its terminal dialog and the key route.
 */
function hookCommand(hookDir, event, tail, platform = process.platform, execPath = process.execPath, guarded = false) {
  const file = (name) => path.join(hookDir, name);
  if (platform === 'win32') throw new Error('the approval hook is not available on Windows');
  const node = event === 'PermissionRequest';
  const args = node ? ['ELECTRON_RUN_AS_NODE=1', execPath, file(NODE_HOOK), event, ...tail] : [file(SH_HOOK), event, ...tail];
  if (guarded) return { command: '/bin/sh', args: ['-c', node ? NODE_GUARD : SH_GUARD, 'familiar', ...args] };
  return { command: node ? '/usr/bin/env' : '/bin/sh', args };
}

/**
 * The hooks object: the blocking PermissionRequest hook and the log-only events, each in the CLI's exec form. The spool folder and the public
 * key that checks a decision are arguments (never the environment, which the session's own shell can read). Throws when a folder is not
 * absolute (a relative path would depend on the session's folder) or the key is missing.
 */
function buildHooks({ spoolDir, hookDir, publicKey, platform = process.platform, execPath = process.execPath, waitSeconds = WAIT_SECONDS, ackMs, guarded = false }) {
  if (!ids.isAbsolutePath(spoolDir) || !ids.isAbsolutePath(hookDir)) throw new Error('the hook folders must be absolute paths');
  if (!spoolAuth.isPublicKey(publicKey)) throw new Error('the hook needs the public key that checks a decision');
  const entry = (event, tail, timeout) => {
    const { command, args } = hookCommand(hookDir, event, tail, platform, execPath, guarded);
    return [{ hooks: [{ type: 'command', command, args, timeout }] }];
  };
  if (ackMs !== undefined && !(Number.isInteger(ackMs) && ackMs > 0 && ackMs <= 999999)) throw new Error('the acknowledgement bound must be a whole number of milliseconds');
  // With `ackMs` the hook falls open when no window acknowledges its request within that time (see approval-plugin.js); without it the hook waits for a window that returns.
  const permission = [spoolDir, publicKey, String(waitSeconds), ...(ackMs === undefined ? [] : [String(PATIENCE_SECONDS), String(ackMs)])];
  const hooks = { PermissionRequest: entry('PermissionRequest', permission, waitSeconds + HOOK_MARGIN_S) };
  for (const event of LOG_EVENTS) hooks[event] = entry(event, [spoolDir], LOG_ONLY_TIMEOUT_S);
  return hooks;
}

/** The settings object of one session: the hooks and nothing else: no environment, no permission mode, no model, nothing of the owner's. */
function buildSettings(options) {
  return { hooks: buildHooks(options) };
}

/** True when a hook entry of a settings file (`{ hooks: [{ command, args }] }`) runs one of Familiar's hook files. Marks our entries for update and removal. */
function isOurs(group) {
  const list = group && Array.isArray(group.hooks) ? group.hooks : [];
  return list.some((h) => h && Array.isArray(h.args) && h.args.some((a) => typeof a === 'string' && [NODE_HOOK, SH_HOOK].includes(path.basename(a.replace(/\\/g, '/')))));
}

/** Write the settings of session `key` to `<dir>/<key>.json` (mode 0600) and resolve the path. `key` is a draft or launch id: letters, digits, `_` and `-`. */
async function writeSettingsFile({ dir, key, ...options }) {
  if (typeof key !== 'string' || !KEY.test(key)) throw new Error('the settings key must be letters, digits, underscore and dash');
  const settings = buildSettings(options);
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${key}.json`);
  await fs.promises.writeFile(file, `${JSON.stringify(settings, null, 1)}\n`, { mode: 0o600 });
  return file;
}

/** The CLI arguments that apply the settings file to one session. */
const settingsArgs = (file) => ['--settings', file];

module.exports = { PATIENCE_SECONDS, WAIT_SECONDS, HOOK_MARGIN_S, LOG_EVENTS, NODE_HOOK, SH_HOOK, hookCommand, buildHooks, buildSettings, isOurs, writeSettingsFile, settingsArgs };
