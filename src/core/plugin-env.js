'use strict';
// The value of the environment variable that makes Claude Code CLI sessions started in an editor terminal load Familiar's approval plugin
// (no `vscode` import). The CLI reads `CLAUDE_CODE_PLUGIN_DIRS` like `--plugin-dir` (CLI 2.1.280 and later, read 2026-12-22:
// https://code.claude.com/docs/en/env-vars): a list of plugin folders joined by the platform's path delimiter; a relative entry is skipped.
// The editor concatenates what an extension prepends with the terminal's own value and adds no delimiter, so the value ends with one.
const nodePath = require('path');
const ids = require('./ids');

const VARIABLE = 'CLAUDE_CODE_PLUGIN_DIRS';
/** The first CLI version that reads the variable (owner decision O-4c, 2026-12-22): an older CLI gets no cards from the terminal route. */
const MIN_CLI_VERSION = '2.1.280';
const CONTROL = /[\u0000-\u001f\u007f]/;

/** The delimiter of a list of paths on `platform`: `;` on Windows, `:` elsewhere. */
const delimiterOf = (platform = process.platform) => (platform === 'win32' ? ';' : ':');

/**
 * The text to prepend to `CLAUDE_CODE_PLUGIN_DIRS`: the absolute plugin folder and one delimiter. The shapes `<dir>:` and
 * `<dir>:<the user's folders>` both load (observed on CLI 2.1.348, spike hook-in-extension E3). Throws for a folder that is relative, holds a
 * control character or holds the delimiter (it would split into two entries).
 */
function pluginValue(dir, platform = process.platform) {
  const flavour = platform === 'win32' ? nodePath.win32 : nodePath.posix;
  if (!ids.isAbsolutePath(dir, flavour)) throw new Error('the plugin folder must be an absolute path');
  const delimiter = delimiterOf(platform);
  if (dir.includes(delimiter) || CONTROL.test(dir)) throw new Error('the plugin folder cannot be put into a path list');
  return `${dir}${delimiter}`;
}

const numbersOf = (version) => {
  const found = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})(?:[-+\s]|$)/.exec(String(version === undefined || version === null ? '' : version).trim());
  return found ? found.slice(1, 4).map(Number) : undefined;
};

/**
 * `supported`, `unsupported` or `unknown` for the CLI `version` against MIN_CLI_VERSION. An unreadable version is `unknown`: the hook stays
 * fail-open, so the route may be tried; the caller shows its note only for `unsupported`.
 */
function cliSupport(version) {
  const now = numbersOf(version);
  if (!now) return 'unknown';
  const min = numbersOf(MIN_CLI_VERSION);
  for (let i = 0; i < 3; i += 1) if (now[i] !== min[i]) return now[i] > min[i] ? 'supported' : 'unsupported';
  return 'supported';
}

module.exports = { VARIABLE, MIN_CLI_VERSION, delimiterOf, pluginValue, cliSupport };
