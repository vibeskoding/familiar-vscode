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
