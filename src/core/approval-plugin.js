'use strict';
// The plugin folder that carries the approval hook into Claude Code CLI sessions started in an editor terminal (no `vscode` import). The CLI
// loads it through CLAUDE_CODE_PLUGIN_DIRS (src/core/plugin-env.js). It holds two small files and lives in Familiar's own storage: nothing is
// written to a file the user maintains. The hooks are the ones of src/core/hook-settings.js (exec form, spool folder and public key as
// arguments), so the program, its fail-open rules and its signature check are the same as for a session Familiar starts itself.
//
// The folder is rewritten from this code at every start of the extension and at every change of the setting, the CLI version or the signing key
// (`TerminalEnv.apply`); it is not checked again before each terminal opens (the editor gives no hook before a terminal is created, and a check after
// creation would be too late for that terminal). What is checked at each of those moments: a real folder owned by this user, mode 0700, exactly the
// expected regular files owned by this user with mode 0600 and the expected bytes. Anything else (another process replaced a file, added one,
// swapped the folder for a link) is repaired by rewriting, or the folder is not used. Every file is written to a temporary name and renamed, so
// the CLI never reads a half-written file. Same-user processes can still race the repair; that is the accepted same-user limit of the review.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const hookSettings = require('./hook-settings');
const { ensureFolder } = require('./hook-spool');
const ids = require('./ids');

/** The plugin name. It does not start with `claude-`, which the CLI reserves. */
const PLUGIN_NAME = 'familiar-approvals';
const FOLDER_NAME = 'terminal-plugin';
const MANIFEST_FILE = path.join('.claude-plugin', 'plugin.json');
const HOOKS_FILE = path.join('hooks', 'hooks.json');
const FILE_MODE = 0o600;
/**
 * How long a terminal session's request waits for a window to say it shows a card for it. A session in a terminal (a script, `claude -p`) may have
 * no tab: nobody could answer, and the CLI would have denied at once, so the hook falls open after this and the terminal or the `-p` default stays in
 * charge (review F-10). A host that is slower than this loses the card for that request (the terminal dialog stays); once acknowledged, the
 * hook waits for the answer as long as WAIT_SECONDS.
 */
const TERMINAL_ACK_MS = 2000;
/** Two windows of one profile write the same folder: an attempt the other one disturbed (a removal under it; on Windows a refused rename) is made again. */
const WRITE_ATTEMPTS = 5;
const WRITE_RETRY_MS = 25;

/** The folder of the plugin inside the extension's storage folder. */
const pluginDirOf = (storageDir) => path.join(storageDir, FOLDER_NAME);

/**
 * The files of the plugin as `{ <relative path>: <text> }`. Options as for `hookSettings.buildHooks` (`spoolDir`, `hookDir`, `publicKey`,
 * `platform`, `execPath`, `waitSeconds`); throws for a relative folder, a missing key, or Windows (no hook is built there).
 */
function renderFiles(options) {
  const hooks = hookSettings.buildHooks({ ackMs: TERMINAL_ACK_MS, ...options });
  const manifest = {
    name: PLUGIN_NAME,
    version: '1.0.0',
    description: 'Lets Familiar for Visual Studio Code show approval requests of this terminal session in its chat panel. The terminal dialog stays in charge: this plugin never decides by itself.',
  };
  return {
    [MANIFEST_FILE]: `${JSON.stringify(manifest, null, 1)}\n`,
    [HOOKS_FILE]: `${JSON.stringify({ description: manifest.description, hooks }, null, 1)}\n`,
  };
}

/** SHA-256 hex of the whole rendered plugin, in a fixed file order: a stable identity of one rendering. */
function digestOf(files) {
  const hash = crypto.createHash('sha256');
  for (const name of Object.keys(files).sort()) hash.update(`${name}\0${files[name]}\0`);
  return hash.digest('hex');
}

const uidOk = (st) => typeof process.getuid !== 'function' || st.uid === process.getuid();
const modeOk = (st, mask) => process.platform === 'win32' || (st.mode & mask) === 0;

/** Entries of `dir` as relative paths of regular files, or a marker `!<path>` for anything that is not a plain file or folder. O(n) in the entries. */
async function walk(dir, rel = '') {
  const out = [];
  for (const entry of await fs.promises.readdir(path.join(dir, rel), { withFileTypes: true })) {
    const name = path.join(rel, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(dir, name)), `/${name}`);
    else out.push(entry.isFile() ? name : `!${name}`);
  }
  return out;
}

/**
 * `ok`, `missing` (no folder), or `drift` with a reason: whether the folder on disk is exactly `files`, owned by this user and closed to others.
 * Reads each file once; never follows a link.
 */
async function inspect(dir, files) {
  let st;
  try {
    st = await fs.promises.lstat(dir);
  } catch {
    return { state: 'missing' };
  }
  if (!st.isDirectory() || st.isSymbolicLink()) return { state: 'drift', reason: 'the plugin folder is not a real folder' };
  if (!uidOk(st) || !modeOk(st, 0o077)) return { state: 'drift', reason: 'the plugin folder is not private to this user' };
  const expected = new Set(Object.keys(files));
  const folders = new Set([...expected].map((name) => `/${path.dirname(name)}`));
  let found;
  try {
    found = await walk(dir);
  } catch {
    return { state: 'drift', reason: 'the plugin folder cannot be read' };
  }
  for (const item of found) {
    if (!expected.has(item) && !folders.has(item)) return { state: 'drift', reason: `unexpected entry ${item}` };
  }
  for (const [name, text] of Object.entries(files)) {
    try {
      const file = path.join(dir, name);
      const fst = await fs.promises.lstat(file);
      if (!fst.isFile() || !uidOk(fst) || !modeOk(fst, 0o077)) return { state: 'drift', reason: `${name} is not a private plain file` };
      if ((await fs.promises.readFile(file, 'utf8')) !== text) return { state: 'drift', reason: `${name} has other content` };
    } catch {
      return { state: 'drift', reason: `${name} is missing` };
    }
  }
  return { state: 'ok' };
}

/** Remove `dir` and everything below it; a link at `dir` is unlinked, never followed. Resolves true when something was removed. */
async function remove(dir) {
  try {
    const st = await fs.promises.lstat(dir);
    if (st.isDirectory() && !st.isSymbolicLink()) await fs.promises.rm(dir, { recursive: true, force: true });
    else await fs.promises.unlink(dir);
    return true;
  } catch {
    return false;
  }
}

/** Write `text` to `file` through a temporary name in the same folder and a rename (atomic on one file system). */
async function writeAtomic(file, text) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    await fs.promises.writeFile(tmp, text, { mode: FILE_MODE, flag: 'wx' });
    await fs.promises.rename(tmp, file);
  } catch (e) {
    await fs.promises.unlink(tmp).catch(() => {});
    throw e;
  }
}

/**
 * Make the folder `dir` hold exactly `files`: a folder that drifted is removed first (a link or a foreign owner is never written through), then
 * rebuilt. `root` is the extension's storage folder; a `dir` outside it is refused, so nothing is ever written elsewhere. Resolves the digest.
 */
async function write(root, dir, files) {
  if (!ids.isAbsolutePath(root) || !ids.isAbsolutePath(dir) || path.resolve(dir) === path.resolve(root) || !ids.isInside(dir, root)) {
    throw new Error('the plugin folder must be inside the extension storage');
  }
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await writeOnce(root, dir, files);
    } catch (e) {
      if (attempt >= WRITE_ATTEMPTS) throw e;
      await new Promise((resolve) => setTimeout(resolve, WRITE_RETRY_MS * attempt));
    }
  }
}

/** One attempt of `write`. */
async function writeOnce(root, dir, files) {
  const before = await inspect(dir, files);
  if (before.state === 'ok') return digestOf(files);
  if (before.state === 'drift') await remove(dir);
  await ensureFolder(root);
  await ensureFolder(dir);
  for (const [name, text] of Object.entries(files)) {
    await ensureFolder(path.join(dir, path.dirname(name)));
    await writeAtomic(path.join(dir, name), text);
  }
  const after = await inspect(dir, files);
  if (after.state !== 'ok') throw new Error(`the plugin folder could not be made safe: ${after.reason || after.state}`);
  return digestOf(files);
}

module.exports = { TERMINAL_ACK_MS, PLUGIN_NAME, FOLDER_NAME, pluginDirOf, renderFiles, digestOf, inspect, write, remove, writeAtomic };
