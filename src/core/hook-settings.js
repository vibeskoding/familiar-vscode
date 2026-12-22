'use strict';
// The per-session settings file that puts the approval hook into a session Familiar starts (no `vscode` import). The file is handed to
// the CLI with `--settings <file>` for that one session. Familiar never edits the owner's own settings files: sessions started
// elsewhere keep their terminal dialogs, and the panel says so. The file holds only hooks and the two environment variables the hook
// reads; it sets no permission mode, so the owner's mode and rules apply as they always do.
const fs = require('fs');
const path = require('path');
const ids = require('./ids');

const WAIT_SECONDS = 45;
/** Seconds the hook may run beyond its wait before the CLI gives up on it. */
const HOOK_MARGIN_S = 15;
const LOG_ONLY_TIMEOUT_S = 10;
/** Events that only append a metadata line (the panel learns the session's mode, and when a turn or a tool call ended). */
const LOG_EVENTS = Object.freeze(['PostToolUse', 'PostToolUseFailure', 'SessionStart', 'Stop', 'Interrupt', 'PermissionDenied']);
const KEY = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The program and arguments that run the hook on `platform`: sh where there is one. On Windows the program that runs this extension
 * (`execPath`, with ELECTRON_RUN_AS_NODE set in the settings env), never a bare `node` that the search path could resolve to another
 * program. If that file is gone (the editor was updated), the hook cannot start: a non-blocking error, so the terminal dialog stays.
 */
function hookCommand(hookDir, platform = process.platform, execPath = process.execPath) {
  const file = (name) => path.join(hookDir, name);
  return platform === 'win32' ? { command: execPath, args: [file('familiar-hook.js')] } : { command: '/bin/sh', args: [file('familiar-hook.sh')] };
}

/**
 * The settings object: the blocking PermissionRequest hook and the log-only events, each in the CLI's exec form, plus the spool folder
 * in `env`. Throws when a folder is not absolute (a relative path would depend on the session's folder).
 */
function buildSettings({ spoolDir, hookDir, platform = process.platform, execPath = process.execPath, waitSeconds = WAIT_SECONDS }) {
  if (!ids.isAbsolutePath(spoolDir) || !ids.isAbsolutePath(hookDir)) throw new Error('the hook folders must be absolute paths');
  const { command, args } = hookCommand(hookDir, platform, execPath);
  const entry = (event, timeout) => [{ hooks: [{ type: 'command', command, args: [...args, event], timeout }] }];
  const hooks = { PermissionRequest: entry('PermissionRequest', waitSeconds + HOOK_MARGIN_S) };
  for (const event of LOG_EVENTS) hooks[event] = entry(event, LOG_ONLY_TIMEOUT_S);
  const env = { FAMILIAR_SPOOL: spoolDir, FAMILIAR_WAIT: String(waitSeconds), ...(platform === 'win32' ? { ELECTRON_RUN_AS_NODE: '1' } : {}) };
  return { env, hooks };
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

module.exports = { WAIT_SECONDS, LOG_EVENTS, hookCommand, buildSettings, writeSettingsFile, settingsArgs };
