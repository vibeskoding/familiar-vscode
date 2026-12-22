'use strict';
// How the header shows the session's folder: home-relative, the parent apart from the last name, the absolute path for the tooltip; Unicode, the home folder
// itself, the root, a trailing separator, a path that merely starts like the home folder, Windows and macOS case rules, and what is not a folder path.
const test = require('node:test');
const assert = require('node:assert/strict');
const { dirParts } = require('../../src/core/header-dir');

const HOME = '/home/u';
// The posix cases name their platform: on a Windows runner the default is Windows, which draws backslashes.
const LINUX = { home: HOME, platform: 'linux' };

test('a folder under the home folder reads ~/..., split into parent and name, with the absolute path', () => {
  assert.deepEqual(dirParts('/home/u/Developer/app', LINUX), { parent: '~/Developer/', name: 'app', full: '/home/u/Developer/app' });
  assert.deepEqual(dirParts('/home/u/app', LINUX), { parent: '~/', name: 'app', full: '/home/u/app' });
});

test('the home folder is ~; the root is its own name; a trailing separator is ignored', () => {
  assert.deepEqual(dirParts('/home/u', LINUX), { parent: '', name: '~', full: '/home/u' });
  assert.deepEqual(dirParts('/home/u/', LINUX), { parent: '', name: '~', full: '/home/u' });
  assert.deepEqual(dirParts('/', LINUX), { parent: '', name: '/', full: '/' });
  assert.deepEqual(dirParts('/opt/x/y/', LINUX), { parent: '/opt/x/', name: 'y', full: '/opt/x/y' });
});

test('a path that only starts like the home folder is not under it (boundary: /home/user2 against /home/user)', () => {
  assert.equal(dirParts('/home/user2/x', { home: '/home/user', platform: 'linux' }).parent, '/home/user2/');
  assert.equal(dirParts('/home/user/x', { home: '/home/user', platform: 'linux' }).parent, '~/');
});

test('Unicode and spaces survive; the comparison is by characters, not bytes', () => {
  assert.deepEqual(dirParts('/home/ü/日本語/プロジェクト 2', { home: '/home/ü', platform: 'linux' }), { parent: '~/日本語/', name: 'プロジェクト 2', full: '/home/ü/日本語/プロジェクト 2' });
});

test('Windows: backslashes and no case; macOS: no case; Linux: case matters', () => {
  assert.deepEqual(dirParts('C:\\Users\\U\\app', { home: 'c:\\users\\u', platform: 'win32' }), { parent: '~\\', name: 'app', full: 'C:\\Users\\U\\app' });
  assert.equal(dirParts('/Users/U/app', { home: '/users/u', platform: 'darwin' }).parent, '~/');
  assert.equal(dirParts('/home/U/app', { home: '/home/u', platform: 'linux' }).parent, '/home/U/');
});

test('what is not an absolute folder path shows nothing', () => {
  for (const bad of [undefined, null, '', 'relative/dir', 5, {}, '~/x']) assert.equal(dirParts(bad, LINUX), null, String(bad));
  assert.deepEqual(dirParts('/home/u/x', { platform: 'linux' }), { parent: '/home/u/', name: 'x', full: '/home/u/x' }, 'no home folder known: the full path');
});
