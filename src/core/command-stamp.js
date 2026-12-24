'use strict';
// A cheap fingerprint of what the CLI builds its command list from (no `vscode` import): the skills and commands of the user, of the
// session's folder and of the folders above it, and which plugins are installed and switched on. The `/` menu compares it with the one of
// the list it holds, so a skill added meanwhile is listed without running the CLI (and the user's hooks) on every opening.
const fs = require('fs');
const path = require('path');

/** `commands` holds its files in subfolders (namespaces); a link back up ends here too. */
const MAX_COMMAND_DEPTH = 6;
const SETTINGS = Object.freeze(['settings.json', 'settings.local.json']);

const list = (dir) => fs.promises.readdir(dir).then((names) => names.sort(), () => []);
const stat = (file) => fs.promises.stat(file).catch(() => undefined);

/** Each skill of `dir` by name with the time of its SKILL.md (its front matter decides how it is listed). Links are followed. */
async function skills(dir) {
  const rows = await Promise.all((await list(dir)).map(async (name) => {
    const file = await stat(path.join(dir, name, 'SKILL.md'));
    return file ? `${name}:${file.mtimeMs}` : undefined;
  }));
  return rows.filter(Boolean);
}

/** The command files under `dir`, by their path in it. */
async function commands(dir, depth = 0) {
  const rows = await Promise.all((await list(dir)).map(async (name) => {
    if (name.endsWith('.md')) return [name];
    if (depth >= MAX_COMMAND_DEPTH) return [];
    return (await commands(path.join(dir, name), depth + 1)).map((row) => `${name}/${row}`);
  }));
  return rows.flat();
}

/** Which plugins the settings files of `dir` switch on or off: nothing else in them changes the list. */
async function enabled(dir) {
  return Promise.all(SETTINGS.map(async (name) => {
    try {
      return JSON.stringify(JSON.parse(await fs.promises.readFile(path.join(dir, name), 'utf8')).enabledPlugins) || '';
    } catch {
      return '';
    }
  }));
}

const source = async (dir) => [await skills(path.join(dir, 'skills')), await commands(path.join(dir, 'commands')), await enabled(dir)];

/** `dir` and every folder above it. */
function upwards(dir) {
  const dirs = [dir];
  for (let at = dir; path.dirname(at) !== at; at = path.dirname(at)) dirs.push(path.dirname(at));
  return dirs;
}

/**
 * The fingerprint for the folder `cwd` with the CLI's config folder `configDir`, as a string; equal strings mean nothing that was looked
 * at changed. Never rejects: what cannot be read counts as absent. O(skills + command files + depth of `cwd`) file system calls.
 */
async function commandStamp(cwd, configDir) {
  const dirs = [configDir, ...upwards(cwd).map((dir) => path.join(dir, '.claude'))];
  const [installed, ...sources] = await Promise.all([stat(path.join(configDir, 'plugins', 'installed_plugins.json')), ...dirs.map(source)]);
  return JSON.stringify([installed && installed.mtimeMs, sources]);
}

module.exports = { commandStamp };
