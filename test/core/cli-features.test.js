'use strict';
// The one line a user reads when the installed CLI version is not verified: which features are off, and why.
const test = require('node:test');
const assert = require('node:assert/strict');
const { versionNotice } = require('../../src/core/cli-features');
const { untestedNotice } = require('../../src/core/cliversion');

test('a version on no list: the line names the three features that are off and why', () => {
  for (const platform of ['linux', 'darwin']) {
    assert.equal(versionNotice('2.1.358', platform), 'Familiar has not verified Claude Code 2.1.358 yet, so Rewind, '
      + 'card buttons that type into a waiting session and the line-by-line reply are off until a Familiar update.');
  }
});

test('a version tested for replies but with unsigned dialogs: the line leaves the reply out', () => {
  assert.equal(versionNotice('2.1.353', 'linux'), 'Familiar has not verified Claude Code 2.1.353 yet, so Rewind and '
    + 'card buttons that type into a waiting session are off until a Familiar update.');
});

test('a fully verified version has no line', () => {
  for (const version of ['2.1.348', '2.1.357']) {
    for (const platform of ['linux', 'darwin', 'win32']) assert.equal(versionNotice(version, platform), undefined, `${version} ${platform}`);
  }
});

test('where no screen can be read, a version turns nothing off: only the general line for an untested one', () => {
  assert.equal(versionNotice('2.1.358', 'win32'), untestedNotice('2.1.358'));
  assert.equal(versionNotice('2.1.353', 'win32'), undefined);
});
