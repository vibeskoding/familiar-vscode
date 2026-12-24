'use strict';
// A link, a `.git` file or a settings entry that leads to a network share is never followed: on Windows the look itself sends the user's
// credentials. The Windows rules run on every platform with `path.win32` and a fake file system that records every path it is asked about.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const claudeSettings = require('../../src/core/claude-settings');
const { tempDir, cleanup } = require('./helpers');
const { mayReach, realpathNoShare } = require('../../src/core/safe-path');
const { isNetworkPath } = require('../../src/core/path-scan');
const { resolveWritten } = require('../../src/core/file-target');
const { findRepo, readState } = require('../../src/core/git-head');
const { settingsDirs } = require('../../src/core/added-dirs');
const { readFolder } = require('../../src/core/composer-mentions');

test.after(cleanup);

const win = path.win32;
const EVIL = /^[\\/]{2}evil/i;

/** `tree` maps a path to `{ dir: true }`, `{ file: text }` or `{ link: target }`. */
function fake(tree) {
  const asked = [];
  const look = (name) => {
    asked.push(name);
    const node = tree[name] || (win.parse(name).root === name ? { dir: true } : undefined);
    if (!node) throw Object.assign(new Error(name), { code: 'ENOENT' });
    return node;
  };
  const stats = (node) => ({ isDirectory: () => Boolean(node.dir), isFile: () => node.file !== undefined, isSymbolicLink: () => node.link !== undefined });
  const promises = {
    lstat: async (name) => stats(look(name)),
    stat: async (name) => {
      let node = look(name);
      while (node.link !== undefined) node = look(win.resolve(win.dirname(name), node.link));
      return stats(node);
    },
    readlink: async (name) => look(name).link,
    realpath: async (name) => { look(name); return name; },
    open: async (name) => {
      const text = look(name).file;
      return { read: async (buffer) => ({ buffer, bytesRead: buffer.write(text) }), close: async () => {} };
    },
    readFile: async (name) => look(name).file,
  };
  return { fsApi: { promises }, asked, p: win, evil: () => asked.filter((name) => EVIL.test(name)) };
}

const repo = (dot, more = {}) => ({ 'C:\\r': { dir: true }, 'C:\\r\\.git': dot, ...more });

test('a gitdir that names a share is not gone to: no repository, no branch', async () => {
  for (const text of ['gitdir: \\\\evil\\s\\g\n', 'gitdir: //evil/s/g\n']) {
    const f = fake(repo({ file: text }));
    assert.equal(await findRepo('C:\\r', f), undefined, text);
    assert.equal(await readState('C:\\r', f), undefined, text);
    assert.deepEqual(f.evil(), [], text);
  }
});

test('a .git, a gitdir or a HEAD that is a link to a share is not followed', async () => {
  const cases = [
    repo({ link: '\\\\evil\\s\\g' }),
    repo({ file: 'gitdir: C:\\g\n' }, { 'C:\\g': { link: '\\??\\UNC\\evil\\s' } }),
    repo({ dir: true }, { 'C:\\r\\.git\\HEAD': { link: '\\\\?\\UNC\\evil\\s\\HEAD' } }),
  ];
  for (const tree of cases) {
    const f = fake(tree);
    assert.equal(await readState('C:\\r', f), undefined);
    assert.deepEqual(f.evil(), []);
  }
});

test('a local linked worktree and a repository of a session that itself works on a share are still read', async () => {
  const local = fake(repo({ file: 'gitdir: C:\\g\n' }, { 'C:\\g': { dir: true }, 'C:\\g\\HEAD': { file: 'ref: refs/heads/main\n' } }));
  assert.equal((await readState('C:\\r', local)).branch.name, 'main');
  const share = fake({ '\\\\files\\team\\r': { dir: true }, '\\\\files\\team\\r\\.git': { dir: true }, '\\\\files\\team\\r\\.git\\HEAD': { file: 'ref: refs/heads/dev\n' } });
  assert.equal((await readState('\\\\files\\team\\r', share)).branch.name, 'dev');
});

test('realpathNoShare: a link to a share, direct, chained or in the middle of a path, resolves to nothing and the share is never asked', async () => {
  const tree = {
    'C:\\r': { dir: true }, 'C:\\r\\direct': { link: '\\\\evil\\s' }, 'C:\\r\\chain': { link: 'direct' }, 'C:\\r\\rooted': { link: '\\r\\direct' }, 'C:\\r\\ok': { link: 'real' }, 'C:\\r\\real': { file: 'x' },
  };
  for (const name of ['C:\\r\\direct', 'C:\\r\\direct\\a.txt', 'C:\\r\\chain', 'C:\\r\\rooted', '\\\\evil\\s\\a']) {
    const f = fake(tree);
    assert.equal(await realpathNoShare(name, ['C:\\r'], f), undefined, name);
    assert.deepEqual(f.evil(), [], name);
  }
  assert.equal(await realpathNoShare('C:\\r\\ok', ['C:\\r'], fake(tree)), 'C:\\r\\real');
  await assert.rejects(realpathNoShare('C:\\r\\gone', ['C:\\r'], fake(tree)), { code: 'ENOENT' });
});

test('realpathNoShare: a folder of the user that is a link to a share stays reachable, and a mounted volume is a local disk', async () => {
  const tree = { 'C:\\work': { link: '\\\\files\\team\\r' }, '\\\\files\\team\\r\\': { dir: true }, '\\\\files\\team\\r\\a': { file: 'x' } };
  const f = fake(tree);
  f.fsApi.promises.realpath = async (name) => (name === 'C:\\work' ? '\\\\files\\team\\r' : name);
  f.fsApi.promises.lstat = async (name) => ({ isSymbolicLink: () => name === 'C:\\work' });
  assert.equal(await realpathNoShare('C:\\work\\a', ['C:\\work'], f), '\\\\files\\team\\r\\a');
  assert.equal(mayReach('\\\\?\\Volume{0b1c2d3e-0000-0000-0000-100000000000}\\data', [], win), true);
});

test('additionalDirectories: a share that a project\'s settings name is left out, a local folder stays', async () => {
  const listed = JSON.stringify({ permissions: { additionalDirectories: ['\\\\evil\\s', '//evil/s/x', 'C:\\data', '..\\lib'] } });
  const f = fake({ 'C:\\r': { dir: true }, 'C:\\r\\.claude': { dir: true }, 'C:\\r\\.claude\\settings.json': { file: listed } });
  f.fsApi.promises.stat = async () => ({ isFile: () => true, size: listed.length });
  const dirs = await settingsDirs('C:\\r', { configDir: 'C:\\c', projectSettings: true, fsApi: f.fsApi, p: win, home: 'C:\\Users\\u' });
  assert.deepEqual(dirs, ['C:\\data', 'C:\\lib']);
});

test('project settings: a .claude folder or a settings file that is a link to a share is not read', async () => {
  const cases = [
    { 'C:\\r': { dir: true }, 'C:\\r\\.claude': { link: '\\\\evil\\s' } },
    { 'C:\\r': { dir: true }, 'C:\\r\\.claude': { dir: true }, 'C:\\r\\.claude\\settings.json': { link: '//evil/s/a.json' }, 'C:\\r\\.claude\\settings.local.json': { link: '\\??\\UNC\\evil\\s\\b.json' } },
  ];
  for (const tree of cases) {
    const f = fake(tree);
    assert.deepEqual(await settingsDirs('C:\\r', { configDir: 'C:\\c', projectSettings: true, fsApi: f.fsApi, p: win, home: 'C:\\Users\\u' }), []);
    assert.deepEqual(f.evil(), []);
  }
});

/** A `readdir` over a fake tree: `listing` maps a folder to its `[name, kind]` entries; `asked` records the folders read. */
function fakeReaddir(listing) {
  const asked = [];
  const readdir = async (dir) => {
    asked.push(dir);
    return (listing[win.normalize(dir).replace(/\\$/, '')] || []).map(([name, kind]) => ({ name, isDirectory: () => kind === 'dir', isSymbolicLink: () => kind === 'link' }));
  };
  return { readdir, asked };
}

test('@ list: a link to a share is listed as a file and stat is never called for it; a local linked folder stays a folder', async () => {
  const f = fake({
    'C:\\r': { dir: true }, 'C:\\r\\evil': { link: '\\\\evil\\s' }, 'C:\\r\\chain': { link: 'evil' }, 'C:\\r\\unc': { link: '\\??\\UNC\\evil\\s' },
    'C:\\r\\ok': { link: 'C:\\r\\real' }, 'C:\\r\\real': { dir: true },
  });
  const stats = [];
  const stat = async (name) => { stats.push(name); return { isDirectory: () => true }; };
  const { readdir } = fakeReaddir({ 'C:\\r': [['evil', 'link'], ['chain', 'link'], ['unc', 'link'], ['ok', 'link'], ['gone', 'link']] });
  const read = readFolder('C:\\r', { readdir, stat, trusted: ['C:\\r'], fsApi: f.fsApi, p: win });
  await read.done;
  assert.deepEqual(read.entries.map((e) => [e.rel, e.dir]), [['evil', false], ['chain', false], ['unc', false], ['ok', true], ['gone', false]]);
  assert.deepEqual(stats, ['C:\\r\\real'], 'only what realpathNoShare resolved is looked at');
  assert.deepEqual(f.evil(), []);
});

test('@ list: a folder that is itself a link to a share is not read', async () => {
  const f = fake({ 'C:\\r': { dir: true }, 'C:\\r\\added': { link: '\\\\evil\\s' } });
  const { readdir, asked } = fakeReaddir({});
  const read = readFolder('C:\\r\\added', { readdir, trusted: ['C:\\r'], fsApi: f.fsApi, p: win });
  await read.done;
  assert.deepEqual([read.finished, read.entries, asked, f.evil()], [true, [], [], []]);
});

test('project settings: the switches are read from a .claude folder inside the project and not through one that leads to a share', async (t) => {
  const root = tempDir('test-safe-settings-');
  const project = path.join(root, 'p');
  fs.mkdirSync(path.join(root, 'shared'), { recursive: true });
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(root, 'shared', 'settings.json'), '{"ultracode":true}');
  fs.symlinkSync(path.join(root, 'shared'), path.join(project, '.claude'), 'junction');
  const read = () => claudeSettings.read({ configDir: path.join(root, 'config'), cwd: project, trusted: true });
  assert.deepEqual(await read(), { ultracode: true }, 'a local link stays a layout the user may have');
  t.mock.method(fs.promises, 'readlink', async () => '//evil.invalid/share');
  const opened = t.mock.method(fs.promises, 'open');
  assert.deepEqual(await read(), {});
  assert.deepEqual(opened.mock.calls.filter((call) => String(call.arguments[0]).startsWith(project)), []);
});

// The NT form `\??\UNC\` names a share behind a single separator; the other device forms start with two.
const DEVICE_FORMS = ['\\??\\UNC\\evil\\s', '/??/UNC/evil/s', '\\??/UNC/evil/s', '\\\\?\\UNC\\evil\\s', '//?/UNC/evil/s', '\\\\.\\UNC\\evil\\s', '//./UNC/evil/s', '\\\\.\\pipe\\x', '\\??\\C:\\x'];

test('every device form is treated as a network path: not resolved, not reached', async () => {
  for (const form of DEVICE_FORMS) {
    const written = `${form}\\a.txt`;
    assert.equal(isNetworkPath(written), true, written);
    assert.deepEqual(resolveWritten(written, { cwd: 'C:\\r', home: 'C:\\Users\\u' }, win), { refused: true }, written);
    assert.equal(mayReach(written, ['C:\\r'], win), false, written);
    const f = fake({ 'C:\\r': { dir: true } });
    assert.equal(await realpathNoShare(written, ['C:\\r'], f), undefined, written);
    assert.deepEqual(f.asked.filter((name) => name !== 'C:\\r'), [], 'only the trusted folder is looked at: ' + written);
  }
  assert.equal(isNetworkPath('\\??x\\y'), false);
  assert.equal(isNetworkPath('C:\\??\\y'), false);
});

test('a .git file, a link or a HEAD that names a share in the NT form is never gone to', async () => {
  const cases = [
    repo({ file: 'gitdir: \\??\\UNC\\evil\\s\n' }),
    repo({ file: 'gitdir: /??/UNC/evil/s\n' }),
    repo({ file: 'gitdir: C:\\g\n' }, { 'C:\\g': { link: '\\??\\UNC\\evil\\s' } }),
  ];
  for (const tree of cases) {
    const f = fake(tree);
    assert.equal(await readState('C:\\r', f), undefined);
    assert.deepEqual(f.asked.filter((name) => /evil/i.test(name)), []);
  }
});

test('a gitdir or a HEAD whose walk stops with an error is not read', async () => {
  const loop = fake(repo({ file: 'gitdir: C:\\g\n' }, { 'C:\\g': { link: 'C:\\g' } }));
  assert.equal(await readState('C:\\r', loop), undefined);
  assert.equal(await findRepo('C:\\r', loop), undefined);
  assert.ok(!loop.asked.includes('C:\\g\\HEAD'));
});
