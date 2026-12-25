'use strict';
// When a new local settings file is kept out of git (src/core/git-exclude.js). git runs for real, with its home, global config and excludes file
// in a temporary tree under .cache (never the user's own); a run seam stands in for answers real git cannot be made to give here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { keepLocalOutOfGit, PATTERN } = require('../../src/core/git-exclude');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

/** A home folder in a temporary tree, with git's global config there and no system config. */
function homeTree(name) {
  const home = path.join(tempDir(`test-git-exclude-${name}-`), 'home');
  const root = path.join(home, 'proj');
  fs.mkdirSync(root, { recursive: true });
  const env = { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
  delete env.XDG_CONFIG_HOME;
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  return { home, root, env, file: path.join(root, '.claude', 'settings.local.json') };
}

const ignoredByGit = (t) => {
  try {
    execFileSync('git', ['check-ignore', '-q', '--no-index', '--', t.file], { cwd: t.root, env: t.env, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

test('N1: a folder inside a repository whose root is the home folder (the file stays in the folder) still gets the exclude', async () => {
  const t = homeTree('home-repo');
  execFileSync('git', ['init', '-q'], { cwd: t.home, env: t.env });
  const out = await keepLocalOutOfGit(t.file, { root: t.root, env: t.env, home: t.home });
  const excludes = path.join(t.home, '.config', 'git', 'ignore');
  assert.deepEqual(out, { ok: true, added: excludes });
  assert.equal(fs.readFileSync(excludes, 'utf8'), `${PATTERN}\n`);
  assert.equal(ignoredByGit(t), true);
});

test('N1: outside any repository nothing is added; git never looks above the home folder', async () => {
  const t = homeTree('no-repo');
  assert.deepEqual(await keepLocalOutOfGit(t.file, { root: t.root, env: t.env, home: t.home }), { ok: true });
  assert.ok(!fs.existsSync(path.join(t.home, '.config')));
});

test('N1: when git cannot answer (a timeout, a repository it refuses as not the user\'s) the file is not created; no git at all is no repository', async () => {
  const t = homeTree('no-answer');
  const failing = (code, message) => async () => { throw Object.assign(new Error(message), { code }); };
  const cases = [
    ['ETIMEDOUT', 'timed out after 10000 ms', false],
    [128, "fatal: detected dubious ownership in repository at '/srv/repo'", false],
    [128, 'fatal: not a git repository (or any of the parent directories): .git', true],
    ['ENOENT', 'git was not found', true],
  ];
  for (const [code, message, ok] of cases) {
    assert.deepEqual(await keepLocalOutOfGit(t.file, { root: t.root, env: t.env, home: t.home, run: failing(code, message) }), { ok }, `${code} ${message}`);
  }
});

test('N1: git runs with the home folder\'s parent as its ceiling and in the C locale (its "not a repository" message is read)', async () => {
  const t = homeTree('env');
  const seen = [];
  const run = async (file, args, options) => { seen.push(options.env); return 'false\n'; };
  await keepLocalOutOfGit(t.file, { root: t.root, env: t.env, home: t.home, run });
  assert.equal(seen[0].GIT_CEILING_DIRECTORIES, path.dirname(t.home));
  assert.equal(seen[0].LC_ALL, 'C');
});
