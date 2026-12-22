'use strict';
// The CLI's own settings files, for the menu switches and the cache lifetime that live in them (no `vscode` import): `switchModelsOnFlag` (the menu row
// "Switch models when a message is flagged"), `ultracode` and `promptCacheTtl` (the footer clock's lifetime choice, "5m" or "1h", CLI 2.1.242 or later). Documented at https://code.claude.com/docs/en/model-config.md and settings-reference.md (read
// 2026-12-22). The CLI watches its settings files and applies an edit to a running session, so writing the key is the whole action. Only the user
// file is written, one key, with every other key kept; a file that is not plain JSON is never rewritten (comments would be lost).
const fs = require('fs');
const path = require('path');

const FILE = 'settings.json';
const LOCAL_FILE = 'settings.local.json';
const FILE_MODE = 0o600;
const isBoolean = (value) => typeof value === 'boolean';
/** The cache lifetimes the CLI accepts for `promptCacheTtl`; it ignores any other value. */
const CACHE_TTLS = Object.freeze(['5m', '1h']);
const isCacheTtl = (value) => CACHE_TTLS.includes(value);
/** The keys the panel reads and may write, each with the test of the values it accepts; nothing else is ever touched. */
const VALID = Object.freeze({ switchModelsOnFlag: isBoolean, ultracode: isBoolean, promptCacheTtl: isCacheTtl });
const KEYS = Object.freeze(Object.keys(VALID));

async function readJson(file) {
  try {
    const value = JSON.parse(await fs.promises.readFile(file, 'utf8'));
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The valid value of each key in KEYS (a boolean, or `5m` or `1h` for `promptCacheTtl`), or absent when no file sets it: the user file, then the project files of `cwd` (`.claude/settings.json`,
 * `.claude/settings.local.json`) over it, as the CLI orders them. Never throws. O(files).
 */
async function read({ configDir, cwd }) {
  const files = [path.join(configDir, FILE)];
  if (cwd) files.push(path.join(cwd, '.claude', FILE), path.join(cwd, '.claude', LOCAL_FILE));
  const out = {};
  for (const file of files) {
    const json = await readJson(file);
    if (json) for (const key of KEYS) if (VALID[key](json[key])) out[key] = json[key];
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

/** Write `text` to `file` atomically: a temporary file in the same folder with the mode of the file, flushed to disk, then renamed over it. */
async function replace(file, text, mode) {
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
    await fs.promises.rename(temp, file);
  } catch (err) {
    await fs.promises.rm(temp, { force: true }).catch(NOOP);
    throw err;
  }
  // Make the rename itself durable; a platform that cannot open a folder skips it.
  const dir = await fs.promises.open(path.dirname(file), 'r').catch(() => undefined);
  if (dir) await dir.sync().catch(NOOP).finally(() => dir.close().catch(NOOP));
}

/**
 * Set `key` to `value` in the user settings file. Resolves `{ ok: true, changed }` (`changed: false`: the file already held the value, nothing was
 * written), or `{ ok: false, reason }` with `key` (not one the panel may write, or a value that key does not accept), `parse` (the file exists and is not plain JSON: it is not repaired),
 * `link` (a symbolic link to somewhere outside the config folder) or `write`. Every other key of the file stays, in its order, with its indent, line
 * ends and final newline; the first write copies the file to `settings.json.familiar-bak` (an existing backup is never replaced); the mode of the file is
 * kept (0600 for a file made here). Atomic; async fs only; nothing of the file is logged. O(file size).
 */
async function write({ configDir, key, value }) {
  if (!KEYS.includes(key) || !VALID[key](value)) return { ok: false, reason: 'key' };
  const file = await targetOf(path.join(configDir, FILE), configDir);
  if (!file) return { ok: false, reason: 'link' };
  let text;
  let mode = FILE_MODE;
  try {
    text = await fs.promises.readFile(file, 'utf8');
    mode = (await fs.promises.stat(file)).mode & 0o777;
  } catch (err) {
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
  json[key] = value;
  const crlf = text !== undefined && text.includes('\r\n');
  let out = JSON.stringify(json, null, indentOf(text || ''));
  if (crlf) out = out.replace(/\n/g, '\r\n');
  if (text === undefined || /\n\s*$/.test(text)) out += crlf ? '\r\n' : '\n';
  try {
    await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    if (text !== undefined) await backupOnce(file);
    await replace(file, out, mode);
    return { ok: true, changed: true };
  } catch {
    return { ok: false, reason: 'write' };
  }
}

module.exports = { KEYS, CACHE_TTLS, read, write };
