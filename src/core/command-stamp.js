'use strict';
// A cheap fingerprint of what the CLI builds its command list from (no `vscode` import): the skills and commands of the user, of the
// session's folder and of the folders above it up to its workspace folder or the home folder, and which plugins are installed and switched
// on. The `/` menu compares it with the one of the list it holds, so a skill added meanwhile is listed without running the CLI (and the
// user's hooks) on every opening. Every read is bounded (release 2.0.1 security review CS-1): each folder and file is reached through
// `realpathNoShare` first, so no link leads to a network share (on Windows the look itself sends the user's credentials); settings go
// through the bounded reader; folder links under `commands` are not followed; the entries looked at are capped; the whole stamp has a time
// limit. Every file system call below gets a path that `realpathNoShare` resolved, or one entry name joined to such a path that the
// directory listing reported as a real folder.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { boundedText } = require('./claude-settings');
const { realpathNoShare } = require('./safe-path');
const { isNetworkPath } = require('./path-scan');
const ids = require('./ids');

/** `commands` holds its files in subfolders (namespaces). */
const MAX_COMMAND_DEPTH = 6;
/**
 * The most folder entries one stamp looks at, over all its folders. A bound against a planted tree, not a product limit: past it the stamp
 * is the fixed TOO_MANY value, so the list is still read again when its lifetime ends.
 */
const MAX_ENTRIES = 5000;
/** A stamp that takes longer (a stalled mount) gives the fixed TIMED_OUT value; a real one takes milliseconds. */
const STAMP_TIMEOUT_MS = 5000;
const TOO_MANY = JSON.stringify(['too many entries']);
const TIMED_OUT = JSON.stringify(['timed out']);
const FAILED = JSON.stringify(['failed']);
const SETTINGS = Object.freeze(['settings.json', 'settings.local.json']);

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** Everything one stamp needs: the file system, the path module, the roots a link may lead into, the entry budget and the settings reader. */
class Look {
  constructor({ fsApi, p, roots, budget, readText }) {
    Object.assign(this, { fsApi, p, roots, budget, readText });
  }

  /** The real path of `abs` when no link on the way leads to a share outside `roots`; undefined when refused or missing. */
  reach(abs) {
    return realpathNoShare(abs, this.roots, { fsApi: this.fsApi, p: this.p }).catch(() => undefined);
  }

  /** The entries of the resolved folder `real` as `fs.Dirent`s by name (no link followed), each counted against the budget; [] when unreadable. */
  async list(real) {
    if (!real) return [];
    const entries = [];
    try {
      for await (const entry of await this.fsApi.promises.opendir(real)) {
        if (--this.budget.left < 0) break;
        entries.push(entry);
      }
    } catch {
      return [];
    }
    return entries.sort(byName);
  }

  /** The time of SKILL.md in the entry `entry` of the resolved folder `real`: a real folder needs one `lstat`, anything else is resolved first. */
  async skillTime(real, entry) {
    const file = this.p.join(real, entry.name, 'SKILL.md');
    const st = entry.isDirectory() ? await this.fsApi.promises.lstat(file).catch(() => undefined) : undefined;
    if (st && !st.isSymbolicLink()) return st.mtimeMs;
    if (entry.isDirectory() && !st) return undefined;
    const target = await this.reach(file);
    return target && this.fsApi.promises.stat(target).then((found) => found.mtimeMs, () => undefined);
  }

  /** Each skill of the resolved folder `real` by name with the time of its SKILL.md (its front matter decides how it is listed). */
  async skills(real) {
    const rows = await Promise.all((await this.list(real)).map(async (entry) => {
      const time = await this.skillTime(real, entry);
      return time === undefined ? undefined : `${entry.name}:${time}`;
    }));
    return rows.filter(Boolean);
  }

  /** The command files under the resolved folder `real`, by their path in it. Only real folders are entered, so a link can neither loop nor lead out. */
  async commands(real, depth = 0) {
    const rows = await Promise.all((await this.list(real)).map(async (entry) => {
      if (entry.name.endsWith('.md')) return [entry.name];
      if (depth >= MAX_COMMAND_DEPTH || !entry.isDirectory()) return [];
      return (await this.commands(this.p.join(real, entry.name), depth + 1)).map((row) => `${entry.name}/${row}`);
    }));
    return rows.flat();
  }

  /** The skills and commands of the folder `dir` (the config folder or a `.claude`), after resolving it and each of the two subfolders. */
  async folders(dir) {
    const real = await this.reach(dir);
    if (!real) return [[], []];
    const [skills, commands] = await Promise.all([this.reach(this.p.join(real, 'skills')), this.reach(this.p.join(real, 'commands'))]);
    return Promise.all([this.skills(skills), this.commands(commands)]);
  }

  /** Which plugins the settings files of `dir` switch on or off: nothing else in them changes the list. A linked or refused file counts as absent. */
  async enabled(dir) {
    const real = await this.reach(dir);
    return Promise.all(SETTINGS.map((name) => (real ? this.readText(this.p.join(real, name)) : Promise.reject(new Error('refused')))
      .then((text) => JSON.stringify(JSON.parse(text).enabledPlugins) || '')
      .catch(() => '')));
  }

  /** The time of `file`, after resolving it. */
  async time(file) {
    const real = await this.reach(file);
    return real && this.fsApi.promises.stat(real).then((st) => st.mtimeMs, () => undefined);
  }
}

/**
 * `dir` and the folders above it, up to the nearest of `stops` (included); only `dir` when no stop lies above it, so nothing outside the
 * workspace folders and the home folder is read. O(depth x stops).
 */
function upwards(dir, stops, p) {
  const isStop = (at) => stops.some((stop) => typeof stop === 'string' && stop !== '' && p.relative(p.resolve(stop), at) === '');
  const dirs = [];
  for (let at = p.resolve(dir); ; at = p.dirname(at)) {
    dirs.push(at);
    if (isStop(at)) return dirs;
    if (p.dirname(at) === at) return [dirs[0]];
  }
}

/** Resolves `fallback` after `ms` (the timer is cleared by `cancel` and never holds the process open). */
function deadline(ms, fallback) {
  let timer;
  const promise = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
    if (timer.unref) timer.unref();
  });
  return { promise, cancel: () => clearTimeout(timer) };
}

async function stampOf(cwd, configDir, { stops, maxEntries, fsApi, p, home, readText }) {
  const budget = { left: maxEntries };
  const user = new Look({ fsApi, p, roots: [configDir, home], budget, readText });
  // A link of the project may lead into the workspace folder that holds `cwd` or into the home folder; `cwd` itself is no root of its own.
  const holding = stops.filter((stop) => typeof stop === 'string' && ids.isInside(cwd, stop, p));
  const project = new Look({ fsApi, p, roots: [...holding, home], budget, readText });
  // A session that works on a share is not looked at: on Windows each look there sends the user's credentials.
  const local = !isNetworkPath(cwd);
  const claudeDir = (dir) => p.join(dir, '.claude');
  const [installed, mine, above] = await Promise.all([
    user.time(p.join(configDir, 'plugins', 'installed_plugins.json')),
    user.folders(configDir),
    local ? Promise.all(upwards(cwd, stops, p).map((dir) => project.folders(claudeDir(dir)))) : [],
  ]);
  if (budget.left < 0) return TOO_MANY;
  const settings = await Promise.all([user.enabled(configDir), local ? project.enabled(claudeDir(cwd)) : ['', '']]);
  return JSON.stringify([installed, mine, above, settings]);
}

/**
 * The fingerprint for the folder `cwd` with the CLI's config folder `configDir`, as a string; equal strings mean nothing that was looked
 * at changed. `stops` are the folders the walk upwards ends at (the workspace folders and the home folder). Settings are read for the user
 * and for `cwd` only, as the CLI reads the working folder's project files only. Never rejects: what cannot be read or is refused counts as
 * absent; past `timeoutMs` the stamp is the fixed TIMED_OUT value (FAILED for an error none of the reads expects). `fsApi`, `p` and `readText` are test seams.
 * O(min(entries, maxEntries) + depth² of `cwd` below its stop) file system calls (each `.claude` is resolved from the root), O(maxEntries) memory.
 */
async function commandStamp(cwd, configDir, { stops = [], maxEntries = MAX_ENTRIES, timeoutMs = STAMP_TIMEOUT_MS, fsApi = fs, p = path, home = os.homedir(), readText = boundedText } = {}) {
  const limit = deadline(timeoutMs, TIMED_OUT);
  try {
    return await Promise.race([stampOf(cwd, configDir, { stops, maxEntries, fsApi, p, home, readText })
      .catch(() => FAILED), limit.promise]);
  } finally {
    limit.cancel();
  }
}

module.exports = { commandStamp, MAX_ENTRIES, TOO_MANY, TIMED_OUT };
