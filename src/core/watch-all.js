'use strict';
// "Watch all sessions" (no `vscode` import; E5b B6, owner decision D1): the approval hook in the USER-level settings of the CLI, so a permission
// request of any session on this computer can reach a Familiar card. Never a project's settings. The caller has the user's consent; this module only
// changes the one settings file of `configDir`, through the rules of claude-settings.js (links, bounds, atomic replace, parse refusal):
//   - our entries are recognised by the hook program they run in Familiar's storage, so a hook of the user's is kept, even one with the same file name;
//   - a copy of the old bytes goes to Familiar's storage (0600) before every change;
//   - removing gives back the original bytes when nothing else changed since, else takes out only our entries.
// Complexity: O(size of the settings file) per call, bounded by claude-settings MAX_BYTES.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const claudeSettings = require('./claude-settings');
const hookSettings = require('./hook-settings');
const programSafety = require('./program-safety');
const { TERMINAL_ACK_MS } = require('./approval-plugin');

/** The settings file under `configDir`. */
const settingsFile = (configDir) => path.join(configDir, 'settings.json');
/** The hook programs of Familiar in another editor or profile: its storage folder name, then hook/bin. */
const OTHER_INSTALL = /[/\\]vibeskoding\.familiar[/\\]hook[/\\]bin$/;
const PROGRAMS = Object.freeze([hookSettings.NODE_HOOK, hookSettings.SH_HOOK]);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

/**
 * The hooks to install. `ackMs`: the hook of a session that no tab can show (a script, `claude -p`) gives up after a moment instead of holding it for
 * minutes. `guarded`: it ends quietly when Familiar's files are gone. Options as for `hookSettings.buildHooks`.
 */
const buildHooks = (options) => hookSettings.buildHooks({ ...options, ackMs: TERMINAL_ACK_MS, guarded: true });

/** True when a single hook object runs one of Familiar's programs from `hookDir`, or from Familiar's storage of another editor. */
function isOursHook(hook, hookDir) {
  if (!isObject(hook) || !Array.isArray(hook.args)) return false;
  return hook.args.some((arg) => typeof arg === 'string' && PROGRAMS.includes(path.basename(arg)) && (path.dirname(arg) === hookDir || OTHER_INSTALL.test(path.dirname(arg))));
}

/** The settings object of `text` (empty or no text: `{}`), or undefined for text that is not a JSON object with the documented `hooks` shape. */
function parse(text) {
  let value;
  try {
    value = text && text.trim() ? JSON.parse(text.replace(/^﻿/, '')) : {};
  } catch {
    return undefined;
  }
  if (!isObject(value)) return undefined;
  if (value.hooks !== undefined && (!isObject(value.hooks) || !Object.values(value.hooks).every(Array.isArray))) return undefined;
  return value;
}

/** The groups of one event split into what is ours and what stays; a group of the user's that also held ours keeps the rest. */
function split(groups, hookDir) {
  const ours = [];
  const kept = [];
  for (const group of groups) {
    const hooks = isObject(group) && Array.isArray(group.hooks) ? group.hooks : [];
    const mine = hooks.filter((hook) => isOursHook(hook, hookDir));
    if (!mine.length) {
      kept.push(group);
      continue;
    }
    ours.push({ ...group, hooks: mine });
    if (mine.length < hooks.length) kept.push({ ...group, hooks: hooks.filter((hook) => !mine.includes(hook)) });
  }
  return { ours, kept };
}

/** Our entries by event, as `buildHooks` shapes them. */
function oursOf(value, hookDir) {
  const out = {};
  for (const [event, groups] of Object.entries(value.hooks || {})) {
    const { ours } = split(groups, hookDir);
    if (ours.length) out[event] = ours;
  }
  return out;
}

/** `value` without our entries, then with `add` appended. An event or `hooks` object goes only when removing ours is what emptied it. */
function merge(value, hookDir, add = {}) {
  const hooks = { ...(value.hooks || {}) };
  let removed = false;
  for (const [event, groups] of Object.entries(hooks)) {
    const { ours, kept } = split(groups, hookDir);
    if (!ours.length) continue;
    removed = true;
    if (kept.length) hooks[event] = kept;
    else delete hooks[event];
  }
  for (const [event, groups] of Object.entries(add)) hooks[event] = [...(hooks[event] || []), ...groups];
  const next = { ...value, hooks };
  if (!Object.keys(hooks).length && (removed || value.hooks === undefined)) delete next.hooks;
  return next;
}

/** `value` as text in the style (indent, line ends, final newline) of `text`. */
function render(value, text) {
  const eol = text && text.includes('\r\n') ? '\r\n' : '\n';
  const body = JSON.stringify(value, null, text === undefined ? 2 : claudeSettings.indentOf(text)).replace(/\n/g, eol);
  return text === undefined || !text.trim() || text.endsWith('\n') ? `${body}${eol}` : body;
}

/** How many copies of the settings are kept (they can hold tokens), besides the one a byte-for-byte removal needs. */
const KEPT_BACKUPS = 5;
const BACKUP_NAME = /^settings-[0-9TZ-]+-[0-9a-f]{6}\.json$/;

const recordFile = (storageDir) => path.join(storageDir, 'hook', 'watch-all.json');
const backupDirOf = (storageDir) => path.join(storageDir, 'hook', 'backups');

async function readRecord(storageDir) {
  try {
    const value = JSON.parse(await claudeSettings.boundedText(recordFile(storageDir)));
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** True when a change made by this editor is still on record. */
const installedHere = async (storageDir) => Boolean(await readRecord(storageDir));

/** Save `text` as a new file in the backup folder (0600 in 0700: settings can hold tokens), never over an existing one. */
const saver = (storageDir, now) => async (text) => {
  const dir = backupDirOf(storageDir);
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `settings-${new Date(now()).toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}.json`);
  await fs.promises.writeFile(file, text, { mode: 0o600, flag: 'wx' });
  return file;
};

/** What one of our hooks runs: the editor's program (the argument after ELECTRON_RUN_AS_NODE) and Familiar's hook script. */
const runsOf = (hook) => [hook.args.includes('ELECTRON_RUN_AS_NODE=1') ? hook.args[hook.args.indexOf('ELECTRON_RUN_AS_NODE=1') + 1] : undefined,
  hook.args.find((arg) => typeof arg === 'string' && PROGRAMS.includes(path.basename(arg)))];

/** Every file our entries run, once each. O(entries). */
const programsOf = (ours) => [...new Set(Object.values(ours).flat().flatMap((group) => group.hooks).flatMap(runsOf))]
  .filter((file) => typeof file === 'string' && path.isAbsolute(file));

/** The first risk of the programs, or undefined. */
async function riskyProgram(programs, risk) {
  for (const program of programs) {
    const found = await risk(program);
    if (found) return found;
  }
  return undefined;
}

/** Remove all but the newest KEPT_BACKUPS copies; `needed` (the original a removal gives back) stays. Names sort by time. O(n log n), n = files in the folder. */
async function prune(storageDir, needed) {
  const dir = backupDirOf(storageDir);
  const names = await fs.promises.readdir(dir).catch(() => []);
  const old = names.filter((name) => BACKUP_NAME.test(name)).sort().slice(0, -KEPT_BACKUPS).map((name) => path.join(dir, name));
  await Promise.all(old.filter((file) => file !== needed).map((file) => fs.promises.rm(file, { force: true }).catch(() => undefined)));
}

/**
 * How the settings stand: `on` (exactly `hooks` are there), `off` (none of ours), `stale` (ours, but not these: another editor version, key or
 * folder, or `hooks` unknown), `unsafe` (ours run a program someone else could replace; program-safety.js), `disabled` (`disableAllHooks`), `link` or `unreadable` (nothing can be changed). Reads only.
 */
async function inspect({ configDir, hookDir, hooks, risk = programSafety.programRisk }) {
  let value;
  try {
    const file = await claudeSettings.targetOf(settingsFile(configDir), configDir);
    if (!file) return 'link';
    value = parse(await claudeSettings.boundedText(file));
  } catch (err) {
    return err.code === 'ENOENT' ? 'off' : 'unreadable';
  }
  if (!value) return 'unreadable';
  const ours = oursOf(value, hookDir);
  if (!Object.keys(ours).length) return 'off';
  if (await riskyProgram(programsOf(ours), risk)) return 'unsafe';
  if (value.disableAllHooks === true) return 'disabled';
  const same = hooks && Object.keys({ ...ours, ...hooks }).every((event) => JSON.stringify(ours[event]) === JSON.stringify(hooks[event]));
  // A link whose program is gone watches nothing.
  const present = same && await Promise.all(programsOf(ours).map((program) => fs.promises.access(program))).then(() => true, () => false);
  return present ? 'on' : 'stale';
}

/** Put `hooks` into the user settings. Resolves `{ ok, changed, backup, file }` or `{ ok: false, reason: 'parse' | 'link' | 'changed' | 'write' | 'program', risk }`. */
async function install({ configDir, hookDir, hooks, storageDir, now = Date.now, risk = programSafety.programRisk }) {
  const unsafe = await riskyProgram(programsOf(hooks), risk);
  if (unsafe) return { ok: false, reason: 'program', risk: unsafe };
  const record = await readRecord(storageDir);
  let before;
  let out;
  const result = await claudeSettings.rewrite({
    configDir,
    backup: saver(storageDir, now),
    change: (text) => {
      const value = parse(text);
      if (!value) return { reason: 'parse' };
      before = text;
      const next = render(merge(value, hookDir, hooks), text);
      out = next === text ? undefined : next;
      return { out };
    },
  });
  if (!result.ok || !result.changed) return result;
  // The original to give back later: the file before our first entry, kept across a refresh only while nobody else edited it.
  const fresh = !Object.keys(oursOf(parse(before), hookDir)).length;
  const carried = !fresh && record && record.file === result.file && record.written === sha(before) ? record : undefined;
  const origin = fresh ? { created: before === undefined, original: result.backup } : { created: Boolean(carried && carried.created), original: carried && carried.original };
  await fs.promises.mkdir(path.dirname(recordFile(storageDir)), { recursive: true, mode: 0o700 });
  await fs.promises.writeFile(recordFile(storageDir), JSON.stringify({ file: result.file, written: sha(out), ...origin }), { mode: 0o600 });
  await prune(storageDir, origin.original);
  return result;
}

/** Take our entries out of the user settings and nothing else. Same result shape as `install`. */
async function uninstall({ configDir, hookDir, storageDir, now = Date.now }) {
  const record = await readRecord(storageDir);
  const original = record && record.original ? await claudeSettings.boundedText(record.original).catch(() => undefined) : undefined;
  const result = await claudeSettings.rewrite({
    configDir,
    backup: saver(storageDir, now),
    change: (text, file) => {
      const value = parse(text);
      if (!value) return { reason: 'parse' };
      if (!Object.keys(oursOf(value, hookDir)).length) return { out: undefined };
      const untouched = record && record.file === file && record.written === sha(text);
      if (untouched && record.created) return { out: null };
      const old = untouched ? parse(original) : undefined;
      if (old && original !== undefined && !Object.keys(oursOf(old, hookDir)).length) return { out: original };
      const next = merge(value, hookDir);
      return { out: record && record.created && !Object.keys(next).length ? null : render(next, text) };
    },
  });
  if (result.ok) {
    await fs.promises.rm(recordFile(storageDir), { force: true });
    await prune(storageDir);
  }
  return result;
}

module.exports = { settingsFile, backupDirOf, buildHooks, isOursHook, installedHere, KEPT_BACKUPS, inspect, install, uninstall };
