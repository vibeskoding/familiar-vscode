'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const target = require('../../src/core/target');
const h = require('./helpers');

test.after(h.cleanup);

const CONTROL = 'its path has control, bidirectional or line-separator characters';

test('syntaxProblem: control, bidi and separator characters, relative and empty input', () => {
  // POSIX-form paths, checked with the POSIX flavour on every OS (a bare `/home/me` is not absolute on Windows).
  const posix = path.posix;
  const syntaxProblem = (value) => target.syntaxProblem(value, posix);
  const dir = '/home/me/proj';
  assert.equal(syntaxProblem(dir), undefined);
  for (const bad of [`${dir}\n/cd /etc`, `${dir}\r`, `${dir}\u0000`, `${dir}\t`, `${dir}\u007f`, `${dir}\u0085`, `${dir}\u009f`, `${dir}\u202a`, `${dir}\u202e`, `${dir}\u2066`, `${dir}\u2069`, `${dir}\u2028`, `${dir}\u2029`]) {
    assert.equal(syntaxProblem(bad), CONTROL, JSON.stringify(bad));
  }
  for (const ok of [`${dir}\u202f`, `${dir}\u2065`, `${dir}\u206a`, `${dir}/ünï cödé 日本 😀`, `${dir}/a b`]) assert.equal(syntaxProblem(ok), undefined, JSON.stringify(ok));
  for (const rel of ['proj', './proj', '../proj', '~/proj']) assert.equal(syntaxProblem(rel), 'its path is not absolute', rel);
  for (const none of ['', undefined, null, 5, {}]) assert.equal(syntaxProblem(none), 'it is not a folder path');
  assert.equal(syntaxProblem(`/${'a'.repeat(4100)}`), 'its path is not absolute', 'over the length limit');
});

test('N-8: a move target with zero-width, bidi-mark or other invisible characters is refused; the joiners of emoji and scripts are not', () => {
  const targetProblem = (value) => target.targetProblem(value, path.posix);
  const dir = '/home/me/proj';
  for (const cp of [0x200b, 0x200e, 0x200f, 0x061c, 0x2060, 0x2064, 0x00ad, 0xfeff, 0xe0041]) {
    assert.equal(targetProblem(`${dir}${String.fromCodePoint(cp)}`), CONTROL, `U+${cp.toString(16).toUpperCase()}`);
    assert.equal(targetProblem(`${dir}/a${String.fromCodePoint(cp)}b`), CONTROL, `inside a name: U+${cp.toString(16).toUpperCase()}`);
  }
  for (const ok of [`${dir}/👨\u200d💻`, `${dir}/\u0646\u200c\u0645`, `${dir}/\u2065`]) assert.equal(targetProblem(ok), undefined, JSON.stringify(ok));
  // The strict rule includes the plain one.
  for (const bad of [`${dir}\n`, `${dir}\u202e`, `${dir}\u2028`]) assert.equal(targetProblem(bad), CONTROL, JSON.stringify(bad));
  assert.equal(targetProblem('proj'), 'its path is not absolute');
  assert.equal(targetProblem(5), 'it is not a folder path');
});

test('B-2: the folder a session lives in keeps the plain rule: invisible characters in its name do not stop a move out of it', async () => {
  const syntaxProblem = (value) => target.syntaxProblem(value, path.posix);
  for (const cp of [0x200b, 0x200e, 0x200f, 0x061c, 0x2060, 0x2064, 0x00ad, 0xfeff, 0xe0041]) {
    const name = `a${String.fromCodePoint(cp)}b`;
    assert.equal(syntaxProblem(`/home/me/${name}`), undefined, `syntaxProblem U+${cp.toString(16).toUpperCase()}`);
    const real = path.join(fs.realpathSync(h.tempDir('test-target-')), name);
    fs.mkdirSync(real);
    assert.equal(target.cannotRecreate(real), undefined, `cannotRecreate U+${cp.toString(16).toUpperCase()}`);
    assert.deepEqual(await target.withFolder(real, async () => 'ran'), { result: 'ran', recreated: false, left: false }, `withFolder U+${cp.toString(16).toUpperCase()}`);
    assert.equal((await target.resolveTarget(real)).reason, CONTROL, `as a target U+${cp.toString(16).toUpperCase()}`);
  }
});

test('syntaxProblem with Windows paths: drive and UNC are absolute, a bare root or relative path is not', () => {
  const w = path.win32;
  assert.equal(target.syntaxProblem('C:\\Users\\me\\My Project', w), undefined);
  assert.equal(target.syntaxProblem('c:/Users/me', w), undefined);
  assert.equal(target.syntaxProblem('\\\\server\\share\\app', w), undefined);
  assert.equal(target.syntaxProblem('\\Users\\me', w), 'its path is not absolute');
  assert.equal(target.syntaxProblem('Users\\me', w), 'its path is not absolute');
  assert.equal(target.syntaxProblem('C:\\Users\\me\n', w), CONTROL);
  assert.equal(target.syntaxProblem('C:\\Users\\me\u202e', w), CONTROL);
});

test('resolveTarget: a real directory gives its real path; a symlink to one is resolved', async () => {
  const dir = fs.realpathSync(h.tempDir('test-target-'));
  const real = path.join(dir, 'real');
  fs.mkdirSync(real);
  const link = path.join(dir, 'link');
  fs.symlinkSync(real, link, 'dir');
  assert.deepEqual(await target.resolveTarget(real), { ok: true, folder: real });
  assert.deepEqual(await target.resolveTarget(link), { ok: true, folder: real });
});

test('resolveTarget refuses a missing path, a file, a link to a file, a dangling link and bad syntax, with reasons that never echo the input', async () => {
  const dir = fs.realpathSync(h.tempDir('test-target-'));
  const file = path.join(dir, 'f.txt');
  fs.writeFileSync(file, 'x');
  const fileLink = path.join(dir, 'file-link');
  fs.symlinkSync(file, fileLink);
  const dangling = path.join(dir, 'dangling');
  fs.symlinkSync(path.join(dir, 'nowhere'), dangling);
  const cases = [
    [path.join(dir, 'missing'), 'the folder does not exist or cannot be read'],
    [dangling, 'the folder does not exist or cannot be read'],
    [file, 'it is not a folder'],
    [fileLink, 'it is not a folder'],
    ['relative', 'its path is not absolute'],
    [`${dir}/x\n/cd /etc`, CONTROL],
  ];
  for (const [input, reason] of cases) {
    const result = await target.resolveTarget(input);
    assert.deepEqual(result, { ok: false, reason }, JSON.stringify(input));
    assert.equal(result.reason.includes(dir), false);
  }
});

test('resolveTarget refuses a link whose real path has a line break, and works with a Windows path flavour and a stand-in fs', async () => {
  const bad = { promises: { realpath: async () => '/real/dir\n/cd /etc', stat: async () => ({ isDirectory: () => true }) } };
  assert.deepEqual(await target.resolveTarget('/link', { fsApi: bad, p: path.posix }), { ok: false, reason: CONTROL });
  const win = { promises: { realpath: async (p) => p.replace('c:/', 'C:\\').replace(/\//g, '\\'), stat: async () => ({ isDirectory: () => true }) } };
  assert.deepEqual(await target.resolveTarget('c:/Users/me/proj', { fsApi: win, p: path.win32 }), { ok: true, folder: 'C:\\Users\\me\\proj' });
  assert.deepEqual(await target.resolveTarget('C:\\Users\\me\n', { fsApi: win, p: path.win32 }), { ok: false, reason: CONTROL });
  assert.deepEqual(await target.resolveTarget('\\relative', { fsApi: win, p: path.win32 }), { ok: false, reason: 'its path is not absolute' });
});

test('withFolder: an existing folder is used as it is, nothing is created or removed', async () => {
  const dir = h.tempDir();
  const out = await target.withFolder(dir, async () => 'ran');
  assert.deepEqual(out, { result: 'ran', recreated: false, left: false });
  assert.equal(fs.existsSync(dir), true);
});

test('withFolder: a missing folder and its missing parents exist only during the call; parents that existed stay', async () => {
  const base = h.tempDir();
  const dir = path.join(base, 'renamed', 'project');
  let during;
  const out = await target.withFolder(dir, async () => {
    during = fs.statSync(dir).isDirectory();
    return 42;
  });
  assert.equal(during, true);
  assert.deepEqual(out, { result: 42, recreated: true, left: false });
  assert.equal(fs.existsSync(path.join(base, 'renamed')), false, 'the created parent is removed too');
  assert.equal(fs.existsSync(base), true, 'what existed before stays');
});

test('withFolder: content written into the recreated folder is never removed: the folder stays and `left` says so', async () => {
  const base = h.tempDir();
  const dir = path.join(base, 'p', 'q');
  const out = await target.withFolder(dir, async () => fs.writeFileSync(path.join(dir, 'keep.txt'), 'x'));
  assert.equal(out.left, true);
  assert.equal(fs.readFileSync(path.join(dir, 'keep.txt'), 'utf8'), 'x');
});

test('withFolder: a failing call still removes the recreated folder and rethrows; a bad path is refused before anything is created', async () => {
  const base = h.tempDir();
  const dir = path.join(base, 'x', 'y');
  await assert.rejects(target.withFolder(dir, async () => { throw new Error('boom'); }), /boom/);
  assert.equal(fs.existsSync(path.join(base, 'x')), false);
  await assert.rejects(target.withFolder(`${base}/z\n/cd /etc`, async () => assert.fail('must not run')), /cannot use the folder/);
  await assert.rejects(target.withFolder('relative/dir', async () => assert.fail('must not run')), /not absolute/);
  assert.deepEqual(fs.readdirSync(base), [], 'nothing was created');
});

test('withFolder: refuses a path that is a file now, a folder with nothing of its path below the root, and a network path', async () => {
  const base = h.tempDir();
  const file = path.join(base, 'was-a-folder');
  fs.writeFileSync(file, '');
  await assert.rejects(target.withFolder(file, async () => assert.fail('must not run')), /is not a folder any more/);
  await assert.rejects(target.withFolder(path.join(file, 'below'), async () => assert.fail('must not run')), /is not a folder/);
  // A drive that is not mounted: its root does not exist (a stub file system where nothing exists).
  const nothing = { ...fs, statSync: () => { throw Object.assign(new Error('no'), { code: 'ENOENT' }); }, promises: { ...fs.promises, mkdir: async () => assert.fail('must not create') } };
  await assert.rejects(target.withFolder('D:\\work\\proj', async () => assert.fail('must not run'), { fsApi: nothing, p: path.win32 }), /drive D:\\ is not available/);
  const win = (value) => target.standInProblem(value, { fsApi: { ...fs, statSync: () => ({ isDirectory: () => true }) }, p: path.win32 });
  assert.equal(win('\\\\server\\share\\proj'), 'it is on a network path');
  assert.equal(win('//server/share/proj'), 'it is on a network path');
  assert.equal(win('\\\\?\\UNC\\server\\share\\proj'), 'it is on a network path');
  assert.equal(win('\\\\?\\C:\\work\\proj'), undefined, 'the local long-path form is not a network path');
  assert.equal(win('C:\\proj'), undefined, 'a folder right below an existing drive root can stand in');
  assert.equal(target.standInProblem(path.join(base, 'a', 'b')), undefined);
  assert.equal(target.cannotRecreate(file), `${file} is not a folder any more`);
  assert.equal(target.cannotRecreate('relative/dir'), 'its path is not absolute');
});

test('withFolder: a recreated folder that cannot be removed (busy) is reported as left, never forced', async () => {
  const base = h.tempDir();
  const dir = path.join(base, 'busy');
  const busy = { ...fs, statSync: fs.statSync, promises: { ...fs.promises, rmdir: async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } } };
  const out = await target.withFolder(dir, async () => 'ok', { fsApi: busy });
  assert.deepEqual(out, { result: 'ok', recreated: true, left: true });
  assert.equal(fs.existsSync(dir), true);
});

test('withFolder: stand-ins run one at a time across callers, so sibling folders under one missing parent never pull it away', async () => {
  const base = h.tempDir();
  const parent = path.join(base, 'gone');
  const seen = [];
  let active = 0;
  let most = 0;
  const use = (name) => target.withFolder(path.join(parent, name), async () => {
    active += 1;
    most = Math.max(most, active);
    await new Promise((r) => setTimeout(r, 20));
    seen.push(fs.existsSync(path.join(parent, name)));
    active -= 1;
  });
  const failing = target.withFolder(path.join(parent, 'x'), async () => { throw new Error('boom'); });
  await Promise.all([use('b'), use('c'), use('b'), assert.rejects(failing, /boom/)]);
  assert.deepEqual(seen, [true, true, true]);
  assert.equal(most, 1);
  assert.equal(fs.existsSync(parent), false, 'nothing is left behind');
});

test('withFolder removes only the levels it created, even when mkdir reports the first one in another spelling (Windows)', async () => {
  const base = h.tempDir();
  const dir = path.join(base, 'x', 'y');
  // On Windows the path mkdir returns need not equal the joined path character for character.
  const respelling = { ...fs, statSync: fs.statSync, promises: { ...fs.promises, mkdir: async (...args) => String(await fs.promises.mkdir(...args)).toUpperCase() } };
  const out = await target.withFolder(dir, async () => fs.existsSync(dir), { fsApi: respelling });
  assert.deepEqual(out, { result: true, recreated: true, left: false });
  assert.equal(fs.existsSync(path.join(base, 'x')), false, 'the created levels are gone');
  assert.equal(fs.existsSync(base), true, 'the empty parent that existed before stays');
});
