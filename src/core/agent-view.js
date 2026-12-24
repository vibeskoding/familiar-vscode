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
// 2.1.138 says `error: unknown option '--json'` and `'--bg' is not enabled. If this is unexpected, retry in a moment.`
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
 * file, which Familiar may change on the user's click; `offFile`, turned off by another settings file (local or project scope, or an `env` block),
 * which Familiar never writes; `offManaged`, by managed settings, or by a source Familiar cannot read (an MDM profile, server-managed settings);
 * `offEnv`, by the variable in the environment Visual Studio Code was started in; `old`, a CLI from before agent view; `gated`, a CLI that says it is
 * not enabled yet.
 */
const STATES = Object.freeze({ on: 'on', offUser: 'offUser', offFile: 'offFile', offManaged: 'offManaged', offEnv: 'offEnv', old: 'old', gated: 'gated' });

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

/**
 * Which settings file decides, given `layers` highest first (`[{ scope, file?, json }]`, scope `managed`, `local`, `project` or `user`; `json` the
 * parsed file, undefined when missing or unreadable). The first layer that holds a boolean `disableAgentView` decides, as the CLI orders them
 * (checked 2.1.357: a project `false` over a user `true` keeps agent view on). `{ setting: { scope, file, off } | undefined, envBlock: { scope, file } | undefined }`. O(layers).
 */
function sourcesOf(layers) {
  let setting;
  let envBlock;
  for (const { scope, file, json } of layers || []) {
    if (!isObject(json)) continue;
    if (!setting && typeof json[SETTING] === 'boolean') setting = { scope, file, off: json[SETTING] };
    if (!envBlock && isObject(json.env) && envTurnsOff(json.env[ENV])) envBlock = { scope, file };
  }
  return { setting, envBlock };
}

/**
 * The state for a CLI `reason` (undefined: the listing worked) and the `layers` of the folder the listing ran in. `{ state, file? }`: `file` is the
 * settings file to open for `offFile` (undefined when Familiar does not know it). O(layers).
 */
function decide({ reason, layers }) {
  if (!reason) return { state: STATES.on };
  if (reason === REASONS.old) return { state: STATES.old };
  if (reason === REASONS.gated) return { state: STATES.gated };
  const { setting, envBlock } = sourcesOf(layers);
  if (reason === REASONS.env) return envBlock && envBlock.scope !== 'managed' ? { state: STATES.offFile, file: envBlock.file } : { state: envBlock ? STATES.offManaged : STATES.offEnv };
  if (!setting || !setting.off || setting.scope === 'managed') return { state: STATES.offManaged };
  return setting.scope === 'user' ? { state: STATES.offUser, file: setting.file } : { state: STATES.offFile, file: setting.file };
}

const isOff = (state) => Boolean(state) && state !== STATES.on;
/** Only a switch in the user settings file is Familiar's to change, and only on the user's click. */
const canTurnOn = (state) => state === STATES.offUser;

/** One line per state for notifications and status messages; the views' longer card text lives in package.json (viewsWelcome). */
const WHY = Object.freeze({
  [STATES.offUser]: 'Background sessions are off in your Claude Code settings.',
  [STATES.offFile]: 'A Claude Code settings file turns background sessions off.',
  [STATES.offManaged]: "Your organization's Claude Code settings turn background sessions off.",
  [STATES.offEnv]: `The ${ENV} variable turns background sessions off.`,
  [STATES.old]: `Your Claude Code CLI is older than background sessions (${FIRST_VERSION}).`,
  [STATES.gated]: 'Claude Code says background sessions are not enabled yet.',
});

/** The line that says why `what` cannot run while agent view is off in `state`. */
const refusal = (what, state) => `${what} needs background sessions. ${WHY[state] || WHY[STATES.offManaged]}`;

module.exports = { SETTING, ENV, FIRST_VERSION, REASONS, STATES, WHY, reasonOf, envTurnsOff, sourcesOf, decide, isOff, canTurnOn, refusal };
