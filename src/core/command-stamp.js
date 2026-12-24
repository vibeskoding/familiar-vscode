'use strict';
// A cheap fingerprint of what the CLI builds its command list from (no `vscode` import): the skills and commands of the user, of the
// session's folder and of the folders above it up to its workspace folder or the home folder, and which plugins are installed and switched
// on. The `/` menu compares it with the one of the list it holds, so a skill added meanwhile is listed without running the CLI (and the
// user's hooks) on every opening. Every read is bounded (release 2.0.1 security review CS-1): settings go through the bounded reader, folder
// links under `commands` are not followed, and the number of entries looked at is capped.
const fs = require('fs');
const path = require('path');
const { boundedText } = require('./claude-settings');

/** `commands` holds its files in subfolders (namespaces). */
const MAX_COMMAND_DEPTH = 6;
/**
 * The most folder entries one stamp looks at, over all its folders. A bound against a planted tree, not a product limit: past it the stamp
 * is the fixed TOO_MANY value, so the list is still read again when its lifetime ends.
 */
const MAX_ENTRIES = 5000;
const TOO_MANY = JSON.stringify(['too many entries']);
const SETTINGS = Object.freeze(['settings.json', 'settings.local.json']);

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** The entries of `dir` as `fs.Dirent`s by name (no link followed), each counted against `budget`; [] for a folder that cannot be read. */
async function list(dir, budget) {
  const entries = [];
  try {
    for await (const entry of await fs.promises.opendir(dir)) {
      if (--budget.left < 0) break;
      entries.push(entry);
    }
  } catch {
    return [];
  }
  return entries.sort(byName);
}

const stat = (file) => fs.promises.stat(file).catch(() => undefined);

/** Each skill of `dir` by name with the time of its SKILL.md (its front matter decides how it is listed). A linked skill folder counts (one `stat`). */
async function skills(dir, budget) {
  const rows = await Promise.all((await list(dir, budget)).map(async ({ name }) => {
    const file = await stat(path.join(dir, name, 'SKILL.md'));
    return file ? `${name}:${file.mtimeMs}` : undefined;
  }));
  return rows.filter(Boolean);
}

/** The command files under `dir`, by their path in it. Only real folders are entered, so a link can neither loop nor lead out. */
async function commands(dir, budget, depth = 0) {
  const rows = await Promise.all((await list(dir, budget)).map(async (entry) => {
    if (entry.name.endsWith('.md')) return [entry.name];
    if (depth >= MAX_COMMAND_DEPTH || !entry.isDirectory()) return [];
    return (await commands(path.join(dir, entry.name), budget, depth + 1)).map((row) => `${entry.name}/${row}`);
  }));
  return rows.flat();
}

/** Which plugins the settings files of `dir` switch on or off: nothing else in them changes the list. A file the bounded reader refuses counts as absent. */
function enabled(dir) {
  return Promise.all(SETTINGS.map((name) => boundedText(path.join(dir, name))
    .then((text) => JSON.stringify(JSON.parse(text).enabledPlugins) || '')
    .catch(() => '')));
}

const folders = (dir, budget) => Promise.all([skills(path.join(dir, 'skills'), budget), commands(path.join(dir, 'commands'), budget)]);

/**
 * `dir` and the folders above it, up to the nearest of `stops` (included); only `dir` when no stop lies above it, so nothing outside the
 * workspace folders and the home folder is read. O(depth x stops).
 */
function upwards(dir, stops) {
  const isStop = (at) => stops.some((stop) => typeof stop === 'string' && stop !== '' && path.relative(path.resolve(stop), at) === '');
  const dirs = [];
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    dirs.push(at);
    if (isStop(at)) return dirs;
    if (path.dirname(at) === at) return [dirs[0]];
  }
}

/**
 * The fingerprint for the folder `cwd` with the CLI's config folder `configDir`, as a string; equal strings mean nothing that was looked
 * at changed. `stops` are the folders the walk upwards ends at (the workspace folders and the home folder). Settings are read for the user
 * and for `cwd` only, as the CLI reads the working folder's project files only. Never rejects: what cannot be read counts as absent.
 * O(min(entries, maxEntries) + depth of `cwd`) file system calls, O(maxEntries) memory.
 */
async function commandStamp(cwd, configDir, { stops = [], maxEntries = MAX_ENTRIES } = {}) {
  const budget = { left: maxEntries };
  const project = (dir) => path.join(dir, '.claude');
  const [installed, user, above] = await Promise.all([
    stat(path.join(configDir, 'plugins', 'installed_plugins.json')),
    folders(configDir, budget),
    Promise.all(upwards(cwd, stops).map((dir) => folders(project(dir), budget))),
  ]);
  if (budget.left < 0) return TOO_MANY;
  const settings = await Promise.all([enabled(configDir), enabled(project(cwd))]);
  return JSON.stringify([installed && installed.mtimeMs, user, above, settings]);
}

module.exports = { commandStamp, MAX_ENTRIES };
