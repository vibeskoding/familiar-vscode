'use strict';
// How Familiar talks about the claude CLI: friendly failures, input cleaning for argv, workspace trust.
const fs = require('fs');
const os = require('os');
const vscode = require('vscode');
const notify = require('./notify');
const { cliversion, host, ids, model, text } = require('../core');

const INSTALL_GUIDE_URL = 'https://code.claude.com/docs/en/setup';
const MS_PER_SECOND = 1000;
const MISSING_TEXT = 'Claude Code CLI not found. Install Claude Code or set familiar.claudePath.';
const OPEN_SETTINGS = 'Open Settings';
const INSTALL_GUIDE = 'Install Guide';
const MANAGE_TRUST = 'Manage Trust';

/**
 * A session name safe to hand to the CLI: core's `cleanName` (one line, no control or bidi characters, at most 200
 * characters) without leading dashes, so it can never be read as an option; it is still only ever passed as the value
 * of `--name` or after `--`.
 */
function cliName(name) {
  return model.cleanName(name).replace(/^[-\s]+/, '');
}

/** Seconds `host.run` waits for the CLI before it gives up. */
const cliTimeoutSeconds = () => Math.round(host.EXEC_TIMEOUT_MS / MS_PER_SECOND);

/** True when `err` means the claude program is not installed (or not where the setting says). */
const isMissing = (err) => host.isMissingProgram(err);

/** True when the CLI was started but did not answer in time. */
const isTimeout = (err) => Boolean(err) && err.code === 'ETIMEDOUT';

/** One line for a CLI failure: friendly for a missing or slow CLI, else the error's first line with tokens redacted. */
function cliMessage(err) {
  if (isMissing(err)) return MISSING_TEXT;
  if (isTimeout(err)) return `claude did not answer within ${cliTimeoutSeconds()} s`;
  return text.sanitizeError(err);
}

/** Row text for a failed `what` call: friendly for a missing or slow CLI, else `what failed: <message>`. */
const failureText = (err, what) => (isMissing(err) || isTimeout(err) ? cliMessage(err) : `${what} failed: ${cliMessage(err)}`);

/** Working directory for a CLI call that must not depend on a workspace folder (global listings). */
const globalCwd = () => os.homedir();

/** Working directory of a job command (`stop`, `rm`, ...), which names its job by id: `cwd`, or the home folder when it is gone. */
const jobCwd = (cwd) => (cwd !== undefined && host.isDirectorySync(cwd) ? cwd : globalCwd());

/**
 * A program path from a setting: empty means "use the default lookup" (undefined); anything else must be an absolute
 * path to an existing file, or the call fails with ENOENT (never a relative or PATH-searched name from a setting).
 * `exists(file)` is a test and caching seam (the editor passes a memory lookup so no call touches the disk).
 */
function programFromSetting(value, settingId, { exists = fs.existsSync } = {}) {
  const configured = String(value === undefined || value === null ? '' : value).trim();
  if (!configured) return undefined;
  if (ids.isAbsolutePath(configured) && exists(configured)) return configured;
  const err = new Error(`${settingId} must be an absolute path to an existing file`);
  err.code = 'ENOENT';
  throw err;
}

/** Tell once per window session when the CLI is missing; every row and message then uses the same text. */
class CliHealth {
  constructor(life) {
    this.life = life;
    this.told = false;
    /** The class (a code such as `ENOENT`, never a message) of the last failed CLI call; undefined while none failed. */
    this.lastErrorClass = undefined;
  }

  /** Record the outcome of a CLI call: `err` undefined = it worked. Returns the friendly message, if any. */
  observe(err) {
    if (err) this.lastErrorClass = cliversion.errorClass(err);
    if (isMissing(err)) this.tellOnce();
    return err ? cliMessage(err) : undefined;
  }

  tellOnce() {
    if (this.told) return;
    this.told = true;
    this.tell();
  }

  /** The missing-CLI notification with its two buttons, shown every time (for a user action that just failed). */
  tell() {
    notify.error(MISSING_TEXT, OPEN_SETTINGS, INSTALL_GUIDE).then((choice) => {
      if (this.life.disposed) return;
      if (choice === OPEN_SETTINGS) vscode.commands.executeCommand('workbench.action.openSettings', 'familiar.claudePath');
      if (choice === INSTALL_GUIDE) vscode.env.openExternal(vscode.Uri.parse(INSTALL_GUIDE_URL));
    });
  }
}

/** True in a trusted workspace; false in Restricted Mode. */
const isTrusted = () => vscode.workspace.isTrusted !== false;

/** Explain Restricted Mode for `what` and offer the trust dialog; always returns false. */
function explainRestricted(what) {
  notify.info(
    `${what} starts the claude CLI in a workspace folder, which Restricted Mode does not allow. Trust this workspace to use it.`,
    MANAGE_TRUST,
  ).then((choice) => {
    if (choice === MANAGE_TRUST) vscode.commands.executeCommand('workbench.trust.manage');
  });
  return false;
}

/** True when allowed to start the CLI or a terminal; otherwise explains why and returns false. */
const requireTrust = (what) => isTrusted() || explainRestricted(what);

module.exports = {
  INSTALL_GUIDE_URL, MISSING_TEXT, OPEN_SETTINGS, INSTALL_GUIDE,
  cliName, cliMessage, failureText, programFromSetting, isMissing, isTimeout, globalCwd, jobCwd, CliHealth, isTrusted, requireTrust,
};
