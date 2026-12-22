'use strict';
// The settings that put the approval hook into a session (no `vscode` import). For a session Familiar starts they are a file handed to the
// CLI with `--settings <file>` for that one session; with the owner's consent (src/core/hook-install.js) the same hooks go into the user
// settings, so sessions started elsewhere get cards too. The hooks set no permission mode, so the owner's mode and rules apply as they always do.
const fs = require('fs');
const path = require('path');
const ids = require('./ids');
const spoolAuth = require('./spool-auth');

/** How long a request waits for an answer; the CLI shows its own dialog meanwhile, so a long wait costs the terminal user nothing (E5b, H3). */
const WAIT_SECONDS = 600;
/** Seconds the hook may run beyond its wait before the CLI gives up on it. */
const HOOK_MARGIN_S = 15;
const LOG_ONLY_TIMEOUT_S = 10;
/** Events that only append a metadata line (the panel learns the session's mode, and when a turn or a tool call ended). */
const LOG_EVENTS = Object.freeze(['PostToolUse', 'PostToolUseFailure', 'SessionStart', 'Stop', 'Interrupt', 'PermissionDenied']);
const KEY = /^[A-Za-z0-9_-]{1,64}$/;
const NODE_HOOK = 'familiar-hook.js';
const SH_HOOK = 'familiar-hook.sh';

/**
 * The program and arguments that run the hook file of `event` on `platform`. The blocking PermissionRequest always runs the Node version (it
 * checks the signature of a decision), as the editor's own program (`execPath`) with ELECTRON_RUN_AS_NODE set: through `/usr/bin/env` on
 * POSIX, through the settings env on Windows. Never a bare `node` that the search path could resolve to another program. The log-only events
 * run the small sh version where there is a shell. If the editor's program is gone (the editor was updated), the hook cannot start: a
 * non-blocking error, so the terminal dialog stays. `tail` are the arguments after the file: the event and the spool folder.
 */
function hookCommand(hookDir, event, tail, platform = process.platform, execPath = process.execPath) {
  const file = (name) => path.join(hookDir, name);
  if (platform === 'win32') return { command: execPath, args: [file(NODE_HOOK), event, ...tail] };
  if (event === 'PermissionRequest') return { command: '/usr/bin/env', args: ['ELECTRON_RUN_AS_NODE=1', execPath, file(NODE_HOOK), event, ...tail] };
  return { command: '/bin/sh', args: [file(SH_HOOK), event, ...tail] };
}

/**
 * The hooks object: the blocking PermissionRequest hook and the log-only events, each in the CLI's exec form. The spool folder and the public
 * key that checks a decision are arguments (never the environment, which the session's own shell can read). Throws when a folder is not
 * absolute (a relative path would depend on the session's folder) or the key is missing.
 */
function buildHooks({ spoolDir, hookDir, publicKey, platform = process.platform, execPath = process.execPath, waitSeconds = WAIT_SECONDS }) {
  if (!ids.isAbsolutePath(spoolDir) || !ids.isAbsolutePath(hookDir)) throw new Error('the hook folders must be absolute paths');
  if (!spoolAuth.isPublicKey(publicKey)) throw new Error('the hook needs the public key that checks a decision');
  const entry = (event, tail, timeout) => {
    const { command, args } = hookCommand(hookDir, event, tail, platform, execPath);
    return [{ hooks: [{ type: 'command', command, args, timeout }] }];
  };
  const hooks = { PermissionRequest: entry('PermissionRequest', [spoolDir, publicKey, String(waitSeconds)], waitSeconds + HOOK_MARGIN_S) };
  for (const event of LOG_EVENTS) hooks[event] = entry(event, [spoolDir], LOG_ONLY_TIMEOUT_S);
  return hooks;
}

/**
 * The settings object of one session: the hooks, plus (Windows only) ELECTRON_RUN_AS_NODE in `env`, which makes the editor's program run
 * the Node hook file. Nothing else: no permission mode, no model, nothing of the owner's.
 */
function buildSettings(options) {
  const platform = options.platform || process.platform;
  const settings = { hooks: buildHooks(options) };
  return platform === 'win32' ? { env: { ELECTRON_RUN_AS_NODE: '1' }, ...settings } : settings;
}

/** True when a hook entry of a settings file (`{ hooks: [{ command, args }] }`) runs one of Familiar's hook files. Marks our entries for update and removal. */
function isOurs(group) {
  const list = group && Array.isArray(group.hooks) ? group.hooks : [];
  return list.some((h) => h && Array.isArray(h.args) && h.args.some((a) => typeof a === 'string' && [NODE_HOOK, SH_HOOK].includes(path.basename(a.replace(/\\/g, '/')))));
}

/** Write the settings of session `key` to `<dir>/<key>.json` (mode 0600) and return the path. `key` is a draft or launch id: letters, digits, `_` and `-`. */
function writeSettingsFile({ dir, key, ...options }) {
  if (typeof key !== 'string' || !KEY.test(key)) throw new Error('the settings key must be letters, digits, underscore and dash');
  const settings = buildSettings(options);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${key}.json`);
  fs.writeFileSync(file, `${JSON.stringify(settings, null, 1)}\n`, { mode: 0o600 });
  return file;
}

/** The CLI arguments that apply the settings file to one session. */
const settingsArgs = (file) => ['--settings', file];

module.exports = { WAIT_SECONDS, HOOK_MARGIN_S, LOG_EVENTS, NODE_HOOK, SH_HOOK, hookCommand, buildHooks, buildSettings, isOurs, writeSettingsFile, settingsArgs };
