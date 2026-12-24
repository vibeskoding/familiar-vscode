'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cliversion = require('../../src/core/cliversion');

const REPO = path.resolve(__dirname, '..', '..');
const coded = (code) => Object.assign(new Error('text that must never be reported: /home/someone/secret-project'), { code });

test('parseVersion reads the first line of `claude --version`', () => {
  assert.equal(cliversion.parseVersion('2.1.353 (Claude Code)\n'), '2.1.353');
  assert.equal(cliversion.parseVersion('2.1.348'), '2.1.348');
  assert.equal(cliversion.parseVersion('  2.1.353 (Claude Code)'), '2.1.353', 'leading blanks');
  assert.equal(cliversion.parseVersion('2.1.353\r\n'), '2.1.353', 'CRLF');
  assert.equal(cliversion.parseVersion('3.0.0-beta.1 (Claude Code)'), '3.0.0-beta.1', 'a pre-release suffix');
  assert.equal(cliversion.parseVersion('10.20.30\nsecond line 9.9.9'), '10.20.30', 'only the first line counts');
});

test('parseVersion gives undefined for anything that is not a version line', () => {
  for (const bad of ['', '\n2.1.353', 'v2.1.353', '2.1', '2.1.x', '2.1.353x', '12345.1.1', 'Claude Code 2.1.353', 'Error: not logged in', '٢.١.٣', undefined, null, {}]) {
    assert.equal(cliversion.parseVersion(bad), undefined, JSON.stringify(bad));
  }
  assert.equal(cliversion.parseVersion(`2.1.3-${'a'.repeat(33)}`), undefined, 'a suffix longer than 32 characters');
  assert.equal(cliversion.parseVersion(`2.1.3-${'a'.repeat(32)}`).length, 38, 'a suffix of exactly 32 characters');
});

test('isTested is true for exactly the listed versions', () => {
  for (const v of cliversion.TESTED_CLI_VERSIONS) assert.equal(cliversion.isTested(v), true, v);
  for (const v of ['2.1.347', '2.1.354', '2.1.3480', '2.1.348-beta', '', undefined]) assert.equal(cliversion.isTested(v), false, String(v));
});

test('the tested list is the one SUPPORT.md and the contract fixtures name', () => {
  assert.deepEqual(cliversion.TESTED_CLI_VERSIONS, ['2.1.348', '2.1.353', '2.1.357']);
  assert.match(fs.readFileSync(path.join(REPO, 'SUPPORT.md'), 'utf8'), new RegExp(`Tested with ${cliversion.testedText()}\\.`));
  assert.ok(fs.existsSync(path.join(REPO, 'test', 'fixtures', `claude-${cliversion.TESTED_CLI_VERSIONS[0]}`)), 'fixtures of the first tested version');
});

test('testedText joins any number of versions', () => {
  assert.equal(cliversion.testedText(['1.0.0']), '1.0.0');
  assert.equal(cliversion.testedText(['1.0.0', '1.0.1']), '1.0.0 and 1.0.1');
  assert.equal(cliversion.testedText(['1.0.0', '1.0.1', '1.0.2']), '1.0.0, 1.0.1 and 1.0.2');
  assert.equal(cliversion.testedText([]), '');
});

test('untestedNotice names the tested versions and the installed one, on one line', () => {
  const text = cliversion.untestedNotice('2.9.9');
  assert.match(text, /2\.1\.348, 2\.1\.353 and 2\.1\.357/);
  assert.match(text, /yours is 2\.9\.9\./);
  assert.doesNotMatch(text, /\n/);
});

test('errorClass reports a code and never a message', () => {
  assert.equal(cliversion.errorClass(coded('ENOENT')), 'ENOENT');
  assert.equal(cliversion.errorClass(coded('ETIMEDOUT')), 'ETIMEDOUT');
  assert.equal(cliversion.errorClass(coded('ERR_CHILD_PROCESS_STDIO_MAXBUFFER')), 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER');
  assert.equal(cliversion.errorClass(coded(127)), 'EXIT_127');
  assert.equal(cliversion.errorClass(coded(0)), 'EXIT_0');
  const bad = [coded('enoent'), coded('C:\\Users\\someone\\x'), coded('/home/someone'), coded(1.5), coded(undefined), coded('E'), coded(`E${'X'.repeat(41)}`),
    new Error('boom'), null, undefined, 'ENOENT', {}];
  for (const err of bad) assert.equal(cliversion.errorClass(err), 'UNKNOWN', String(err && err.code));
});

test('probeVersion: tested, untested, failing and version-less outputs', async () => {
  assert.deepEqual(await cliversion.probeVersion(async () => '2.1.353 (Claude Code)\n'), { ok: true, version: '2.1.353', tested: true });
  assert.deepEqual(await cliversion.probeVersion(async () => '2.1.348\n'), { ok: true, version: '2.1.348', tested: true });
  assert.deepEqual(await cliversion.probeVersion(async () => '2.2.0\n'), { ok: true, version: '2.2.0', tested: false });
  assert.deepEqual(await cliversion.probeVersion(async () => { throw coded('ENOENT'); }), { ok: false, code: 'ENOENT' });
  assert.deepEqual(await cliversion.probeVersion(async () => { throw coded(1); }), { ok: false, code: 'EXIT_1' });
  assert.deepEqual(await cliversion.probeVersion(() => { throw new Error('sync throw'); }), { ok: false, code: 'UNKNOWN' }, 'a run that throws before it returns a promise');
  for (const output of ['', 'hello', undefined]) assert.deepEqual(await cliversion.probeVersion(async () => output), { ok: false, code: 'NO_VERSION' });
});

test('supportsCacheTtl: the promptCacheTtl setting exists from 2.1.242; boundaries, a missing or unreadable version and a pre-release', () => {
  for (const [version, expected] of [['2.1.241', false], ['2.1.242', true], ['2.1.243', true], ['2.2.0', true], ['3.0.0', true], ['2.0.999', false], ['1.9.9999', false], ['2.1.348', true], ['2.1.242-beta.1', true], [undefined, false], [null, false], ['', false], ['abc', false], [242, false]]) {
    assert.equal(cliversion.supportsCacheTtl(version), expected, String(version));
  }
});
