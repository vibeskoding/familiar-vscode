'use strict';
// Path functions of model.js under every OS flavour (`p` = path.posix / path.win32), runnable on any host.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const m = require('../../src/core/model');

const W = path.win32;
const X = path.posix;

test('isInside with Windows paths: drive, case, prefix and traversal', () => {
  const roots = ['C:\\Users\\x\\p'];
  assert.equal(m.isInside('C:\\Users\\x\\p', roots, W), true);
  assert.equal(m.isInside('C:\\Users\\x\\p\\sub\\deeper', roots, W), true);
  assert.equal(m.isInside('c:\\users\\X\\P\\sub', roots, W), true);
  assert.equal(m.isInside('C:\\Users\\x\\p2', roots, W), false);
  assert.equal(m.isInside('D:\\Users\\x\\p', roots, W), false);
  assert.equal(m.isInside('C:\\Users\\x\\p\\..\\q', roots, W), false);
  assert.equal(m.isInside('C:\\Users\\x\\p\\ü\\日本語', roots, W), true);
  assert.equal(m.isInside(undefined, roots, W), false);
  assert.equal(m.isInside('C:\\Users\\x\\p', [], W), false);
});

test('isInside with posix paths keeps the array form; ..name is a name', () => {
  assert.equal(m.isInside('/w/repo/..x/a', ['/w/repo'], X), true);
  assert.equal(m.isInside('/w/repo/../x', ['/w/repo'], X), false);
  assert.equal(m.isInside('/w/b', ['/w/a', '/w/b'], X), true);
  assert.equal(m.isInside('relative/x', ['/w/repo'], X), false);
});

test('canOpenInPanel: exact folder only, trailing separators and case follow the OS', () => {
  assert.equal(m.canOpenInPanel({ sessionId: 's', cwd: 'C:\\Users\\x\\p\\' }, ['c:\\users\\x\\P'], W), true);
  assert.equal(m.canOpenInPanel({ sessionId: 's', cwd: 'C:\\Users\\x\\p\\sub' }, ['C:\\Users\\x\\p'], W), false);
  assert.equal(m.canOpenInPanel({ sessionId: 's', cwd: '/w/repo/' }, ['/w/repo'], X), true);
  assert.equal(m.canOpenInPanel({ sessionId: 's', cwd: '/w/Repo' }, ['/w/repo'], X), false, 'posix paths are case-sensitive');
  assert.equal(m.canOpenInPanel({ sessionId: 's', cwd: '/w/repo' }, [], X), false);
});

test('relationOf with Windows folders: inside, overlap, outside', () => {
  const f = ['C:\\w\\repo'];
  assert.equal(m.relationOf({ cwd: 'C:\\w\\repo\\x' }, f, W), 'inside');
  assert.equal(m.relationOf({ cwd: 'C:\\w' }, f, W), 'overlap');
  assert.equal(m.relationOf({ cwd: 'C:\\' }, f, W), 'overlap');
  assert.equal(m.relationOf({ cwd: 'C:\\w\\repo2' }, f, W), 'outside');
  assert.equal(m.relationOf({ cwd: 'D:\\w\\repo' }, f, W), 'outside');
});

test('projectDirsUnder: Windows and macOS roots, trailing separator, Unicode', () => {
  const names = ['C--Users-x-p', 'C--Users-x-p-sub', 'C--Users-x-p2', 'C--Users-x-other'];
  assert.deepEqual(m.projectDirsUnder(names, 'C:\\Users\\x\\p', W), ['C--Users-x-p', 'C--Users-x-p-sub']);
  assert.deepEqual(m.projectDirsUnder(names, 'C:\\Users\\x\\p\\', W), ['C--Users-x-p', 'C--Users-x-p-sub']);
  const mac = ['-Users-me-Dev-app', '-Users-me-Dev-app--cache-x', '-Users-me-Dev-apple'];
  assert.deepEqual(m.projectDirsUnder(mac, '/Users/me/Dev/app', X), mac.slice(0, 2));
  assert.deepEqual(m.projectDirsUnder(mac, '/Users/me/Dev/app/', X), mac.slice(0, 2));
  const uni = [m.encodeProjectDir('/w/ü-日本語-😀')];
  assert.deepEqual(m.projectDirsUnder(uni, '/w/ü-日本語-😀', X), uni);
  assert.equal(m.encodeProjectDir('C:\\Users\\x\\p'), 'C--Users-x-p');
});

test('buildProjectTree with Windows paths and a folder named ..x', () => {
  const root = 'C:\\w\\repo';
  const s = (id, cwd) => ({ sessionId: id, name: id, cwd });
  const tree = m.buildProjectTree(root, [s('a', 'C:\\w\\repo'), s('b', 'C:\\w\\repo\\x\\y'), s('c', 'C:\\w\\other'), s('d', 'C:\\w\\repo\\..hidden')], undefined, W);
  assert.equal(tree.name, 'repo');
  assert.deepEqual(tree.sessions.map((x) => x.sessionId), ['a']);
  assert.deepEqual(tree.folders.map((f) => f.name), ['..hidden', 'x/y']);
  assert.equal(tree.folders[1].path, 'C:\\w\\repo\\x\\y');
  assert.equal(m.countSessions(tree), 3, 'the session outside the root is left out');
});
