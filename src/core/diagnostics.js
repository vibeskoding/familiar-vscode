'use strict';
// The text of "Familiar: Copy Diagnostics" (no `vscode` import). It is built from plain values, and every value is checked
// against a closed shape, so a session title, a path, a session id, a job id or a message of the CLI cannot reach the text
// whatever the caller passes. docs/privacy.md lists exactly what the text holds.
const cliversion = require('./cliversion');
const model = require('./model');

/** The one setting whose value is a path: the report only says whether it is set. */
const CLAUDE_PATH_SETTING = 'familiar.claudePath';
const SETTING_KEY = /^familiar\.[A-Za-z][A-Za-z0-9.]{0,60}$/;
const RELEASE_MAJOR_MINOR = /^(\d{1,4})\.(\d{1,4})(?![\d])/;
const VERSION_TEXT = /^[0-9A-Za-z.+-]{1,40}$/;
const LABEL_TEXT = /^[A-Za-z0-9 ._()+-]{1,40}$/;
const HEARTBEAT_STATUS = /^(pending|ok|failed|no-start-key)$/;
const MS_PER_SECOND = 1000;
const UNKNOWN = 'unknown';
const REDACTED = '[not shown]';
const OTHER_VALUE = 'other';
const LOCAL = 'local';
const OTHER_REMOTE = 'other';

/** `value` when it is a string that matches `pattern`, else `fallback`. */
const shaped = (value, pattern, fallback = UNKNOWN) => (typeof value === 'string' && pattern.test(value) ? value : fallback);

/**
 * A setting value as text: a boolean or a finite number as it is; a string only when it is one of the setting's own values
 * (`allowed`, its enum), else `other`, so a word typed into a setting cannot reach the report; anything else is not shown.
 */
function settingText(value, allowed) {
  if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return String(value);
  if (typeof value !== 'string') return REDACTED;
  return Array.isArray(allowed) && allowed.includes(value) ? JSON.stringify(value) : OTHER_VALUE;
}

/** `major.minor` of a kernel or build release (`6.8.0-45-generic` gives `6.8`, `10.0.22631` gives `10.0`); no suffix survives. */
function releaseText(release) {
  const match = typeof release === 'string' ? RELEASE_MAJOR_MINOR.exec(release) : null;
  return match ? `${match[1]}.${match[2]}` : UNKNOWN;
}

/**
 * `[key, value, enum]` of every setting in `properties` (the manifest's `contributes.configuration.properties`), the value read
 * with `read(key)`, except `familiar.claudePath`. Sorted by key. O(k log k) for k settings.
 */
function settingValues(properties, read) {
  return Object.keys(properties || {}).filter((key) => key !== CLAUDE_PATH_SETTING && SETTING_KEY.test(key)).sort()
    .map((key) => [key, read(key), properties[key] && properties[key].enum]);
}

/** `{ <state>: count }` for every state of the model, zero included, over `sessions` (their rows only; nothing else is read). O(n). */
function countByState(sessions) {
  const counts = Object.fromEntries(Object.keys(model.STATES).map((state) => [state, 0]));
  for (const s of sessions) counts[model.stateOf(s)] += 1;
  return counts;
}

/** What the window's heartbeat did last: `ok (3 s ago)`, `failed (3 s ago)`, `pending` ... */
function heartbeatText(heartbeat, now) {
  const status = shaped(heartbeat && heartbeat.status, HEARTBEAT_STATUS);
  const at = heartbeat && heartbeat.at;
  return Number.isFinite(at) ? `${status} (${Math.max(0, Math.round((now - at) / MS_PER_SECOND))} s ago)` : status;
}

/** The two lines about the CLI: its version, and what the probe did. */
function cliLines(probe) {
  if (!probe) return ['Claude Code CLI: not checked yet', 'CLI probe: not finished'];
  if (!probe.ok) return [`Claude Code CLI: ${UNKNOWN}`, `CLI probe: failed (${cliversion.errorClass({ code: probe.code })})`];
  const version = shaped(probe.version, VERSION_TEXT);
  const status = cliversion.isTested(version) ? 'tested' : `not in the tested list: ${cliversion.testedText()}`;
  return [`Claude Code CLI: ${version} (${status})`, 'CLI probe: ok'];
}

/**
 * The report as plain text, one fact per line. `info`: `{ familiar, vscode, appName, platform, arch, osRelease, remote, trusted,
 * officialExtension, probe, settings ([key, value, enum] triples), claudePathSet, counts ({ state: n }), lastErrorClass, heartbeat }`.
 * No input is echoed unchecked. O(settings + states).
 */
function buildReport(info, now = Date.now()) {
  const counts = info.counts || {};
  const states = Object.keys(model.STATES).map((state) => `${state} ${Number.isInteger(counts[state]) && counts[state] >= 0 ? counts[state] : 0}`);
  const settings = (info.settings || []).filter(([key]) => SETTING_KEY.test(key) && key !== CLAUDE_PATH_SETTING)
    .map(([key, value, allowed]) => `  ${key}: ${settingText(value, allowed)}`);
  return [
    'Familiar diagnostics (copied to your clipboard only; nothing was sent anywhere)',
    `Familiar: ${shaped(info.familiar, VERSION_TEXT)}`,
    `Visual Studio Code: ${shaped(info.vscode, VERSION_TEXT)} (${shaped(info.appName, LABEL_TEXT)})`,
    ...cliLines(info.probe),
    `Operating system: ${shaped(info.platform, LABEL_TEXT)} ${releaseText(info.osRelease)} ${shaped(info.arch, LABEL_TEXT)}`,
    `Remote: ${info.remote ? shaped(info.remote, LABEL_TEXT, OTHER_REMOTE) : LOCAL}`,
    `Workspace trust: ${info.trusted ? 'trusted' : 'restricted'}`,
    `Official Claude Code extension: ${info.officialExtension ? 'installed' : 'not installed'}`,
    'Settings:',
    ...settings,
    `  ${CLAUDE_PATH_SETTING}: ${info.claudePathSet ? 'set' : 'unset'}`,
    `Sessions by state: ${states.join(', ')}`,
    `Last CLI error class: ${info.lastErrorClass ? cliversion.errorClass({ code: info.lastErrorClass }) : 'none'}`,
    `Window heartbeat: ${heartbeatText(info.heartbeat, now)}`,
  ].join('\n');
}

/** A version or a short product label, checked against its closed shape, else `unknown`. */
const versionText = (value) => shaped(value, VERSION_TEXT);
const labelText = (value) => shaped(value, LABEL_TEXT);

module.exports = { CLAUDE_PATH_SETTING, buildReport, settingValues, countByState, versionText, labelText, settingText, releaseText, cliLines };
