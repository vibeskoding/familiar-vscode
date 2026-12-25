'use strict';
// The options the /config view changes (no `vscode` import): the `key=value` form of the CLI's `/config` command, which checks the value and saves it
// where its own menu saves it (commands.md and settings.md, read 2026-12-25). The keys and values are those `/config --help` printed on CLI 2.1.357,
// run against an empty, separate config folder. Left out: `model`, `permissionMode` and `switchModelsOnFlag` (the panel has its own pickers and mode
// menu for them) and `language` (free text). `setting` names the settings or global config key that holds the value where the docs say which one, so
// the view can show the value in effect; `where` is the file that holds it. O(1) per lookup.

const BOOL = Object.freeze(['true', 'false']);
const OPTIONS = Object.freeze([
  { key: 'autoCompact', values: BOOL, setting: 'autoCompactEnabled', where: 'settings' },
  { key: 'autoConnectIde', values: BOOL, setting: 'autoConnectIde', where: 'global' },
  { key: 'autoScroll', values: BOOL },
  { key: 'checkpoints', values: BOOL },
  { key: 'copyFullResponse', values: BOOL, setting: 'copyFullResponse', where: 'global' },
  { key: 'copyOnSelect', values: BOOL, setting: 'copyOnSelect', where: 'global' },
  { key: 'defaultToAgentsView', values: BOOL, setting: 'defaultToAgentsView', where: 'global' },
  { key: 'editor', values: Object.freeze(['normal', 'vim']), setting: 'editorMode', where: 'settings' },
  { key: 'externalEditorContext', values: BOOL, setting: 'externalEditorContext', where: 'global' },
  { key: 'gitignore', values: BOOL, setting: 'respectGitignore', where: 'settings' },
  { key: 'idleCompaction', values: BOOL },
  { key: 'leftArrowOpensAgents', values: BOOL, setting: 'leftArrowOpensAgents', where: 'global' },
  { key: 'notifChannel', values: Object.freeze(['auto', 'iterm2', 'terminal_bell', 'iterm2_with_bell', 'kitty', 'ghostty', 'notifications_disabled']) },
  { key: 'outputStyle', values: Object.freeze(['default', 'Proactive', 'Concise', 'Explanatory', 'Learning']), setting: 'outputStyle', where: 'settings' },
  { key: 'prStatus', values: BOOL, setting: 'prStatusFooterEnabled', where: 'global' },
  { key: 'progressBar', values: BOOL, setting: 'terminalProgressBarEnabled', where: 'settings' },
  { key: 'recap', values: BOOL },
  { key: 'reduceMotion', values: BOOL, setting: 'prefersReducedMotion', where: 'settings' },
  { key: 'theme', values: Object.freeze(['auto', 'dark', 'light', 'light-daltonized', 'dark-daltonized', 'light-ansi', 'dark-ansi']), setting: 'theme', where: 'settings' },
  { key: 'thinking', values: BOOL, setting: 'alwaysThinkingEnabled', where: 'settings' },
  { key: 'timeFormat', values: Object.freeze(['auto', '12-hour', '24-hour', '24-hour-utc']) },
  { key: 'tips', values: BOOL, setting: 'spinnerTipsEnabled', where: 'settings' },
  { key: 'turnDuration', values: BOOL, setting: 'showTurnDuration', where: 'settings' },
  { key: 'useAutoModeDuringPlan', values: BOOL, setting: 'useAutoModeDuringPlan', where: 'settings' },
  { key: 'verbose', values: BOOL, setting: 'verbose', where: 'settings' },
  { key: 'workflowKeywordTriggerEnabled', values: BOOL },
  { key: 'workflowSizeGuideline', values: Object.freeze(['unrestricted', 'small', 'medium', 'large']) },
  { key: 'workflows', values: BOOL },
  { key: 'worktreeBaseRef', values: Object.freeze(['fresh', 'head']) },
].map(Object.freeze));

/**
 * `key=value` pairs that ask first: they let more run without a question (auto mode in plan mode, workflows that run scripts) or take a safety net
 * away (checkpoints, which rewind restores files from).
 */
const WIDENING = new Set(['useAutoModeDuringPlan=true', 'workflows=true', 'workflowKeywordTriggerEnabled=true', 'checkpoints=false']);

const BY_KEY = new Map(OPTIONS.map((o) => [o.key, o]));

/** The command line for `key` and `value`, or undefined when the pair is not one of the table's: nothing else is ever typed. */
function lineOf(key, value) {
  const option = BY_KEY.get(key);
  return option && option.values.includes(value) ? `config ${key}=${value}` : undefined;
}

/**
 * The value in effect of each option the docs tie to a key, from the settings files (later over earlier: user, project, local) and the CLI's state
 * file (`global`): `(option) => { value, scope } | undefined`, `value` as `/config` writes it.
 */
function valuesOf(files, globalConfig) {
  const fromFiles = new Map();
  for (const { scope, json } of files) if (json) for (const o of OPTIONS) if (o.where === 'settings' && json[o.setting] !== undefined) fromFiles.set(o.key, { raw: json[o.setting], scope });
  return (o) => {
    const found = o.where === 'global' ? (globalConfig && globalConfig[o.setting] !== undefined ? { raw: globalConfig[o.setting], scope: 'global' } : undefined) : fromFiles.get(o.key);
    if (!found) return undefined;
    const value = typeof found.raw === 'boolean' ? String(found.raw) : found.raw;
    return o.values.includes(value) ? { value, scope: found.scope } : undefined;
  };
}

module.exports = { OPTIONS, WIDENING, lineOf, valuesOf };
