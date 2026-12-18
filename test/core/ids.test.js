'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const ids = require('../../src/core/ids');

const SID = '0b3f1c52-8d4e-4a67-9c21-5e7a1d9f3b48';

test('isSessionId: canonical UUIDs only, any case', () => {
  assert.equal(ids.isSessionId(SID), true);
  assert.equal(ids.isSessionId(SID.toUpperCase()), true);
  for (const bad of [`${SID}0`, SID.slice(1), SID.replace(/-/g, ''), `${SID} `, `../${SID}`, `${SID}\n`, 'zzzzzzzz-8d4e-4a67-9c21-5e7a1d9f3b48', '', undefined, null, 7, {}, [SID]]) {
    assert.equal(ids.isSessionId(bad), false, String(bad));
  }
});

test('isJobId: 6 to 64 hex digits', () => {
  assert.equal(ids.isJobId('99ee0aa8'), true);
  assert.equal(ids.isJobId('ABCDEF'), true);
  assert.equal(ids.isJobId('a'.repeat(64)), true);
  for (const bad of ['a'.repeat(5), 'a'.repeat(65), '99ee0aa8/..', '.draft-1', 'pins.json', '99ee0ag8', '', undefined, 12345678, '99ee0aa8\n']) {
    assert.equal(ids.isJobId(bad), false, String(bad));
  }
});

test('isAbsolutePath: posix, Windows drive and UNC paths; limits', () => {
  assert.equal(ids.isAbsolutePath('/home/u/p', path.posix), true);
  assert.equal(ids.isAbsolutePath('C:\\Users\\x\\p', path.win32), true);
  assert.equal(ids.isAbsolutePath('c:/Users/x', path.win32), true);
  assert.equal(ids.isAbsolutePath('\\\\server\\share\\dir', path.win32), true);
  assert.equal(ids.isAbsolutePath('/home/ü/日本語/😀', path.posix), true);
  for (const bad of ['', 'rel/path', './x', '../x', 'C:foo', 'C:', '\\rooted', '/w\0x', undefined, null, 5]) {
    assert.equal(ids.isAbsolutePath(bad, path.win32), false, String(bad));
  }
  assert.equal(ids.isAbsolutePath('rel/path', path.posix), false);
  assert.equal(ids.isAbsolutePath('/a\0b', path.posix), false);
  assert.equal(ids.isAbsolutePath(`/${'a'.repeat(4095)}`, path.posix), true, '4096 characters');
  assert.equal(ids.isAbsolutePath(`/${'a'.repeat(4096)}`, path.posix), false, '4097 characters');
});

test('isInside: containment without prefix tricks', () => {
  const px = path.posix;
  assert.equal(ids.isInside('/w/repo', '/w/repo', px), true);
  assert.equal(ids.isInside('/w/repo/a/b', '/w/repo', px), true);
  assert.equal(ids.isInside('/w/repo/', '/w/repo', px), true);
  assert.equal(ids.isInside('/w/repo2', '/w/repo', px), false);
  assert.equal(ids.isInside('/w', '/w/repo', px), false);
  assert.equal(ids.isInside('/w/repo/../x', '/w/repo', px), false);
  assert.equal(ids.isInside('/w/repo/..hidden/x', '/w/repo', px), true, '..hidden is a normal name');
  assert.equal(ids.isInside('relative', '/w/repo', px), false);
  assert.equal(ids.isInside('/w/repo/a', 'relative', px), false);
  assert.equal(ids.isInside('/w/repo/a\0', '/w/repo', px), false);
  assert.equal(ids.isInside('/w/repo/日本語/ü', '/w/repo', px), true);
  const w = path.win32;
  assert.equal(ids.isInside('C:\\Users\\x\\p\\a', 'C:\\Users\\x\\p', w), true);
  assert.equal(ids.isInside('c:\\users\\X\\P\\a', 'C:\\Users\\x\\p', w), true, 'Windows paths are case-insensitive');
  assert.equal(ids.isInside('D:\\Users\\x\\p', 'C:\\Users\\x\\p', w), false, 'other drive');
  assert.equal(ids.isInside('C:\\Users\\x\\p2', 'C:\\Users\\x\\p', w), false);
  assert.equal(ids.isInside('C:\\Users\\x\\p\\..\\q', 'C:\\Users\\x\\p', w), false);
  assert.equal(ids.isInside('\\\\srv\\share\\a', '\\\\srv\\share', w), true);
  assert.equal(ids.isInside('\\\\other\\share\\a', '\\\\srv\\share', w), false);
});

test('safeJoin: joins inside the base, throws on every escape', () => {
  const px = path.posix;
  assert.equal(ids.safeJoin('/base', ['projects', 'a b', 'x.jsonl'], px), '/base/projects/a b/x.jsonl');
  assert.equal(ids.safeJoin('/base', ['a/../b'], px), '/base/b');
  assert.equal(ids.safeJoin('/base', [], px), '/base');
  for (const part of ['..', '../x', 'a/../../x', '/etc/passwd', 'C:\\x', 'C:x', 'a\0b']) {
    assert.throws(() => ids.safeJoin('/base', [part], px), /safeJoin/, JSON.stringify(part));
  }
  const w = path.win32;
  assert.equal(ids.safeJoin('C:\\base', ['projects', 'x'], w), 'C:\\base\\projects\\x');
  for (const part of ['..\\x', '..\\..', 'a\\..\\..\\x', 'D:\\x', 'D:x', '\\\\srv\\s\\x', '\\rooted', '/rooted', 'a\0b']) {
    assert.throws(() => ids.safeJoin('C:\\base', [part], w), /safeJoin/, JSON.stringify(part));
  }
  assert.throws(() => ids.safeJoin('relative', ['x'], px), /base/);
  assert.throws(() => ids.safeJoin('/base', 'x', px), /array/);
  assert.throws(() => ids.safeJoin('/base', [5], px), /part/);
});

test('isSafeRel: relative, no traversal, either separator', () => {
  for (const ok of ['projects/-w-repo/x.jsonl', 'jobs/99ee0aa8', 'a b/ü/日本語', '..hidden/x', 'a..b']) assert.equal(ids.isSafeRel(ok), true, ok);
  for (const bad of ['', '..', '../x', 'a/../x', 'a\\..\\x', '/abs', 'C:\\x', 'C:x', '\\\\srv\\s\\x', 'a\0b', undefined, 5, 'a'.repeat(1025)]) {
    assert.equal(ids.isSafeRel(bad), false, JSON.stringify(bad));
  }
});
