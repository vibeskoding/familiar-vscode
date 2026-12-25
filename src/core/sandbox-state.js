'use strict';
// What the /sandbox view shows and changes (no `vscode` import): the sandbox mode and strict mode in effect from the settings files, where each
// comes from, and the lists the CLI's Config tab shows (sandbox-setup.md, read 2026-12-25). Managed settings and `--settings` can override these
// and are not read here, which the view says. O(files + list entries).
const { redactReport } = require('./redact');
const { atLeast } = require('./cliversion');
const { showHidden } = require('./text');
const { shownExactly, fingerprint } = require('./command-data');

/**
 * The first CLI whose unset `autoAllowBashIfSandboxed` means false (settings-reference.md, read 2026-12-25: "Default: false. Before v2.1.324, the default
 * was true"). For an older or unknown CLI an unset key is read as true, so the view never says commands are asked about when they are not.
 */
const AUTO_OFF_BY_DEFAULT_FROM = Object.freeze([2, 1, 324]);

/** The three modes of the CLI's Mode tab, as `{ enabled, autoAllowBashIfSandboxed }`. */
const MODES = Object.freeze({ auto: { enabled: true, auto: true }, regular: { enabled: true, auto: false }, off: { enabled: false } });
/** Modes that take a limit away or skip prompts: moving into one asks first. */
const WIDER = new Set(['auto', 'off']);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const SHOWN_CHARS = 2000;
/** The strings of a list as the view shows them, each with `exact`: true when the shown text is the text written (nothing masked, marked or cut). */
const strings = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string').map((v) => {
  const shown = redactReport(showHidden(v)).slice(0, SHOWN_CHARS);
  return { value: shown, exact: v.length <= SHOWN_CHARS && shownExactly(v) };
}) : []);

/**
 * The sandbox keys the auto-allow question shows, each with its type (settings-reference.md, read 2026-12-25): the mode and strict-mode switches and
 * the three lists. Any other key (`network.allowUnixSockets`, `allowLocalBinding`, a proxy port, `filesystem.denyRead`, an unknown one) is not shown.
 */
const SHOWN_KEYS = Object.freeze({
  enabled: 'boolean', autoAllowBashIfSandboxed: 'boolean', allowUnsandboxedCommands: 'boolean', excludedCommands: 'strings',
  network: Object.freeze({ allowedDomains: 'strings' }), filesystem: Object.freeze({ allowWrite: 'strings' }),
});
const fits = (value, spec) => {
  if (spec === 'boolean') return typeof value === 'boolean';
  if (spec === 'strings') return Array.isArray(value) && value.every((v) => typeof v === 'string');
  return isObject(value) && Object.entries(value).every(([key, v]) => Object.prototype.hasOwnProperty.call(spec, key) && fits(v, spec[key]));
};
/** Whether every file can be read and its `sandbox` object, if any, holds only keys the question shows, each of its type. O(sandbox size). */
const allShown = (files) => files.every(({ json }) => isObject(json) && (json.sandbox === undefined || fits(json.sandbox, SHOWN_KEYS)));
/** The hash of every file's whole raw `sandbox` object, in reading order, so a question is applied only to the settings it showed. */
const sandboxFingerprint = (files) => fingerprint(JSON.stringify(files.map(({ file, json }) => [file, isObject(json) && json.sandbox !== undefined ? json.sandbox : null])));

/** The value of `key` of the `sandbox` object in the last file that sets it as a boolean (files in user, project, local order), with that file's scope. */
function winner(files, key) {
  let found;
  for (const { scope, json } of files) {
    const box = json && isObject(json.sandbox) ? json.sandbox : undefined;
    if (box && typeof box[key] === 'boolean') found = { value: box[key], scope };
  }
  return found;
}

/**
 * `{ mode, modeFrom, strict, strictFrom, lists }` from the settings files (command-data.js `settingsFiles`) and the CLI's version (for the defaults: sandbox
 * off, auto-allow as AUTO_OFF_BY_DEFAULT_FROM says, retries outside the sandbox allowed): `mode` is `auto`, `regular` or `off`;
 * `strict` is true when retries outside the sandbox are off; `*From` the scope that decides, or undefined for the CLI's default. `lists` holds the
 * excluded commands, allowed hosts and writable folders of every file, each `{ value, exact, scope }`.
 */
function stateOf(files, { cliVersion } = {}) {
  const enabled = winner(files, 'enabled');
  const auto = winner(files, 'autoAllowBashIfSandboxed');
  const retries = winner(files, 'allowUnsandboxedCommands');
  const autoOn = auto ? auto.value : !atLeast(cliVersion, AUTO_OFF_BY_DEFAULT_FROM);
  const mode = enabled && enabled.value ? (autoOn ? 'auto' : 'regular') : 'off';
  const lists = { excluded: [], hosts: [], writable: [] };
  for (const { scope, json } of files) {
    const box = json && isObject(json.sandbox) ? json.sandbox : {};
    for (const item of strings(box.excludedCommands)) lists.excluded.push({ ...item, scope });
    for (const item of strings(isObject(box.network) ? box.network.allowedDomains : undefined)) lists.hosts.push({ ...item, scope });
    for (const item of strings(isObject(box.filesystem) ? box.filesystem.allowWrite : undefined)) lists.writable.push({ ...item, scope });
  }
  return { mode, modeFrom: enabled && enabled.scope, strict: Boolean(retries && retries.value === false), strictFrom: retries && retries.scope, lists };
}

/** The settings change of a mode as `[keys, value]` pairs for the local file. */
function modeKeys(mode) {
  const m = MODES[mode];
  if (!m) return undefined;
  return m.enabled ? [[['sandbox', 'enabled'], true], [['sandbox', 'autoAllowBashIfSandboxed'], m.auto]] : [[['sandbox', 'enabled'], false]];
}

module.exports = { MODES, WIDER, stateOf, modeKeys, allShown, sandboxFingerprint };
