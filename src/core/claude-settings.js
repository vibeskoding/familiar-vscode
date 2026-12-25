'use strict';
// The CLI's own settings files, for the two menu switches that live in them (no `vscode` import): `switchModelsOnFlag` (the menu row "Switch models
// when a message is flagged") and `ultracode`. Documented at https://code.claude.com/docs/en/model-config.md and settings-reference.md (read
// 2026-12-22). The CLI watches its settings files and applies an edit to a running session, so writing the key is the whole action. Only the user
// file is written, one key, with every other key kept; a file that is not plain JSON is never rewritten (comments would be lost).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { filesWithin } = require('./safe-path');

const FILE = 'settings.json';
const LOCAL_FILE = 'settings.local.json';
const FILE_MODE = 0o600;
const isBoolean = (value) => typeof value === 'boolean';
/** The cache lifetimes the CLI accepts for `promptCacheTtl` (the footer clock's lifetime choice); it ignores any other value. */
const CACHE_TTLS = Object.freeze(['5m', '1h']);
const isCacheTtl = (value) => CACHE_TTLS.includes(value);
/** The keys the panel reads, each with the test of the values it accepts. `ultracode` is read only (the CLI writes it); nothing else is ever touched. */
const VALID = Object.freeze({ switchModelsOnFlag: isBoolean, ultracode: isBoolean, promptCacheTtl: isCacheTtl });
const READ_KEYS = Object.freeze(Object.keys(VALID));
/**
 * The keys a caller writes: the menu switch, the lifetime of the cache clock, `disableAgentView`, which only the sidebar card's Turn On writes,
 * on the user's click, and only to `false` (src/vscode/agent-view.js; settings-reference.md, read 2026-12-25), and `autoCompactEnabled`, which only
 * the context popover's Turn On and Turn Off write, on the user's click, as the CLI's `/config` toggle does (compact-switch.js). Neither is read here.
 */
const WRITABLE = Object.freeze({ switchModelsOnFlag: isBoolean, promptCacheTtl: isCacheTtl, disableAgentView: (value) => value === false, autoCompactEnabled: isBoolean });
const WRITE_KEYS = Object.freeze(Object.keys(WRITABLE));
/** The most a settings file may hold: a real one is a few KB; a bigger file (or a device) is unreadable, never parsed. A bound against memory exhaustion, not a product limit. */
const MAX_BYTES = 1024 * 1024;
/** A file that does not deliver its bytes (a pipe nobody writes to, a stalled mount) is given up after this long. */
const READ_TIMEOUT_MS = 3000;
const NOFOLLOW = fs.constants.O_NOFOLLOW || 0;
const NONBLOCK = fs.constants.O_NONBLOCK || 0;

/**
 * The text of a settings file, read through one handle, or a rejection: opened with O_NOFOLLOW and O_NONBLOCK (a link, or a pipe, never blocks or is followed; on a
 * platform without them a link is refused by `lstat` first), it must be a regular file (`fstat` on the handle, so nothing can be swapped in after the check), at most
 * MAX_BYTES (at most MAX_BYTES + 1 bytes are read; more is refused, never parsed), within READ_TIMEOUT_MS. Async only. O(MAX_BYTES).
 */
async function boundedText(file, { maxBytes = MAX_BYTES, timeoutMs = READ_TIMEOUT_MS } = {}) {
  if (!NOFOLLOW) {
    const st = await fs.promises.lstat(file);
    if (st.isSymbolicLink()) throw Object.assign(new Error('a link'), { code: 'ELINK' });
  }
  const handle = await fs.promises.open(file, fs.constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  let timer;
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw Object.assign(new Error('not a regular file'), { code: 'ENOTFILE' });
    if (st.size > maxBytes) throw Object.assign(new Error('too big'), { code: 'ETOOBIG' });
    const buffer = Buffer.alloc(Math.min(maxBytes + 1, st.size + 1));
    const reading = (async () => {
      let total = 0;
      for (;;) {
        if (total === buffer.length) throw Object.assign(new Error('too big'), { code: 'ETOOBIG' });
        const { bytesRead } = await handle.read(buffer, total, buffer.length - total, null);
        if (bytesRead === 0) return total;
        total += bytesRead;
      }
    })();
    const timeout = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('timed out'), { code: 'ETIMEOUT' })), timeoutMs);
      if (timer.unref) timer.unref();
    });
    const total = await Promise.race([reading, timeout]);
    return buffer.toString('utf8', 0, total);
  } finally {
    clearTimeout(timer);
    await handle.close().catch(() => undefined);
  }
}

/** The settings object of `file`, or undefined for a file that is missing, unreadable, too big, not a regular file, not JSON or not an object (one quiet line to `log` for the odd ones). */
async function readJson(file, log) {
  try {
    const value = JSON.parse(await boundedText(file));
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
  } catch (err) {
    if (err.code !== 'ENOENT' && log) log(`settings: ${path.basename(file)} ignored (${err.code || 'not JSON'})`);
    return undefined;
  }
}

/**
 * The boolean value of each key in READ_KEYS, or absent when no file sets it: the user file (a link into the config folder is a deliberate layout and is followed;
 * any other link is not), then the project files of `cwd` (`.claude/settings.json`, `.claude/settings.local.json`) over it, as the CLI orders them. Project files are read
 * only when `trusted` is true (the folder is in a trusted workspace; decision 24) and never through a link. Every file is read with the bounds of `boundedText`. Never throws. O(files).
 */
async function read({ configDir, cwd, trusted = false, log }) {
  const out = {};
  const user = await targetOf(path.join(configDir, FILE), configDir);
  const files = user ? [user] : [];
  // A `.claude` folder can be a link to a network share, which the reader's own refusal of a linked file does not see.
  if (cwd && trusted === true) files.push(...await filesWithin([path.join(cwd, '.claude', FILE), path.join(cwd, '.claude', LOCAL_FILE)], [cwd, os.homedir()]));
  for (const file of files) {
    const json = await readJson(file, log);
    if (json) for (const key of READ_KEYS) if (VALID[key](json[key])) out[key] = json[key];
  }
  return out;
}

const BACKUP_SUFFIX = '.familiar-bak';
const DEFAULT_INDENT = '  ';
const NOOP = () => undefined;

/** The indent of the first indented line of `text` (spaces or a tab), the default for an empty file, or none (0) for a one-line file. */
function indentOf(text) {
  const found = /^([ \t]+)"/m.exec(text);
  if (found) return found[1];
  return text.trim() && !text.trim().includes('\n') ? 0 : DEFAULT_INDENT;
}

/**
 * The file to write for `file`: `file` itself, or, when it is a symbolic link, the real file it points to, but only when that lies inside `configDir`
 * (a link into the CLI's own folder is a deliberate layout; one to anywhere else is not ours to write through). `undefined` when it must be refused.
 */
async function targetOf(file, configDir) {
  const link = await fs.promises.lstat(file).then((st) => st.isSymbolicLink(), () => false);
  if (!link) return file;
  const [real, root] = await Promise.all([fs.promises.realpath(file).catch(() => undefined), fs.promises.realpath(configDir).catch(() => undefined)]);
  return real && root && (real === root || real.startsWith(root + path.sep)) ? real : undefined;
}

/** Copy `file` to `file.familiar-bak` once: an existing backup is never touched. */
async function backupOnce(file) {
  await fs.promises.copyFile(file, file + BACKUP_SUFFIX, fs.constants.COPYFILE_EXCL).catch((err) => {
    if (err.code !== 'EEXIST') throw err;
  });
}

/** Whether `file` still holds `expected` (`undefined`: it did not exist). A file that cannot be read counts as changed. */
async function unchanged(file, expected) {
  const now = await boundedText(file).catch((err) => (err.code === 'ENOENT' ? undefined : null));
  return now !== null && now === expected;
}

/** Windows refuses a rename over a file that another process has open at that moment (a reader, a scanner): these pass when it closes. */
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
/** The waits between the tries of one rename, about 0.6 s in all. */
const RENAME_WAITS_MS = [10, 20, 40, 80, 160, 320];

/** Rename `temp` over `file` while it still holds `expected`, trying again while it is busy. False when it changed meanwhile. O(tries). */
async function renameOver(temp, file, expected) {
  for (let i = 0; ; i += 1) {
    if (!await unchanged(file, expected)) return false;
    try {
      await fs.promises.rename(temp, file);
      return true;
    } catch (err) {
      if (!BUSY.has(err.code) || i >= RENAME_WAITS_MS.length) throw err;
      await new Promise((resolve) => setTimeout(resolve, RENAME_WAITS_MS[i]));
    }
  }
}

/**
 * Write `text` to `file` atomically: a temporary file in the same folder with the mode of the file, flushed to disk, then renamed over it. Another process (a
 * second window, the CLI) may have written since `expected` was read, so the file is compared again after the flush, immediately before the rename, which
 * leaves only that read and the rename in the race window. Resolves false, with the file left alone, when it changed.
 */
async function replace(file, text, mode, expected) {
  const temp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`;
  const handle = await fs.promises.open(temp, 'wx', mode);
  try {
    await handle.writeFile(text);
    await handle.sync();
    await handle.chmod(mode);
  } catch (err) {
    await handle.close().catch(NOOP);
    await fs.promises.rm(temp, { force: true }).catch(NOOP);
    throw err;
  }
  await handle.close();
  try {
    if (!await renameOver(temp, file, expected)) {
      await fs.promises.rm(temp, { force: true });
      return false;
    }
  } catch (err) {
    await fs.promises.rm(temp, { force: true }).catch(NOOP);
    throw err;
  }
  // Make the rename itself durable; a platform that cannot open a folder skips it.
  const dir = await fs.promises.open(path.dirname(file), 'r').catch(() => undefined);
  if (dir) await dir.sync().catch(NOOP).finally(() => dir.close().catch(NOOP));
  return true;
}

/**
 * `text` with `key` set to `value`, every other byte kept (numbers, escapes, key order, comments' absence): an existing top-level boolean is replaced in place when its
 * name appears once in the text; a missing key is added after the last member, with the indent, line ends and final newline of the file. Undefined when that cannot be done
 * safely (the name appears more than once), and the file is then left alone. `json` is the parsed `text` (an empty object for an empty file). O(text).
 */
function splice(text, key, value, json) {
  const crlf = typeof text === 'string' && text.includes('\r\n');
  const nl = crlf ? '\r\n' : '\n';
  const literal = JSON.stringify(value);
  if (text === undefined || !text.trim()) return `{${nl}${DEFAULT_INDENT}"${key}": ${literal}${nl}}${nl}`;
  if (key in json) {
    const pattern = new RegExp(`("${key}"\\s*:\\s*)(true|false|"(?:[^"\\\\]|\\\\.)*")`, 'g');
    const found = text.match(pattern) || [];
    return found.length === 1 ? text.replace(pattern, `$1${literal}`) : undefined;
  }
  const close = text.lastIndexOf('}');
  let last = close - 1;
  while (last >= 0 && /\s/.test(text[last])) last -= 1;
  if (close < 0 || last < 0) return undefined;
  const indent = indentOf(text);
  const member = indent === 0 ? `"${key}":${literal}` : `"${key}": ${literal}`;
  const comma = text[last] === '{' ? '' : ',';
  const head = text.slice(0, last + 1);
  const tail = text.slice(last + 1);
  if (indent === 0) return `${head}${comma}${member}${tail}`;
  return `${head}${comma}${nl}${indent}${member}${/^\s*\n/.test(tail) || /^\s*\r\n/.test(tail) ? tail : nl + tail}`;
}

/**
 * Set `key` to `value` in the user settings file. Resolves `{ ok: true, changed }` (`changed: false`: the file already held the value, nothing was
 * written), or `{ ok: false, reason }` with `key` (not one the panel may write), `parse` (the file exists and is not plain JSON: it is not repaired),
 * `link` (a symbolic link to somewhere outside the config folder), `changed` (another writer changed the file on every try) or `write`. Every other key of the file stays, in its order, with its indent, line
 * ends and final newline; the first write copies the file to `settings.json.familiar-bak` (an existing backup is never replaced); the mode of the file is
 * kept (0600 for a file made here). Atomic; async fs only; nothing of the file is logged. O(file size).
 */
/** Whether `out` parses to `before` with only `key` set to `value` (the key at its old place, or last when new): nothing else moved, and no nested key of the same name was touched. */
function onlyKeyChanged(out, before, key, value) {
  try {
    return JSON.stringify(JSON.parse(out)) === JSON.stringify({ ...before, [key]: value });
  } catch {
    return false;
  }
}

/** The tries of one write when the file changes under it (about 3: a second writer rarely lands three times in a row). */
const MAX_TRIES = 3;

async function writeNow(options) {
  let result;
  for (let i = 0; i < MAX_TRIES; i += 1) {
    result = await writeOnce(options);
    if (result.reason !== 'changed') return result;
  }
  return result;
}

async function writeOnce({ configDir, key, value }) {
  if (!WRITE_KEYS.includes(key) || !WRITABLE[key](value)) return { ok: false, reason: 'key' };
  const file = await targetOf(path.join(configDir, FILE), configDir);
  if (!file) return { ok: false, reason: 'link' };
  let text;
  let mode = FILE_MODE;
  try {
    text = await boundedText(file);
    mode = (await fs.promises.stat(file)).mode & 0o777;
  } catch (err) {
    if (err.code === 'ETOOBIG' || err.code === 'ENOTFILE') return { ok: false, reason: 'parse' };
    if (err.code !== 'ENOENT') return { ok: false, reason: 'write' };
  }
  let json = {};
  if (text !== undefined && text.trim()) {
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, reason: 'parse' };
    }
    if (json === null || typeof json !== 'object' || Array.isArray(json)) return { ok: false, reason: 'parse' };
  }
  if (json[key] === value) return { ok: true, changed: false };
  const out = splice(text, key, value, json);
  if (out === undefined || !onlyKeyChanged(out, json, key, value)) return { ok: false, reason: 'parse' };
  try {
    await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    if (text !== undefined) await backupOnce(file);
    // When the file is no longer what was read, nothing is written and the caller tries again.
    return await replace(file, out, mode, text) ? { ok: true, changed: true } : { ok: false, reason: 'changed' };
  } catch {
    return { ok: false, reason: 'write' };
  }
}

/** One write at a time per settings file in this process (the toggle and another caller in two panels), so the second reads what the first wrote. */
const queues = new Map();
const queued = (options, task) => queuedOn(path.join(String(options && options.configDir), FILE), task);
function queuedOn(file, task) {
  const run = (queues.get(file) || Promise.resolve()).then(task);
  const tail = run.catch(() => undefined);
  queues.set(file, tail);
  tail.then(() => { if (queues.get(file) === tail) queues.delete(file); });
  return run;
}
const write = (options) => queued(options, () => writeNow(options));

/**
 * A `rewrite` backup that keeps the first copy beside the file, as `write` does: `settings.json.familiar-bak`, 0600, created only when none exists
 * (O_EXCL: an existing file or link of that name is never replaced or followed). Resolves the copy's path.
 */
async function firstCopy(text, file) {
  const copy = file + BACKUP_SUFFIX;
  await fs.promises.writeFile(copy, text, { mode: FILE_MODE, flag: 'wx' }).catch((err) => {
    if (err.code !== 'EEXIST') throw err;
  });
  return copy;
}

/** One try of `rewrite`: see there. */
async function rewriteOnce({ configDir, change, backup }) {
  const file = await targetOf(path.join(configDir, FILE), configDir);
  if (!file) return { ok: false, reason: 'link' };
  let text;
  let mode = FILE_MODE;
  try {
    text = await boundedText(file);
    mode = (await fs.promises.stat(file)).mode & 0o777;
  } catch (err) {
    if (err.code === 'ETOOBIG' || err.code === 'ENOTFILE') return { ok: false, reason: 'parse' };
    if (err.code !== 'ENOENT') return { ok: false, reason: 'write' };
  }
  const next = change(text, file);
  if (next.reason) return { ok: false, reason: next.reason };
  if (next.out === undefined) return { ok: true, changed: false, file };
  try {
    const saved = text === undefined ? undefined : await backup(text, file);
    if (next.out === null) {
      if (!await unchanged(file, text)) return { ok: false, reason: 'changed' };
      await fs.promises.unlink(file);
    } else {
      await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      if (!await replace(file, next.out, mode, text)) return { ok: false, reason: 'changed' };
    }
    return { ok: true, changed: true, file, backup: saved };
  } catch {
    return { ok: false, reason: 'write' };
  }
}

/**
 * Change the whole user settings file under the rules of `write` (same link rule, bounds, atomic replace, compare before the rename, one writer at a
 * time). `change(text, file)` (text undefined: no file) returns `{ out }` (the new text, null to remove the file, undefined to leave it) or
 * `{ reason }` to refuse. `backup(text, file)` saves the old bytes before any change and resolves where (`firstCopy` keeps them beside the file, as `write` does). Resolves `{ ok, changed, file, backup }` or `{ ok: false, reason }`.
 */
function rewrite(options) {
  return queued(options, async () => {
    let result;
    for (let i = 0; i < MAX_TRIES; i += 1) {
      result = await rewriteOnce(options);
      if (result.reason !== 'changed') return result;
    }
    return result;
  });
}

/** The settings file name of each scope the command views write; the user file is the one `write` writes. */
const SCOPE_FILES = Object.freeze({ project: FILE, local: LOCAL_FILE });
const SCOPES = Object.freeze(['user', 'project', 'local']);

/**
 * The file of `scope` to edit, or `{ reason }`: the user file under the link rule of `write`; a project file in `<folder>/.claude/` where `folder`
 * is `cwd` (project) or `root` (local, settings-places.js). The `.claude` folder must be a real folder (made when missing) and the file must not be a
 * link: a project folder is not the user's to trust, so nothing in it is followed. O(1) file system calls.
 */
async function placeOf({ scope, configDir, cwd, root }) {
  if (scope === 'user') {
    const file = await targetOf(path.join(configDir, FILE), configDir);
    return file ? { file } : { reason: 'link' };
  }
  const folder = scope === 'local' ? root || cwd : cwd;
  if (!SCOPE_FILES[scope] || typeof folder !== 'string' || !path.isAbsolute(folder)) return { reason: 'scope' };
  const dir = path.join(folder, '.claude');
  const st = await fs.promises.lstat(dir).catch(() => undefined);
  if (st && (st.isSymbolicLink() || !st.isDirectory())) return { reason: 'link' };
  if (!st) {
    try {
      await fs.promises.mkdir(dir);
    } catch (err) {
      if (err.code !== 'EEXIST') return { reason: 'write' };
      const again = await fs.promises.lstat(dir).catch(() => undefined);
      if (!again || again.isSymbolicLink() || !again.isDirectory()) return { reason: 'link' };
    }
  }
  const file = path.join(dir, SCOPE_FILES[scope]);
  const fileSt = await fs.promises.lstat(file).catch(() => undefined);
  return fileSt && fileSt.isSymbolicLink() ? { reason: 'link' } : { file };
}

/** `json` as the text of a settings file shaped like `text`: its indent, line ends and final newline (two spaces and a newline for a new file). O(size). */
function serialise(json, text) {
  const indent = text === undefined || !text.trim() ? DEFAULT_INDENT : indentOf(text);
  const crlf = typeof text === 'string' && text.includes('\r\n');
  const body = JSON.stringify(json, null, indent === 0 ? undefined : indent);
  const end = text === undefined || /\n\s*$/.test(text) ? '\n' : '';
  return (body + end).replace(/\n/g, crlf ? '\r\n' : '\n');
}

/** One try of `edit`: see there. */
async function editOnce(file, change, backup) {
  let text;
  let mode = FILE_MODE;
  try {
    text = await boundedText(file);
    mode = (await fs.promises.stat(file)).mode & 0o777;
  } catch (err) {
    if (err.code === 'ETOOBIG' || err.code === 'ENOTFILE' || err.code === 'ELOOP' || err.code === 'ELINK') return { ok: false, reason: err.code === 'ETOOBIG' || err.code === 'ENOTFILE' ? 'parse' : 'link' };
    if (err.code !== 'ENOENT') return { ok: false, reason: 'write' };
  }
  let json = {};
  if (text !== undefined && text.trim()) {
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, reason: 'parse' };
    }
    if (json === null || typeof json !== 'object' || Array.isArray(json)) return { ok: false, reason: 'parse' };
  }
  const next = change(json);
  if (next === undefined) return { ok: true, changed: false, file };
  if (next.reason) return { ok: false, reason: next.reason };
  try {
    // A copy beside a project or local file would sit in the working tree, where it can be committed with what it holds (an `env` token):
    // only the user file, in the user's own config folder, gets one.
    if (text !== undefined && backup) await backupOnce(file);
    return await replace(file, serialise(next, text), mode, text) ? { ok: true, changed: true, file } : { ok: false, reason: 'changed' };
  } catch {
    return { ok: false, reason: 'write' };
  }
}

/**
 * Change the settings file of `scope` ('user', 'project' or 'local') with `change(json)`, a pure function (settings-edit.js) that returns the new
 * object, undefined for no change, or `{ reason }`. The rules of `write` hold: bounded read with no link followed, a file that is not plain JSON or
 * not an object is refused and never repaired, a backup beside the user file on its first write (never replaced; none in a project), an atomic replace compared again
 * before the rename, one writer per file in this process, up to MAX_TRIES when another writer lands. The file is written as JSON with its own
 * indent and line ends, so a hand-aligned list may be laid out anew (the CLI writes it the same way). Resolves `{ ok, changed, file }` or
 * `{ ok: false, reason }` with `scope`, `link`, `parse`, `shape`, `changed`, `write`, or `elsewhere` when `expect` (the path an entry was read from) is
 * not the file of `scope`, or `gitignore` when `beforeNew(file)` (called for a local file that does not exist yet) could not keep it out of git;
 * `excluded` names the excludes file it added the CLI's pattern to. O(file size).
 */
async function edit({ scope, configDir, cwd, root, change, expect, beforeNew }) {
  if (!SCOPES.includes(scope)) return { ok: false, reason: 'scope' };
  const place = await placeOf({ scope, configDir, cwd, root });
  if (place.reason) return { ok: false, reason: place.reason };
  // A new local file is kept out of git first, as the CLI does (git-exclude.js); when that cannot be done it is not created.
  let kept = {};
  if (scope === 'local' && beforeNew && !await fs.promises.lstat(place.file).then(() => true, () => false)) {
    kept = await beforeNew(place.file);
    if (!kept.ok) return { ok: false, reason: 'gitignore' };
  }
  // A change to an entry that was read from a file edits that file or nothing (a rule of an older local file is not looked for in the new one).
  if (expect !== undefined && place.file !== expect) return { ok: false, reason: 'elsewhere' };
  return queuedOn(place.file, async () => {
    let result;
    for (let i = 0; i < MAX_TRIES; i += 1) {
      result = await editOnce(place.file, change, scope === 'user');
      if (result.reason !== 'changed') return kept.added && result.ok ? { ...result, excluded: kept.added } : result;
    }
    return result;
  });
}

module.exports = { SCOPES, edit, placeOf, serialise, READ_KEYS, WRITE_KEYS, CACHE_TTLS, MAX_BYTES, BACKUP_SUFFIX, boundedText, targetOf, indentOf, read, write, rewrite, firstCopy };
