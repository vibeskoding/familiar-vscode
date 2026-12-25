'use strict';
// Keep a new local settings file out of git as the CLI does (no `vscode` import). settings.md, "Keep personal settings out of a repository" (read
// 2026-12-25): the first time the CLI writes `.claude/settings.local.json` in a git repository that does not already ignore it, it adds
// `**/.claude/settings.local.json` to the global git excludes file: `core.excludesFile` when the global config sets it to an absolute or `~` path,
// else `$XDG_CONFIG_HOME/git/ignore`, else `~/.config/git/ignore`. Nothing in the repository is changed. git runs without a shell, with a timeout,
// with fsmonitor off, and never above the repository's root (GIT_CEILING_DIRECTORIES). O(1) git calls and one bounded read.
const fs = require('fs');
const os = require('os');
const path = require('path');
const host = require('./host');

const PATTERN = '**/.claude/settings.local.json';
const GIT_TIMEOUT_MS = 10000;
/** The most of an excludes file that is read to look for the pattern; a bigger one is not appended to. */
const MAX_EXCLUDES_BYTES = 1024 * 1024;

/** The global excludes file, as the docs describe it. */
async function excludesFile({ git, run, env, home }) {
  let value = '';
  try {
    value = (await run(git, ['config', '--global', '--get', 'core.excludesFile'], { cwd: home, env, timeoutMs: GIT_TIMEOUT_MS })).trim();
  } catch {
    value = '';
  }
  if (value.startsWith('~/')) return path.join(home, value.slice(2));
  if (value && path.isAbsolute(value)) return value;
  const xdg = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(home, '.config');
  return path.join(xdg, 'git', 'ignore');
}

/**
 * Before `file` (a local settings file that does not exist yet, under `root`) is created: `{ ok: true }` when git ignores it or `root` is not in a
 * git work tree; `{ ok: true, added }` after the pattern was added to the global excludes file `added`; `{ ok: false }` when it could not be kept out
 * of git (the caller then does not create it). `options`: `env` (the environment git runs with; tests point its global config and home into a
 * temporary folder), `home`, `run`, `git` seams.
 */
async function keepLocalOutOfGit(file, { root, env = process.env, home = os.homedir(), run = host.run, git = 'git', fsp = fs.promises } = {}) {
  const gitEnv = { ...env, GIT_CEILING_DIRECTORIES: path.dirname(root), GIT_OPTIONAL_LOCKS: '0' };
  const options = { cwd: root, env: gitEnv, timeoutMs: GIT_TIMEOUT_MS };
  // Outside a work tree (or with no git at all) nothing can commit the file, and the CLI adds nothing either.
  const inside = await run(git, ['-c', 'core.fsmonitor=', 'rev-parse', '--is-inside-work-tree'], options).then((out) => out.trim() === 'true', () => false);
  if (!inside) return { ok: true };
  const ignored = async () => {
    try {
      await run(git, ['-c', 'core.fsmonitor=', 'check-ignore', '-q', '--no-index', '--', file], options);
      return 'yes';
    } catch (err) {
      // 1: not ignored; anything else (an excludes file git cannot read) is not known to be ignored.
      return err && err.code === 1 ? 'no' : 'error';
    }
  };
  const first = await ignored();
  if (first === 'yes') return { ok: true };
  if (first === 'error') return { ok: false };
  const target = await excludesFile({ git, run, env: gitEnv, home });
  let text = '';
  try {
    const st = await fsp.stat(target);
    if (!st.isFile() || st.size > MAX_EXCLUDES_BYTES) return { ok: false };
    text = await fsp.readFile(target, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') return { ok: false };
  }
  if (!text.split(/\r?\n/).some((line) => line.trim() === PATTERN)) {
    try {
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.appendFile(target, `${text && !text.endsWith('\n') ? '\n' : ''}${PATTERN}\n`);
    } catch {
      return { ok: false };
    }
  }
  return await ignored() === 'yes' ? { ok: true, added: target } : { ok: false };
}

module.exports = { keepLocalOutOfGit, PATTERN };
