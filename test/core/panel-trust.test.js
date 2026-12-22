'use strict';
// folderTrust, rootTrusted and dirsTrusted for each platform's path rules. Each rule is tested on every machine: the code takes the
// platform as an argument and picks path.posix or path.win32 itself, so a Windows case needs Windows-style paths, not a Windows host.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { folderTrust, rootTrusted, dirsTrusted, TRUSTED, WINDOW_UNTRUSTED, OUTSIDE } = require('../../src/core/panel-trust');

// The same layout in the notation of each platform.
const POSIX = {
  platform: 'linux', docs: '/work/docs', app: '/work/app', sub: '/work/docs/sub/deeper', old: '/work/docs-old', prefix: '/work/docsx/a',
  other: '/other', top: '/work', escape: '/work/docs/../other', main: '/main/.git', link: '/work/docs/link', alias: '/alias', gone: '/gone',
  upper: '/WORK/Docs/x', lower: '/work/docs',
};
const WIN = {
  platform: 'win32', docs: 'C:\\work\\docs', app: 'C:\\work\\app', sub: 'C:\\work\\docs\\sub\\deeper', old: 'C:\\work\\docs-old', prefix: 'C:\\work\\docsx\\a',
  other: 'D:\\other', top: 'C:\\work', escape: 'C:\\work\\docs\\..\\other', main: 'D:\\main\\.git', link: 'C:\\work\\docs\\link', alias: 'C:\\alias', gone: 'C:\\gone',
  upper: 'c:/WORK/Docs/x', lower: 'C:\\work\\docs',
};
const MAC = { ...POSIX, platform: 'darwin' };
const SETS = { posix: POSIX, win32: WIN };

/** A realpath that maps some paths (a link, a Windows path git printed with `/`) and refuses the paths in `missing`. */
const fakeRealpath = (platform, links = {}, missing = []) => async (p) => {
  if (missing.includes(p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  const native = platform === 'win32' ? path.win32.normalize(p) : p;
  return links[native] || native;
};
const rt = (set, extra = {}) => ({ platform: set.platform, realpath: fakeRealpath(set.platform, extra.links, extra.missing) });

for (const [name, set] of Object.entries(SETS)) {
  const open = { workspaceTrusted: true, folders: [set.docs, set.app], platform: set.platform };

  test(`folderTrust (${name}): a trusted window and a folder inside an open folder is trusted (the folder itself, and below it)`, () => {
    assert.equal(folderTrust(set.docs, open), TRUSTED);
    assert.equal(folderTrust(set.sub, open), TRUSTED);
    assert.equal(folderTrust(set.app, open), TRUSTED);
  });

  test(`folderTrust (${name}): a folder outside the open folders is not covered, siblings with a shared name prefix included`, () => {
    for (const cwd of [set.top, set.old, set.prefix, set.other, set.escape]) assert.equal(folderTrust(cwd, open), OUTSIDE, cwd);
    assert.equal(folderTrust(set.docs, { ...open, folders: [] }), OUTSIDE, 'an empty window has no folder to trust');
  });

  test(`folderTrust (${name}): a window in Restricted Mode is untrusted whatever the folder (trusting the window is the fix)`, () => {
    for (const workspaceTrusted of [false, undefined, null, 'true', 1]) {
      assert.equal(folderTrust(set.docs, { ...open, workspaceTrusted }), WINDOW_UNTRUSTED, String(workspaceTrusted));
      assert.equal(folderTrust(set.other, { ...open, workspaceTrusted }), WINDOW_UNTRUSTED);
    }
  });

  test(`folderTrust (${name}): a missing, relative or oversized folder is outside, never trusted`, () => {
    for (const cwd of [undefined, null, '', 'docs', './docs', '.\\docs', '/a\0b', `${set.top}${path.sep}${'a'.repeat(5000)}`, `/${'a'.repeat(5000)}`, 42]) {
      assert.equal(folderTrust(cwd, open), OUTSIDE, String(cwd).slice(0, 40));
    }
  });

  test(`rootTrusted (${name}): the root equal to a trusted folder, or below it, is trusted`, async () => {
    assert.equal(await rootTrusted(set.docs, [set.docs], rt(set)), true);
    assert.equal(await rootTrusted(set.sub, [set.other, set.docs], rt(set)), true);
  });

  test(`rootTrusted (${name}): a root above the trusted folder, a sibling with a shared prefix and an empty list are not trusted`, async () => {
    for (const root of [set.top, set.old, set.prefix]) assert.equal(await rootTrusted(root, [set.docs], rt(set)), false, root);
    assert.equal(await rootTrusted(set.docs, [], rt(set)), false);
  });

  test(`rootTrusted (${name}): both sides go through realpath, so a link out of the trusted folder does not count and a link into it does`, async () => {
    const links = { [set.link]: set.other, [set.alias]: set.docs };
    assert.equal(await rootTrusted(set.link, [set.docs], rt(set, { links })), false, 'resolves outside');
    assert.equal(await rootTrusted(set.sub, [set.alias], rt(set, { links })), true, 'a trusted folder given by its alias');
  });

  test(`rootTrusted (${name}): a root or a folder that cannot be resolved is not trusted; one bad folder does not hide a good one`, async () => {
    assert.equal(await rootTrusted(set.gone, [set.gone], rt(set, { missing: [set.gone] })), false);
    assert.equal(await rootTrusted(set.docs, [set.gone, set.docs], rt(set, { missing: [set.gone] })), true);
  });

  test(`dirsTrusted (${name}): the work tree and every git directory must each be trusted; one outside is enough to refuse`, async () => {
    const pm = name === 'win32' ? path.win32 : path.posix;
    const git = pm.join(set.docs, '.git');
    const options = rt(set);
    assert.equal(await dirsTrusted([set.docs, git, git], [set.docs], options), true);
    assert.equal(await dirsTrusted([set.docs, set.main, set.main], [set.docs], options), false, 'a linked worktree of a repository elsewhere');
    assert.equal(await dirsTrusted([set.docs, git, set.main], [set.docs], options), false, 'only the common directory outside');
    assert.equal(await dirsTrusted([set.docs, set.main, set.main], [set.docs, pm.dirname(set.main)], options), true, 'both trusted folders open');
    assert.equal(await dirsTrusted([], [set.docs], options), true, 'nothing to check');
  });
}

test('Windows: a path git printed with forward slashes, drive letters of either case and mixed separators are compared by meaning, not by text', async () => {
  const open = { workspaceTrusted: true, folders: ['C:\\Work\\Docs'], platform: 'win32' };
  assert.equal(folderTrust('c:/work/docs/sub', open), TRUSTED, 'forward slashes and lower case');
  assert.equal(folderTrust('C:\\WORK\\DOCS', open), TRUSTED);
  assert.equal(folderTrust('c:\\work\\docs-old', open), OUTSIDE);
  assert.equal(folderTrust('D:\\work\\docs', open), OUTSIDE, 'another drive');
  assert.equal(folderTrust('\\\\server\\share\\docs', open), OUTSIDE, 'a share is not the drive');
  assert.equal(folderTrust('\\work\\docs', open), OUTSIDE, 'a rooted path with no drive is not absolute');
  const realpath = async (p) => path.win32.normalize(p);
  assert.equal(await rootTrusted('C:/Work/Docs/repo', ['c:\\work\\docs'], { platform: 'win32', realpath }), true, 'git prints C:/Work/Docs/repo');
  assert.equal(await rootTrusted('C:/Work', ['c:\\work\\docs'], { platform: 'win32', realpath }), false);
});

test('case folds on macOS and Windows only', async () => {
  assert.equal(folderTrust(POSIX.upper, { workspaceTrusted: true, folders: [POSIX.lower], platform: MAC.platform }), TRUSTED);
  assert.equal(folderTrust(POSIX.upper, { workspaceTrusted: true, folders: [POSIX.lower], platform: 'linux' }), OUTSIDE);
  assert.equal(folderTrust(WIN.upper, { workspaceTrusted: true, folders: [WIN.lower], platform: 'win32' }), TRUSTED);
  assert.equal(await rootTrusted(POSIX.upper, [POSIX.lower], rt(MAC)), true);
  assert.equal(await rootTrusted(POSIX.upper, [POSIX.lower], rt(POSIX)), false);
  assert.equal(await rootTrusted(WIN.upper, [WIN.lower], rt(WIN)), true);
});

test('with no platform given, the machine\'s own rules apply', () => {
  const here = path.resolve('trust-test-folder');
  assert.equal(folderTrust(path.join(here, 'sub'), { workspaceTrusted: true, folders: [here] }), TRUSTED);
  assert.equal(folderTrust(path.dirname(here), { workspaceTrusted: true, folders: [here] }), OUTSIDE);
});
