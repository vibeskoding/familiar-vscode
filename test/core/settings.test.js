'use strict';
// addAdditionalDirectories: after a move, the previous folder goes to `permissions.additionalDirectories` of the project's
// `.claude/settings.local.json`. The file is the user's: only added to, written atomically, and never touched when it
// cannot be used (not JSON, wrong shape, a link, too large). Everything lives under <repo>/.cache.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { addAdditionalDirectories, localSettingsFile, MAX_SETTINGS_BYTES } = require('../../src/core/settings');
const h = require('./helpers');

test.after(h.cleanup);

const POSIX = process.platform !== 'win32';
const MIB = 1024 * 1024;
const NEW_FILE_MODE = 0o600;
const PERMISSION_BITS = 0o777;

/** A fresh project folder under .cache, and the folders around it. */
function setup() {
  const root = h.tempDir('test-settings-');
  const project = path.join(root, 'project');
  fs.mkdirSync(project);
  const other = (name) => path.join(root, name);
  const file = localSettingsFile(project);
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const write = (value) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  };
  /** The names in `<project>/.claude` (a leftover temp file would show up here). */
  const claudeEntries = () => (fs.existsSync(path.dirname(file)) ? fs.readdirSync(path.dirname(file)).sort() : []);
  return { root, project, other, file, read, write, claudeEntries };
}

/** Asserts that `promise` rejects and the file at `file` still holds exactly `before`, with no temp file next to it. */
async function refused(t, promise, pattern, before) {
  await assert.rejects(promise, pattern);
  assert.equal(fs.readFileSync(t.file, 'utf8'), before, 'the file is unchanged');
  assert.deepEqual(t.claudeEntries(), ['settings.local.json'], 'no temp file is left');
}

test('creates .claude/settings.local.json with mode 0600 when it is missing, and returns { file, added, created }', async () => {
  const t = setup();
  const a = t.other('a');
  const result = await addAdditionalDirectories(t.project, [a]);
  assert.deepEqual(result, { file: t.file, added: [a], created: true });
  assert.deepEqual(t.read(), { permissions: { additionalDirectories: [a] } });
  assert.ok(fs.readFileSync(t.file, 'utf8').endsWith('\n'), 'ends with a newline');
  if (POSIX) assert.equal(fs.statSync(t.file).mode & PERMISSION_BITS, NEW_FILE_MODE);
  assert.deepEqual(t.claudeEntries(), ['settings.local.json']);
  assert.equal((await addAdditionalDirectories(t.project, [t.other('b')])).created, false, 'an existing file is not "created"');
});

test('keeps every other key of an existing file and appends to the existing list, in order', async () => {
  const t = setup();
  const [a, b] = [t.other('a'), t.other('b')];
  const before = { model: 'x', env: { K: '1' }, permissions: { allow: ['Bash(ls)'], deny: [], additionalDirectories: [a] }, hooks: { Stop: [] } };
  t.write(before);
  const result = await addAdditionalDirectories(t.project, [b]);
  assert.deepEqual(result.added, [b]);
  assert.deepEqual(t.read(), { ...before, permissions: { ...before.permissions, additionalDirectories: [a, b] } });
  assert.deepEqual(t.claudeEntries(), ['settings.local.json']);
});

test('adds a permissions object and a list to a file that has neither; an existing permissions object keeps its other keys', async () => {
  const t = setup();
  const [a, b] = [t.other('a'), t.other('b')];
  t.write({ theme: 'dark' });
  await addAdditionalDirectories(t.project, [a]);
  assert.deepEqual(t.read(), { theme: 'dark', permissions: { additionalDirectories: [a] } });
  t.write({ permissions: { defaultMode: 'plan' } });
  await addAdditionalDirectories(t.project, [b]);
  assert.deepEqual(t.read(), { permissions: { defaultMode: 'plan', additionalDirectories: [b] } });
});

test('an existing file keeps its mode (a file the user made 0640 stays 0640); non-string list entries are kept as they are', async () => {
  const t = setup();
  const a = t.other('a');
  t.write({ permissions: { additionalDirectories: [42, null, { odd: true }] } });
  if (POSIX) fs.chmodSync(t.file, 0o640);
  await addAdditionalDirectories(t.project, [a]);
  assert.deepEqual(t.read().permissions.additionalDirectories, [42, null, { odd: true }, a]);
  if (POSIX) assert.equal(fs.statSync(t.file).mode & PERMISSION_BITS, 0o640);
});

test('skips a folder already listed, also when written differently (trailing separator, .. segment), and a repeat inside one call', async () => {
  const t = setup();
  const a = t.other('a');
  t.write({ permissions: { additionalDirectories: [a] } });
  const result = await addAdditionalDirectories(t.project, [`${a}${path.sep}`, path.join(t.root, 'x', '..', 'a'), t.other('b'), `${t.other('b')}${path.sep}`, t.other('b')]);
  assert.deepEqual(result.added, [t.other('b')], 'only the new folder, once');
  assert.deepEqual(t.read().permissions.additionalDirectories, [a, t.other('b')]);
});

test('skips the project itself, a folder inside it and a relative path; a sibling whose name starts like the project is added', async () => {
  const t = setup();
  const lookalike = `${t.project}-old`;
  const result = await addAdditionalDirectories(t.project, [
    t.project, `${t.project}${path.sep}`, path.join(t.project, 'sub'), path.join(t.project, 'sub', 'deep'),
    'relative/dir', './here', '..', lookalike,
  ]);
  assert.deepEqual(result.added, [lookalike]);
  assert.deepEqual(t.read().permissions.additionalDirectories, [lookalike]);
});

test('a folder that contains the project, the home folder and a file-system root are never added (far too wide)', async () => {
  const t = setup();
  const result = await addAdditionalDirectories(t.project, [t.root, path.dirname(t.root), path.parse(t.root).root, t.other('home')], { home: t.other('home') });
  assert.deepEqual(result, { file: t.file, added: [], created: false });
  assert.equal(fs.existsSync(t.file), false, 'nothing written');
  const win = await addAdditionalDirectories('C:\\work\\proj', ['C:\\'], { p: path.win32, fsApi: { promises: { lstat: async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); } } } });
  assert.deepEqual(win.added, [], 'a drive root (Windows) is too wide too');
});

test('a .claude that is a link is refused before anything is read or written', { skip: !POSIX && 'symlinks need privileges on Windows' }, async () => {
  const t = setup();
  const elsewhere = t.other('elsewhere');
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(t.project, '.claude'));
  await assert.rejects(addAdditionalDirectories(t.project, [t.other('a')]), /not a real folder/);
  assert.deepEqual(fs.readdirSync(elsewhere), [], 'nothing written through the link');
});

test('a file written by someone else between the read and the write is left as they wrote it (no lost update)', async () => {
  const t = setup();
  t.write({ permissions: { additionalDirectories: [] } });
  const theirs = JSON.stringify({ permissions: { additionalDirectories: ['/theirs'] }, model: 'x' });
  const racing = { promises: new Proxy(fs.promises, { get: (target, key) => (key === 'writeFile'
    ? async (...args) => { await target.writeFile(...args); fs.writeFileSync(t.file, theirs); }
    : target[key]) }) };
  await assert.rejects(addAdditionalDirectories(t.project, [t.other('a')], { fsApi: racing }), /changed while Familiar was adding/);
  assert.equal(fs.readFileSync(t.file, 'utf8'), theirs);
  assert.deepEqual(t.claudeEntries(), ['settings.local.json'], 'no temp file is left');
});

test('nothing to add (empty list, or every folder skipped) returns added [] and neither creates nor rewrites a file', async () => {
  const t = setup();
  assert.deepEqual(await addAdditionalDirectories(t.project, []), { file: t.file, added: [], created: false });
  assert.deepEqual(await addAdditionalDirectories(t.project, [t.project, 'relative']), { file: t.file, added: [], created: false });
  assert.equal(fs.existsSync(path.dirname(t.file)), false, 'no .claude folder was created');
  const original = '{ "permissions": { "additionalDirectories": [ ] } }';
  t.write(original);
  assert.deepEqual((await addAdditionalDirectories(t.project, [])).added, []);
  assert.equal(fs.readFileSync(t.file, 'utf8'), original, 'an unchanged list leaves the bytes (formatting included) alone');
  assert.deepEqual(t.claudeEntries(), ['settings.local.json']);
});

test('Unicode folder names survive the round trip and count as duplicates when repeated', async () => {
  const t = setup();
  const names = ['日本語のフォルダ', 'ünï côdé', 'доброе утро', 'emoji-\u{1F600}', 'a b  c'].map((n) => t.other(n));
  const first = await addAdditionalDirectories(t.project, names);
  assert.deepEqual(first.added, names);
  assert.deepEqual(t.read().permissions.additionalDirectories, names);
  assert.deepEqual((await addAdditionalDirectories(t.project, names)).added, [], 'the same names again add nothing');
  assert.deepEqual(t.read().permissions.additionalDirectories, names);
});

test('a project with Unicode in its path gets its file', async () => {
  const t = setup();
  const project = path.join(t.root, '프로젝트 \u00e9');
  fs.mkdirSync(project);
  const a = t.other('a');
  const result = await addAdditionalDirectories(project, [a]);
  assert.equal(result.file, localSettingsFile(project));
  assert.deepEqual(JSON.parse(fs.readFileSync(result.file, 'utf8')).permissions.additionalDirectories, [a]);
});

test('a relative project path is refused', async () => {
  await assert.rejects(addAdditionalDirectories('relative/project', ['/x']), /must be an absolute path/);
});

test('refuses a file that is not valid JSON (empty, truncated, comments, trailing comma) and leaves it as it is', async () => {
  for (const bad of ['', '{', '{"permissions": {}', '// note\n{}', '{"a": 1,}', 'not json']) {
    const t = setup();
    t.write(bad);
    await refused(t, addAdditionalDirectories(t.project, [t.other('a')]), /is not valid JSON/, bad);
  }
});

test('refuses a root that is not an object (array, null, string, number, boolean)', async () => {
  for (const bad of ['[]', '[{"permissions":{}}]', 'null', '"text"', '7', 'true']) {
    const t = setup();
    t.write(bad);
    await refused(t, addAdditionalDirectories(t.project, [t.other('a')]), /does not hold a settings object/, bad);
  }
});

test('refuses "permissions" that is not an object (array, string, null, number)', async () => {
  for (const value of [[], ['x'], 'allow', null, 5]) {
    const t = setup();
    const bad = JSON.stringify({ permissions: value });
    t.write(bad);
    await refused(t, addAdditionalDirectories(t.project, [t.other('a')]), /"permissions" in .* is not an object/, bad);
  }
});

test('refuses "additionalDirectories" that is not a list (object, string, null, number)', async () => {
  for (const value of [{}, { 0: '/a' }, '/a', null, 1]) {
    const t = setup();
    const bad = JSON.stringify({ permissions: { additionalDirectories: value } });
    t.write(bad);
    await refused(t, addAdditionalDirectories(t.project, [t.other('a')]), /"permissions.additionalDirectories" in .* is not a list/, bad);
  }
});

test('refuses a symlink in place of the file and never writes through it', { skip: !POSIX && 'symlinks need privileges on Windows' }, async () => {
  const t = setup();
  const real = path.join(t.root, 'elsewhere.json');
  fs.writeFileSync(real, '{"keep":true}');
  fs.mkdirSync(path.dirname(t.file), { recursive: true });
  fs.symlinkSync(real, t.file);
  await assert.rejects(addAdditionalDirectories(t.project, [t.other('a')]), /is not a regular file/);
  assert.equal(fs.readFileSync(real, 'utf8'), '{"keep":true}', 'the link target is unchanged');
  assert.equal(fs.lstatSync(t.file).isSymbolicLink(), true, 'the link is still a link');
  assert.deepEqual(t.claudeEntries(), ['settings.local.json']);
  // A dangling link is refused as well (the path exists as a link).
  fs.rmSync(t.file);
  fs.symlinkSync(path.join(t.root, 'does-not-exist.json'), t.file);
  await assert.rejects(addAdditionalDirectories(t.project, [t.other('a')]), /is not a regular file/);
  assert.equal(fs.existsSync(path.join(t.root, 'does-not-exist.json')), false, 'nothing was created behind the link');
});

test('a folder where the file should be is refused', async () => {
  const t = setup();
  fs.mkdirSync(t.file, { recursive: true });
  await assert.rejects(addAdditionalDirectories(t.project, [t.other('a')]), /is not a regular file/);
  assert.equal(fs.statSync(t.file).isDirectory(), true);
});

test('size boundary: a file of exactly 1 MiB is read, one byte more is refused', async () => {
  assert.equal(MAX_SETTINGS_BYTES, MIB);
  const body = '{"permissions":{"additionalDirectories":[]}}';
  const padded = (size) => body + ' '.repeat(size - body.length);
  const ok = setup();
  ok.write(padded(MIB));
  assert.equal(fs.statSync(ok.file).size, MIB);
  const a = ok.other('a');
  assert.deepEqual((await addAdditionalDirectories(ok.project, [a])).added, [a]);
  const big = setup();
  const text = padded(MIB + 1);
  big.write(text);
  assert.equal(fs.statSync(big.file).size, MIB + 1);
  await refused(big, addAdditionalDirectories(big.project, [big.other('a')]), /is larger than 1 MiB/, text);
});

test('a failed write leaves the original file untouched and no temp file behind', async () => {
  const t = setup();
  const before = JSON.stringify({ permissions: { additionalDirectories: [t.other('a')] } });
  t.write(before);
  const failing = { promises: new Proxy(fs.promises, { get: (target, key) => (key === 'rename' ? async () => { throw new Error('disk full'); } : target[key]) }) };
  await refused(t, addAdditionalDirectories(t.project, [t.other('b')], { fsApi: failing }), /disk full/, before);
});

test('a failed write for a new file leaves no file and no temp file behind', async () => {
  const t = setup();
  const failing = { promises: new Proxy(fs.promises, { get: (target, key) => (key === 'rename' ? async () => { throw new Error('disk full'); } : target[key]) }) };
  await assert.rejects(addAdditionalDirectories(t.project, [t.other('a')], { fsApi: failing }), /disk full/);
  assert.equal(fs.existsSync(t.file), false);
  assert.deepEqual(t.claudeEntries(), [], 'no temp file');
});

test('a successful call leaves only the settings file in .claude, also after several calls', async () => {
  const t = setup();
  for (const name of ['a', 'b', 'c']) await addAdditionalDirectories(t.project, [t.other(name)]);
  assert.deepEqual(t.claudeEntries(), ['settings.local.json']);
  assert.deepEqual(t.read().permissions.additionalDirectories, ['a', 'b', 'c'].map(t.other));
});
