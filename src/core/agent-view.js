'use strict';
// Whether Claude Code's agent view (background sessions and the supervisor that runs them) is available, why not, and who can turn it on
// (no `vscode` import). Familiar runs every chat of its panel as a background session, so this decides what the sidebar and the chat tab offer.
//
// Sources (read 2026-12-25): https://code.claude.com/docs/en/agent-view.md ("Turn off agent view", "`claude agents` lists subagents instead of opening
// agent view", "Version history": introduced in v2.1.139), https://code.claude.com/docs/en/settings-reference.md (`disableAgentView`: any file, the
// environment variable can turn it off but not back on), https://code.claude.com/docs/en/env-vars.md (`CLAUDE_CODE_DISABLE_AGENT_VIEW`) and
// https://code.claude.com/docs/en/settings.md (precedence: managed, then local, project, user). The CLI's own words were checked on 2.1.357 and
// 2.1.138 in a throwaway HOME (2026-12-25): with the setting `'claude agents --json' is disabled by the 'disableAgentView' setting.`, with the
// variable `... is disabled by CLAUDE_CODE_DISABLE_AGENT_VIEW.` (both exit 1, also for `--bg`, `attach`, `logs`, `stop`, `rm`, `respawn`);
// 2.1.138 says `error: unknown option '--json'` and `'--bg' is not enabled. If this is unexpected, retry in a moment.` The CLI follows a linked
// settings file and reads one with a byte order mark; it ignores one that is not plain JSON (comments) and a string "true"; it reads the project
// files of the working folder only, not of a folder above it (2.1.357, 2026-12-25, also checked by QA).
const os = require('os');
const path = require('path');
const claudeSettings = require('./claude-settings');
const safePath = require('./safe-path');
const { isNetworkPath } = require('./path-scan');
const panelTrust = require('./panel-trust');
const compactWindow = require('./compact-window');

const SETTING = 'disableAgentView';
const ENV = 'CLAUDE_CODE_DISABLE_AGENT_VIEW';
/** The first CLI version with agent view (agent-view.md, "Version history"). */
const FIRST_VERSION = '2.1.139';

/** What the CLI's refusal names as the cause. */
const REASONS = Object.freeze({ setting: 'setting', env: 'env', old: 'old', gated: 'gated' });
const PATTERNS = Object.freeze([
  [REASONS.setting, /is disabled by the 'disableAgentView' setting/],
  [REASONS.env, /is disabled by CLAUDE_CODE_DISABLE_AGENT_VIEW/],
  // A CLI from before agent view has no `--json` (or `--all`, `--bg`) on `claude agents`.
  [REASONS.old, /unknown option '--(?:json|all|bg)'/],
  [REASONS.gated, /'[^']{1,40}' is not enabled\. If this is unexpected/],
]);

/**
 * The states the views and the chat tab tell apart (the `familiar.agentView` context key holds one): `on`; `offUser`, turned off in the user settings
 * file, which Familiar may change on the user's click (a plain JSON file it can write safely); `offFile`, turned off by a file Familiar does not
 * write (a project or local file, an `env` block, a user file that is a link out of the Claude Code folder or starts with a byte order mark);
 * `offManaged`, by a managed settings document that says so; `offUnknown`, the CLI names the setting but no file Familiar can read holds it (an MDM
 * profile, server-managed settings, a file it cannot read); `offEnv`, by the variable in the environment Visual Studio Code was started in; `old`, a
 * CLI from before agent view; `gated`, a CLI that says it is not enabled yet.
 */
const STATES = Object.freeze({
  on: 'on', offUser: 'offUser', offFile: 'offFile', offManaged: 'offManaged', offUnknown: 'offUnknown', offEnv: 'offEnv', old: 'old', gated: 'gated',
});

/** The reason in a failed CLI call (an Error whose message is the CLI's stderr, or the text), or undefined when it is another failure. O(n). */
function reasonOf(failure) {
  const text = String(failure && typeof failure === 'object' ? failure.message : failure === undefined || failure === null ? '' : failure);
  const found = PATTERNS.find(([, re]) => re.test(text));
  return found ? found[0] : undefined;
}

/** The values of the variable that turn agent view off, as checked on CLI 2.1.357: `1`, `true`, `yes` do; `0`, `false` and empty do not. Others are not claimed. */
const OFF_VALUES = new Set(['1', 'true', 'yes']);
const envTurnsOff = (value) => typeof value === 'string' && OFF_VALUES.has(value.trim().toLowerCase());

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const BOM = '\ufeff';

/**
 * One settings file as the CLI reads it: a link is followed and a byte order mark dropped; a file that is not plain JSON is ignored. The link is
 * followed only through safe-path.js `realpathNoShare` with the user's own folders `roots`: every component is looked at with `lstat` and
 * `readlink` before anything follows it (chains and loops included, at most 40 links), and a link that leads to a network place outside those
 * folders makes the file unreadable, so no `realpath`, `stat` or `open` ever reaches a share (on Windows that alone sends the user's credentials).
 * The read itself is bounded like every settings read (claude-settings.js `boundedText`: size, a regular file, a time limit). `{ json, link, bom, real }`,
 * `json` undefined when missing, unreachable or unreadable; `link`: the file was reached through a link; `real`: where it is (absent when unreachable). Never throws. O(components + file size).
 */
async function readSettingsFile(file, roots, { fsApi, p = path } = {}) {
  const real = await safePath.realpathNoShare(file, roots, { fsApi, p }).catch(() => undefined);
  if (!real) return { json: undefined, link: false, bom: false };
  const link = real !== p.resolve(file);
  try {
    const text = await claudeSettings.boundedText(real);
    const bom = text.startsWith(BOM);
    const json = JSON.parse(bom ? text.slice(BOM.length) : text);
    return { json: isObject(json) ? json : undefined, link, bom, real };
  } catch {
    return { json: undefined, link, bom: false, real };
  }
}

/**
 * The project files of working folder `cwd` that may be read, built from where `cwd` really is: nothing for a folder written as a network path; else
 * `cwd` is resolved with `realpathNoShare` against `roots` (the open workspace folder that holds it, and the home folder; never `cwd` itself, so a
 * `cwd` that is a link to a share is not gone to), it must still lie inside a root once both are resolved (panel-trust.js `rootTrusted`), and the two
 * candidates under the resolved folder pass `filesWithin` before anything else touches them. `[[scope, file]]`. O(roots + components).
 */
async function projectFiles(cwd, roots, { fsApi, p = path, platform = p === path.win32 ? 'win32' : process.platform } = {}) {
  if (!cwd || !roots.length || isNetworkPath(cwd)) return [];
  const realpath = (abs, trusted) => safePath.realpathNoShare(abs, trusted, { fsApi, p });
  if (!await panelTrust.rootTrusted(cwd, roots, { platform, realpath })) return [];
  const real = await realpath(cwd, roots).catch(() => undefined);
  if (!real) return [];
  const named = [['local', p.join(real, '.claude', 'settings.local.json')], ['project', p.join(real, '.claude', 'settings.json')]];
  const kept = new Set(await safePath.filesWithin(named.map(([, file]) => file), roots, { fsApi, p }).catch(() => []));
  return named.filter(([, file]) => kept.has(file));
}

/**
 * The layers the CLI reads in working folder `cwd`, highest first: the managed documents of `managedDir`, then `cwd`'s `.claude/settings.local.json`
 * and `.claude/settings.json` (only when the caller gives `roots`, the trusted folders that hold `cwd`; see `projectFiles`), then the user file of
 * `configDir`, which may follow links within `configDir` and `home` (a `~/dotfiles` link keeps working). A project file that is the user file itself
 * (the home folder as `cwd`) is left out. Each `{ scope, file, json, link, bom, writable }`; `writable` (user file only): Familiar's safe writer can
 * change it in place (no byte order mark, not a link out of the Claude Code folder). `fsApi`, `p` are test seams for the project files. Reads only.
 * O(files x components).
 */
async function readLayers({ configDir, cwd, roots = [], managedDir, home = os.homedir(), fsApi, p }) {
  const user = path.join(configDir, 'settings.json');
  const [managed, own, userRead] = await Promise.all([
    compactWindow.managedDocs(managedDir).catch(() => []),
    projectFiles(cwd, roots, { fsApi, p }),
    readSettingsFile(user, [configDir, home]),
  ]);
  const project = await Promise.all(own.map(async ([scope, file]) => ({ scope, file, ...await readSettingsFile(file, roots, { fsApi, p }) })));
  // Asked only of a file that was reached: `targetOf` follows the same links, which realpathNoShare has just checked.
  const writable = userRead.json !== undefined && !userRead.bom && Boolean(await claudeSettings.targetOf(user, configDir));
  const layers = [...project.filter((l) => !userRead.real || l.real !== userRead.real), { scope: 'user', file: user, ...userRead, writable }];
  // A later managed document wins over an earlier one, so the last is looked at first.
  return [...managed.slice().reverse().map((json) => ({ scope: 'managed', json })), ...layers.map(({ real, ...l }) => l)];
}

/**
 * Which settings file decides, given `layers` highest first. The first layer that holds a boolean `disableAgentView` decides, as the CLI orders
 * them (checked 2.1.357: a project `false` over a user `true` keeps agent view on). `{ setting: { scope, file, off, writable } | undefined, envBlock:
 * { scope, file } | undefined }`. O(layers).
 */
function sourcesOf(layers) {
  let setting;
  let envBlock;
  for (const { scope, file, json, writable } of layers || []) {
    if (!isObject(json)) continue;
    if (!setting && typeof json[SETTING] === 'boolean') setting = { scope, file, off: json[SETTING], writable: writable === true };
    if (!envBlock && isObject(json.env) && envTurnsOff(json.env[ENV])) envBlock = { scope, file };
  }
  return { setting, envBlock };
}

/** The state a file that decides `off` stands for: the user's own writable file can be turned on; managed is the administrator's; any other is to open. */
function stateOfSetting(setting) {
  if (setting.scope === 'managed') return { state: STATES.offManaged };
  if (setting.scope === 'user' && setting.writable) return { state: STATES.offUser, file: setting.file };
  return { state: STATES.offFile, file: setting.file };
}

/**
 * The state for a CLI `reason` (undefined: the listing worked) and the `layers` of the folder the listing ran in. `{ state, file? }`: `file` is the
 * settings file to open (undefined when Familiar does not know it). "Managed" needs a managed document that says so; else the source is unknown. O(layers).
 */
function decide({ reason, layers }) {
  if (!reason) return { state: STATES.on };
  if (reason === REASONS.old) return { state: STATES.old };
  if (reason === REASONS.gated) return { state: STATES.gated };
  const { setting, envBlock } = sourcesOf(layers);
  if (reason === REASONS.env) {
    if (!envBlock) return { state: STATES.offEnv };
    return envBlock.scope === 'managed' ? { state: STATES.offManaged } : { state: STATES.offFile, file: envBlock.file };
  }
  return setting && setting.off ? stateOfSetting(setting) : { state: STATES.offUnknown };
}

/**
 * The state in working folder `cwd` from its own `layers` (readLayers with that `cwd`) and the `global` state of the home folder listing. Only a
 * project or local file of `cwd` changes the answer: `true` there turns agent view off in that folder; `false` there turns it back on over a user
 * `true` (only then: an environment variable or managed settings still win). Anything else is the global state. O(layers).
 */
function decideFolder({ layers, global }) {
  const { setting, envBlock } = sourcesOf(layers);
  if (envBlock && (envBlock.scope === 'local' || envBlock.scope === 'project')) return { state: STATES.offFile, file: envBlock.file };
  if (!setting || (setting.scope !== 'local' && setting.scope !== 'project')) return global;
  if (setting.off) return { state: STATES.offFile, file: setting.file };
  return global.state === STATES.offUser ? { state: STATES.on } : global;
}

const isOff = (state) => Boolean(state) && state !== STATES.on;
/** Only a switch in the user settings file is Familiar's to change, and only on the user's click. */
const canTurnOn = (state) => state === STATES.offUser;

/** One line per state for notifications and status messages; the cards' text lives in package.json (viewsWelcome). */
const WHY = Object.freeze({
  [STATES.offUser]: 'Agent view is off in your Claude Code user settings.',
  [STATES.offFile]: 'A Claude Code settings file turns agent view off.',
  [STATES.offManaged]: "Your organization's managed settings turn agent view off.",
  [STATES.offUnknown]: 'Claude Code says agent view is off, but Familiar cannot find the setting.',
  [STATES.offEnv]: `The ${ENV} variable turns agent view off.`,
  [STATES.old]: `Your Claude Code CLI is older than agent view (${FIRST_VERSION}).`,
  [STATES.gated]: 'Claude Code says agent view is not enabled yet.',
});

/** The line that says why `what` cannot run while agent view is off in `state`. */
const refusal = (what, state) => `${what} needs Claude Code's agent view. ${WHY[state] || WHY[STATES.offUnknown]}`;

module.exports = {
  SETTING, ENV, FIRST_VERSION, REASONS, STATES, WHY, reasonOf, envTurnsOff, readSettingsFile, projectFiles, readLayers, sourcesOf, decide, decideFolder, isOff, canTurnOn, refusal,
};
