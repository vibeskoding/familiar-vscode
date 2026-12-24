'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { plainLocalFolder, MAX_FOLDER_CHARS } = require('../../src/core/local-folder');
const noticeOwner = require('../../src/core/notice-owner');

test('plainLocalFolder: a plain local absolute folder passes as it is, a trailing separator included', () => {
  for (const folder of ['/work/app', '/work/app/', '/home/u/My Project', '/srv/\u00e9t\u00e9/\u6587\u4ef6', `/${'a'.repeat(MAX_FOLDER_CHARS - 1)}`]) {
    assert.equal(plainLocalFolder(folder), path.normalize(folder), JSON.stringify(folder.slice(0, 40)));
  }
});

test('plainLocalFolder: shares, device paths, relative or unnormal paths, controls, line separators and over-long values are refused', () => {
  const refused = [
    '//server/share/x', '\\\\server\\share', '/??/C:/x', 'relative/x', './x', '', '/work/../etc', '/work//x',
    '/work/a\u0000b', '/work/a\nb', '/work/a\u007fb', '/work/a\u0085b', '/work/a\u009fb', '/work/a\u2028b', '/work/a\u2029b', '/work/a\u202eb',
    `/${'a'.repeat(MAX_FOLDER_CHARS)}`, undefined, null, 42, ['/work'], { toString: () => '/work' },
  ];
  for (const value of refused) assert.equal(plainLocalFolder(value), undefined, JSON.stringify(String(value)));
});

test('plainLocalFolder: the limit is the folder length, 1,024 passes and 1,025 does not; notice-owner shares the same limit', () => {
  assert.equal(MAX_FOLDER_CHARS, 1024);
  assert.equal(noticeOwner.MAX_FOLDER_CHARS, MAX_FOLDER_CHARS);
  assert.equal(plainLocalFolder(`/${'a'.repeat(1023)}`).length, 1024);
  assert.equal(plainLocalFolder(`/${'a'.repeat(1024)}`), undefined);
});
