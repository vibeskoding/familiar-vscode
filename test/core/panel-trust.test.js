'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { folderTrust, TRUSTED, WINDOW_UNTRUSTED, OUTSIDE } = require('../../src/core/panel-trust');

const OPEN = { workspaceTrusted: true, folders: ['/work/docs', '/work/app'], platform: 'linux' };

test('folderTrust: a trusted window and a folder inside an open folder is trusted (the folder itself, and below it)', () => {
  assert.equal(folderTrust('/work/docs', OPEN), TRUSTED);
  assert.equal(folderTrust('/work/docs/sub/deeper', OPEN), TRUSTED);
  assert.equal(folderTrust('/work/app', OPEN), TRUSTED);
});

test('folderTrust: a folder outside the open folders is not covered, siblings with a shared name prefix included', () => {
  for (const cwd of ['/work', '/work/docs-old', '/work/docsx/a', '/other', '/', '/work/docs/../other', '/home/me']) {
    assert.equal(folderTrust(cwd, OPEN), OUTSIDE, cwd);
  }
  assert.equal(folderTrust('/work/docs', { ...OPEN, folders: [] }), OUTSIDE, 'an empty window has no folder to trust');
});

test('folderTrust: a window in Restricted Mode is untrusted whatever the folder (trusting the window is the fix)', () => {
  for (const workspaceTrusted of [false, undefined, null, 'true', 1]) {
    assert.equal(folderTrust('/work/docs', { ...OPEN, workspaceTrusted }), WINDOW_UNTRUSTED, String(workspaceTrusted));
    assert.equal(folderTrust('/elsewhere', { ...OPEN, workspaceTrusted }), WINDOW_UNTRUSTED);
  }
});

test('folderTrust: a missing, relative or oversized folder is outside, never trusted', () => {
  for (const cwd of [undefined, null, '', 'docs', './docs', '/a\0b', `/${'a'.repeat(5000)}`, 42]) assert.equal(folderTrust(cwd, OPEN), OUTSIDE, String(cwd));
});

test('folderTrust: case folds on Windows and macOS only', () => {
  assert.equal(folderTrust('/WORK/Docs/x', { ...OPEN, platform: 'darwin' }), TRUSTED);
  assert.equal(folderTrust('/WORK/Docs/x', { ...OPEN, platform: 'linux' }), OUTSIDE);
});

// ---------- rootTrusted: the repository git opened, after realpath ----------

const { rootTrusted } = require('../../src/core/panel-trust');

/** A realpath that maps some paths (a symbolic link) and refuses the paths in `missing`. */
const fakeRealpath = (links = {}, missing = []) => async (p) => {
  if (missing.includes(p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  return links[p] || p;
};

test('rootTrusted: the root equal to a trusted folder, or below it, is trusted', async () => {
  const realpath = fakeRealpath();
  assert.equal(await rootTrusted('/work/docs', ['/work/docs'], { platform: 'linux', realpath }), true);
  assert.equal(await rootTrusted('/work/docs/sub/repo', ['/other', '/work/docs'], { platform: 'linux', realpath }), true);
});

test('rootTrusted: a root above the trusted folder, a sibling with a shared prefix and an empty list are not trusted', async () => {
  const realpath = fakeRealpath();
  for (const root of ['/work', '/work/docs-old', '/', '/work/docsx']) assert.equal(await rootTrusted(root, ['/work/docs'], { platform: 'linux', realpath }), false, root);
  assert.equal(await rootTrusted('/work/docs', [], { platform: 'linux', realpath }), false);
});

test('rootTrusted: both sides go through realpath, so a link out of the trusted folder does not count and a link into it does', async () => {
  const realpath = fakeRealpath({ '/work/docs/link': '/elsewhere/repo', '/alias': '/work/docs' });
  assert.equal(await rootTrusted('/work/docs/link', ['/work/docs'], { platform: 'linux', realpath }), false, 'resolves outside');
  assert.equal(await rootTrusted('/work/docs/sub', ['/alias'], { platform: 'linux', realpath }), true, 'a trusted folder given by its alias');
});

test('rootTrusted: a root or a folder that cannot be resolved is not trusted; one bad folder does not hide a good one', async () => {
  assert.equal(await rootTrusted('/gone', ['/gone'], { platform: 'linux', realpath: fakeRealpath({}, ['/gone']) }), false);
  assert.equal(await rootTrusted('/work/docs', ['/gone', '/work/docs'], { platform: 'linux', realpath: fakeRealpath({}, ['/gone']) }), true);
});

test('rootTrusted: case folds on macOS and Windows only', async () => {
  const realpath = fakeRealpath();
  assert.equal(await rootTrusted('/WORK/Docs/x', ['/work/docs'], { platform: 'darwin', realpath }), true);
  assert.equal(await rootTrusted('/WORK/Docs/x', ['/work/docs'], { platform: 'linux', realpath }), false);
});

test('dirsTrusted: the work tree and every git directory must each be trusted; one outside is enough to refuse', async () => {
  const { dirsTrusted } = require('../../src/core/panel-trust');
  const options = { platform: 'linux', realpath: fakeRealpath() };
  assert.equal(await dirsTrusted(['/work/docs', '/work/docs/.git', '/work/docs/.git'], ['/work/docs'], options), true);
  assert.equal(await dirsTrusted(['/work/docs', '/main/.git/worktrees/wt', '/main/.git'], ['/work/docs'], options), false, 'a linked worktree of a repository elsewhere');
  assert.equal(await dirsTrusted(['/work/docs', '/work/docs/.git', '/main/.git'], ['/work/docs'], options), false, 'only the common directory outside');
  assert.equal(await dirsTrusted(['/work/docs', '/main/.git', '/main/.git'], ['/work/docs', '/main'], options), true, 'both trusted folders open');
  assert.equal(await dirsTrusted([], ['/work/docs'], options), true, 'nothing to check');
});
