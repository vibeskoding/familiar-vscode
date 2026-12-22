'use strict';
// Install the approval hook into the owner's user settings, only with the owner's consent (no `vscode` import; E5b B6, owner decision O-4).
// With the hook in the user settings every session of the machine (started in a terminal, by another panel, or by Familiar) gets approval
// cards, running or new. This module only edits the one settings file it is handed; it never looks for a home folder itself, so a test or a
// caller names the file explicitly. Safety rules, each with a test:
//   - dry run first: `plan` returns the exact change as text and writes nothing;
//   - a backup of the original bytes before every write, restorable byte for byte;
//   - our entries are recognised by the hook file they run (`isOurs`), so install is idempotent and uninstall removes only them; an entry of the
//     owner's, even in the same event or the same group, is kept;
//   - a file that is not a JSON object, or whose `hooks` shape is not the documented one, is refused and never overwritten;
//   - the write is atomic (a temporary file and a rename) and is refused when the file changed while we worked; a link is followed, not replaced;
//   - the file keeps its indentation, line endings, key order and mode.
// Complexity: O(size of the settings file) per call (parse, render, a prefix and suffix diff); memory the same.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ids = require('./ids');
const hookSettings = require('./hook-settings');

const DEFAULT_INDENT = '  ';
const DIFF_CONTEXT = 3;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const refuse = (code, message) => Object.assign(new Error(message), { code });

/** True when a single hook object (`{ type, command, args }`) runs one of Familiar's hook files. */
const isOursHook = (hook) => hookSettings.isOurs({ hooks: [hook] });

/** What identifies one version of the file without a second read: size, modification time and inode. */
const stampOf = (st) => `${st.size}:${st.mtimeMs}:${st.ino}`;

/**
 * The settings file as it is: `{ exists, real, text, value, indent, eol, finalNewline, mode, stamp }`. A missing file is `{}` with no text. A
 * link is followed: `real` is the file that is written. Rejects with `code: 'invalid'` when the text is not a JSON object.
 */
async function readSettings(file) {
  if (!ids.isAbsolutePath(file)) throw refuse('invalid', 'the settings file must be an absolute path');
  let real;
  try {
    real = await fs.promises.realpath(file);
  } catch (e) {
    if (e && e.code === 'ENOENT') return { exists: false, real: file, text: '', value: {}, indent: DEFAULT_INDENT, eol: '\n', finalNewline: true, mode: 0o600, stamp: undefined };
    throw e;
  }
  const st = await fs.promises.stat(real);
  if (!st.isFile()) throw refuse('invalid', 'the settings path is not a file');
  const text = (await fs.promises.readFile(real, 'utf8')).replace(/^﻿/, '');
  let value;
  try {
    value = text.trim() ? JSON.parse(text) : {};
  } catch {
    throw refuse('invalid', 'the settings file is not valid JSON; it was left as it is');
  }
  if (!isObject(value)) throw refuse('invalid', 'the settings file is not a JSON object; it was left as it is');
  const indent = /^\{\r?\n([ \t]+)"/.exec(text);
  return { exists: true, real, text, value, indent: indent ? indent[1] : DEFAULT_INDENT, eol: text.includes('\r\n') ? '\r\n' : '\n', finalNewline: !text || text.endsWith('\n'), mode: st.mode & 0o777, stamp: stampOf(st) };
}

/** The file's text for `value` in the style of the file it came from. */
function render(value, { indent, eol, finalNewline }) {
  const body = JSON.stringify(value, null, indent).replace(/\n/g, eol);
  return finalNewline ? `${body}${eol}` : body;
}

/** `value.hooks` as an object of arrays, or rejects with `invalid` when it has a shape we would have to guess at. */
function hooksOf(value) {
  if (value.hooks === undefined) return {};
  if (!isObject(value.hooks)) throw refuse('invalid', 'the "hooks" setting is not an object; it was left as it is');
  for (const [event, groups] of Object.entries(value.hooks)) {
    if (!Array.isArray(groups)) throw refuse('invalid', `the "hooks.${event}" setting is not a list; it was left as it is`);
  }
  return value.hooks;
}

/** `groups` without our hooks: a hook of the owner's stays, even in a group that also held ours; a group left empty goes. */
function stripOurs(groups) {
  const out = [];
  for (const group of groups) {
    if (!isObject(group) || !Array.isArray(group.hooks)) {
      out.push(group);
      continue;
    }
    const kept = group.hooks.filter((hook) => !isOursHook(hook));
    if (kept.length === group.hooks.length) out.push(group);
    else if (kept.length) out.push({ ...group, hooks: kept });
  }
  return out;
}

/** The events whose list holds one of our hooks. */
const eventsWithOurs = (hooks) => Object.entries(hooks).filter(([, groups]) => groups.some((g) => isObject(g) && Array.isArray(g.hooks) && g.hooks.some(isOursHook))).map(([event]) => event);

/**
 * `value` with our hooks replaced by `ours` (an object of event to list of groups, as `hookSettings.buildHooks` returns) or, when `ours` is
 * undefined, removed. Pure: returns a new value and the events that were `added` and `removed`.
 */
function withHooks(value, ours) {
  const next = JSON.parse(JSON.stringify(value));
  const hooks = hooksOf(next);
  const removed = eventsWithOurs(hooks);
  for (const event of Object.keys(hooks)) {
    const left = stripOurs(hooks[event]);
    if (left.length) hooks[event] = left;
    else delete hooks[event];
  }
  const added = [];
  for (const [event, groups] of Object.entries(ours || {})) {
    hooks[event] = [...(hooks[event] || []), ...groups];
    added.push(event);
  }
  if (Object.keys(hooks).length) next.hooks = hooks;
  else delete next.hooks;
  return { value: next, added, removed };
}

/** A line diff of two texts, trimmed to the lines that changed with `DIFF_CONTEXT` lines around them. O(lines). */
function lineDiff(before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  if (head === a.length && head === b.length) return '';
  const from = Math.max(0, head - DIFF_CONTEXT);
  const out = [];
  for (let i = from; i < head; i += 1) out.push(`  ${a[i]}`);
  for (let i = head; i < a.length - tail; i += 1) out.push(`- ${a[i]}`);
  for (let i = head; i < b.length - tail; i += 1) out.push(`+ ${b[i]}`);
  for (let i = a.length - tail; i < Math.min(a.length, a.length - tail + DIFF_CONTEXT); i += 1) out.push(`  ${a[i]}`);
  return out.join('\n');
}

/**
 * The dry run: what installing `hooks` (or, with none, removing ours) would do to `file`, writing nothing. Resolves
 * `{ file, exists, changed, added, removed, diff, after }`; `diff` is the exact text change.
 */
async function plan({ file, hooks }) {
  const current = await readSettings(file);
  const merged = withHooks(current.value, hooks);
  const after = render(merged.value, current);
  const same = current.exists ? after === current.text.replace(/^﻿/, '') : false;
  return { file: current.real, exists: current.exists, changed: !same && (current.exists || Object.keys(merged.value).length > 0), added: merged.added, removed: merged.removed, diff: lineDiff(current.text, after), after };
}

/** Write the original bytes of `file` to `<backupDir>/settings-<time>.json` (mode 0600), never over an existing file. Resolves the path. */
async function backup({ real, backupDir, now }) {
  await fs.promises.mkdir(backupDir, { recursive: true, mode: 0o700 });
  const stamp = new Date(now()).toISOString().replace(/[:.]/g, '-');
  const target = path.join(backupDir, `settings-${stamp}-${crypto.randomBytes(3).toString('hex')}.json`);
  await fs.promises.copyFile(real, target, fs.constants.COPYFILE_EXCL);
  await fs.promises.chmod(target, 0o600);
  return target;
}

/** Replace `real` with `text` atomically, keeping its mode, unless it changed since `stamp` was read. */
async function writeAtomic({ real, text, mode, stamp }) {
  const tmp = path.join(path.dirname(real), `.${path.basename(real)}.familiar-${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`);
  await fs.promises.writeFile(tmp, text, { mode, flag: 'wx' });
  try {
    const now = await fs.promises.stat(real).then(stampOf, () => undefined);
    if (now !== stamp) throw refuse('changed', 'the settings file changed while it was being edited; nothing was written, try again');
    await fs.promises.rename(tmp, real);
  } catch (e) {
    await fs.promises.unlink(tmp).catch(() => {});
    throw e;
  }
}

/** Apply `hooks` (or their removal) to `file`: backup, then the atomic write. Resolves `{ changed, backup, added, removed }`. */
async function apply({ file, hooks, backupDir, now = Date.now }) {
  const current = await readSettings(file);
  const merged = withHooks(current.value, hooks);
  const text = render(merged.value, current);
  const unchanged = current.exists ? text === current.text.replace(/^﻿/, '') : Object.keys(merged.value).length === 0;
  if (unchanged) return { changed: false, backup: undefined, added: merged.added, removed: merged.removed };
  const saved = current.exists ? await backup({ real: current.real, backupDir, now }) : undefined;
  await fs.promises.mkdir(path.dirname(current.real), { recursive: true, mode: 0o700 });
  await writeAtomic({ real: current.real, text, mode: current.mode, stamp: current.stamp });
  return { changed: true, backup: saved, added: merged.added, removed: merged.removed };
}

/** Install `hooks` (see `hookSettings.buildHooks`): idempotent, replaces an earlier Familiar entry, keeps everything else. */
const install = ({ file, hooks, backupDir, now }) => {
  if (!isObject(hooks) || !Object.keys(hooks).length) return Promise.reject(refuse('invalid', 'there are no hooks to install'));
  return apply({ file, hooks, backupDir, now });
};

/** Remove Familiar's hooks from `file` and nothing else. */
const uninstall = ({ file, backupDir, now }) => apply({ file, hooks: undefined, backupDir, now });

/** Put a backup back over `file`, byte for byte (the backup is first saved as one more backup, so a restore can be undone). */
async function restore({ file, from, backupDir, now = Date.now }) {
  const bytes = await fs.promises.readFile(from);
  const current = await readSettings(file).catch(() => undefined);
  const saved = current && current.exists ? await backup({ real: current.real, backupDir, now }) : undefined;
  const target = current ? current.real : file;
  await fs.promises.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  await writeAtomic({ real: target, text: bytes, mode: current ? current.mode : 0o600, stamp: current ? current.stamp : undefined });
  return { backup: saved };
}

/** True when every absolute path a hook of ours runs or reads exists (the editor's program, the hook file, the spool folder). */
async function filesExist(groups) {
  for (const group of groups) {
    for (const hook of group.hooks || []) {
      if (!isOursHook(hook)) continue;
      for (const arg of [hook.command, ...(hook.args || [])]) {
        if (typeof arg === 'string' && path.isAbsolute(arg) && !(await fs.promises.access(arg).then(() => true, () => false))) return false;
      }
    }
  }
  return true;
}

/**
 * Compare what is installed with `hooks`, the hooks Familiar would install now. Resolves `{ state, problems }`: `absent` (none of ours),
 * `current` (every event holds exactly the wanted entry and its files exist), `stale` (ours are there but differ: another editor
 * version, key or folder, or a file is gone) or `invalid` (the settings file cannot be read as JSON; nothing is changed).
 */
async function drift({ file, hooks }) {
  let current;
  try {
    current = await readSettings(file);
  } catch (e) {
    if (e && e.code === 'invalid') return { state: 'invalid', problems: [e.message] };
    throw e;
  }
  let existing;
  try {
    existing = hooksOf(current.value);
  } catch (e) {
    return { state: 'invalid', problems: [e.message] };
  }
  const events = eventsWithOurs(existing);
  if (!events.length) return { state: 'absent', problems: [] };
  const problems = [];
  for (const event of Object.keys(hooks)) {
    const ours = (existing[event] || []).map((g) => ({ ...g, hooks: (g.hooks || []).filter(isOursHook) })).filter((g) => g.hooks.length);
    if (JSON.stringify(ours) !== JSON.stringify(hooks[event])) problems.push(`${event}: the entry differs from the one this version installs`);
  }
  for (const event of events) if (!hooks[event]) problems.push(`${event}: an entry this version no longer installs`);
  for (const event of events) if (!(await filesExist(existing[event]))) problems.push(`${event}: a program or file it runs is gone`);
  return { state: problems.length ? 'stale' : 'current', problems };
}

module.exports = { readSettings, withHooks, lineDiff, plan, install, uninstall, restore, drift, isOursHook };
