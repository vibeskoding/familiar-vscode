'use strict';
// The branch of a session's folder from the repository's own files: HEAD on a branch, detached, a linked worktree (`.git` is a file), a
// sub-folder, a folder that is no repository. Fake trees under .cache; no git process.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseHead, gitdirOf, findRepo, readBranch } = require('../../src/core/git-head');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const SHA = '0123456789abcdef0123456789abcdef01234567';

test('parseHead: a branch, a branch with slashes, a detached HEAD (sha-1 and sha-256), another ref', () => {
  assert.deepEqual(parseHead('ref: refs/heads/main\n'), { name: 'main', detached: false });
  assert.deepEqual(parseHead('ref: refs/heads/feat/ui-status\n'), { name: 'feat/ui-status', detached: false });
  assert.deepEqual(parseHead(`${SHA}\n`), { name: '0123456', detached: true });
  assert.deepEqual(parseHead(`${SHA}${'a'.repeat(24)}`), { name: '0123456', detached: true });
  assert.deepEqual(parseHead('ref: refs/remotes/origin/main'), { name: 'remotes/origin/main', detached: false });
});

test('parseHead: nothing to show for text that is neither (false positives and negatives at the edges)', () => {
  for (const bad of ['', '\n', 'ref:', 'ref:   \n', 'abc123', SHA.slice(1), `${SHA}0`, 'ref refs/heads/main', undefined, null, 'ZZZZ'.repeat(10)]) assert.equal(parseHead(bad), undefined, JSON.stringify(bad));
  assert.equal(parseHead('ref: refs/heads/a\u0007b‮c').name.includes('\u0007'), false, 'control characters are removed');
});

test('parseHead: only the first line counts; Unicode branch names survive', () => {
  assert.deepEqual(parseHead('ref: refs/heads/funktionen-ü\nignored'), { name: 'funktionen-ü', detached: false });
});

test('gitdirOf: absolute, relative to the folder of the file, and not a gitdir file', () => {
  assert.equal(gitdirOf('gitdir: /repo/.git/worktrees/w\n', '/wt'), '/repo/.git/worktrees/w');
  assert.equal(gitdirOf('gitdir: ../repo/.git/worktrees/w', path.resolve('/a/wt')), path.resolve('/a/repo/.git/worktrees/w'));
  assert.equal(gitdirOf('nothing', '/wt'), undefined);
  assert.equal(gitdirOf('', '/wt'), undefined);
});

function repo(head) {
  const root = tempDir('test-git-');
  fs.mkdirSync(path.join(root, '.git'));
  if (head !== undefined) fs.writeFileSync(path.join(root, '.git', 'HEAD'), head);
  return root;
}

test('readBranch: a repository, a sub-folder of it, and a detached HEAD', async () => {
  const root = repo('ref: refs/heads/main\n');
  const sub = path.join(root, 'a', 'b');
  fs.mkdirSync(sub, { recursive: true });
  assert.deepEqual(await readBranch(root), { name: 'main', detached: false });
  assert.deepEqual(await readBranch(sub), { name: 'main', detached: false });
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), `${SHA}\n`);
  assert.deepEqual(await readBranch(sub), { name: '0123456', detached: true });
});

test('readBranch: a linked worktree, where .git is a file that names the real git directory (absolute and relative)', async () => {
  const main = repo('ref: refs/heads/main\n');
  const gitDir = path.join(main, '.git', 'worktrees', 'ui');
  fs.mkdirSync(gitDir, { recursive: true });
  fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/feat/ui\n');
  const wt = tempDir('test-git-wt-');
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${gitDir}\n`);
  assert.deepEqual(await readBranch(wt), { name: 'feat/ui', detached: false });
  assert.deepEqual((await findRepo(wt)).gitDir, gitDir);
  const rel = path.join(main, 'wt-rel');
  fs.mkdirSync(rel);
  fs.writeFileSync(path.join(rel, '.git'), 'gitdir: ../.git/worktrees/ui\n');
  assert.deepEqual(await readBranch(rel), { name: 'feat/ui', detached: false });
});

/** The folders of this checkout sit inside a repository themselves: a folder "outside" any repository is one whose parents hide their `.git`. */
const confined = (dir) => ({ stat: (file) => (file.startsWith(dir) ? fs.promises.stat(file) : Promise.reject(new Error('hidden'))) });

test('readBranch: nothing for a folder that is not a repository, a missing HEAD, a broken .git file and a relative or missing path', async () => {
  const none = tempDir('test-git-none-');
  assert.equal(await readBranch(none, confined(none)), undefined);
  assert.equal(await findRepo(none, confined(none)), undefined);
  assert.equal(await readBranch(repo(undefined)), undefined);
  const broken = tempDir('test-git-broken-');
  fs.writeFileSync(path.join(broken, '.git'), 'garbage');
  assert.equal(await readBranch(broken), undefined);
  assert.equal(await readBranch('relative/path'), undefined);
  assert.equal(await readBranch(undefined), undefined);
  const gone = tempDir('test-git-gone-');
  assert.equal(await readBranch(path.join(gone, 'missing'), confined(gone)), undefined);
});

test('readBranch: HEAD is read up to 4 KiB only (a huge file is not loaded)', async () => {
  const root = repo(`ref: refs/heads/main\n${'x'.repeat(1 << 20)}`);
  assert.deepEqual(await readBranch(root), { name: 'main', detached: false });
});
