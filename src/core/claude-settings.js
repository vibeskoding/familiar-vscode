'use strict';
// The CLI's own settings files, for the two menu switches that live in them (no `vscode` import): `switchModelsOnFlag` (the menu row "Switch models
// when a message is flagged") and `ultracode`. Documented at https://code.claude.com/docs/en/model-config.md and settings-reference.md (read
// 2026-12-22). The CLI watches its settings files and applies an edit to a running session, so writing the key is the whole action. Only the user
// file is written, one key, with every other key kept; a file that is not plain JSON is never rewritten (comments would be lost).
const fs = require('fs');
const path = require('path');

const FILE = 'settings.json';
const LOCAL_FILE = 'settings.local.json';
const FILE_MODE = 0o600;
/** The keys the panel reads and may write; nothing else is ever touched. */
const KEYS = Object.freeze(['switchModelsOnFlag', 'ultracode']);

async function readJson(file) {
  try {
    const value = JSON.parse(await fs.promises.readFile(file, 'utf8'));
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The boolean value of each key in KEYS, or absent when no file sets it: the user file, then the project files of `cwd` (`.claude/settings.json`,
 * `.claude/settings.local.json`) over it, as the CLI orders them. Never throws. O(files).
 */
async function read({ configDir, cwd }) {
  const files = [path.join(configDir, FILE)];
  if (cwd) files.push(path.join(cwd, '.claude', FILE), path.join(cwd, '.claude', LOCAL_FILE));
  const out = {};
  for (const file of files) {
    const json = await readJson(file);
    if (json) for (const key of KEYS) if (typeof json[key] === 'boolean') out[key] = json[key];
  }
  return out;
}

/**
 * Set `key` to `value` in the user settings file: `{ ok: true }`, or `{ ok: false, reason }` with `key` (not one the panel may write), `parse` (the file
 * exists and is not plain JSON) or `write`. The file is replaced atomically (a temporary file in the same folder, then a rename) with its mode kept.
 */
async function write({ configDir, key, value }) {
  if (!KEYS.includes(key) || typeof value !== 'boolean') return { ok: false, reason: 'key' };
  const file = path.join(configDir, FILE);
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
  json[key] = value;
  const temp = `${file}.${process.pid}.tmp`;
  try {
    await fs.promises.mkdir(configDir, { recursive: true, mode: 0o700 });
    await fs.promises.writeFile(temp, `${JSON.stringify(json, null, 2)}\n`, { mode });
    await fs.promises.rename(temp, file);
    return { ok: true };
  } catch {
    await fs.promises.rm(temp, { force: true }).catch(() => undefined);
    return { ok: false, reason: 'write' };
  }
}

module.exports = { KEYS, read, write };
