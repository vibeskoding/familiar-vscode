'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { parseVersion, compareVersions, channelFor, checkChannel, releaseTitle, releaseNotice } = require('../../tools/release/channel');
const { tempDir, cleanup } = require('../core/helpers');

const SCRIPT = path.resolve(__dirname, '..', '..', 'tools', 'release', 'channel.js');
const log = (...headings) => `# Changelog\n\n## [Unreleased]\n\n${headings.join('\n\nbody\n\n')}\n\nbody\n\n[Unreleased]: https://example.invalid/compare\n`;

test.after(cleanup);

test('parseVersion accepts plain major.minor.patch only', () => {
  assert.deepEqual(parseVersion('0.9.0'), [0, 9, 0]);
  assert.deepEqual(parseVersion('10.20.30'), [10, 20, 30]);
  for (const bad of ['1.0', '1.0.0-rc.1', 'v1.0.0', '01.0.0', '1.0.0+build', '', ' 1.0.0', '1.0.0\n', undefined]) {
    assert.throws(() => parseVersion(bad), /not plain major.minor.patch/, String(bad));
  }
});

test('compareVersions compares numbers, not strings', () => {
  assert.ok(compareVersions('0.10.0', '0.9.9') > 0);
  assert.ok(compareVersions('0.9.9', '1.0.0') < 0);
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
  assert.ok(compareVersions('1.0.10', '1.0.9') > 0);
});

test('channelFor: a dated heading is a regular release', () => {
  assert.deepEqual(channelFor(log('## [1.2.3] - 2026-12-28'), '1.2.3'), { date: '2026-12-28', preRelease: false, label: '' });
  assert.equal(channelFor(log('## [1.2.3] - 2026-12-28   '), '1.2.3').preRelease, false);
});

test('channelFor: the marker makes a pre-release and yields its label', () => {
  const rc = channelFor(log('## [0.9.0] - 2026-12-28 - pre-release: release candidate 1'), '0.9.0');
  assert.deepEqual(rc, { date: '2026-12-28', preRelease: true, label: 'release candidate 1' });
});

test('channelFor: odd spacing, case and CRLF still read as the marker', () => {
  for (const heading of [
    '## [0.9.0] - 2026-12-28 -   pre-release:release candidate 1',
    '## [0.9.0] - 2026-12-28   -\tPre-Release :   release candidate 1   ',
    '## [0.9.0] - 2026-12-28 - PRE-RELEASE: release candidate 1',
  ]) {
    const channel = channelFor(log(heading).replace(/\n/g, '\r\n'), '0.9.0');
    assert.equal(channel.preRelease, true, heading);
    assert.equal(channel.label, 'release candidate 1', heading);
  }
});

test('channelFor: an unknown or malformed suffix is refused, never read as regular', () => {
  for (const suffix of [' - pre release: rc 1', ' - prerelease: rc 1', ' - pre-release rc 1', ' - pre-release:', ' - pre-release:   ', '- pre-release: rc 1', ' - beta', ' (pre-release)', 'x']) {
    assert.throws(() => channelFor(log(`## [0.9.0] - 2026-12-28${suffix}`), '0.9.0'), /unknown suffix|label/, JSON.stringify(suffix));
  }
});

test('channelFor: the label is restricted to safe characters and 60 characters', () => {
  for (const label of ['rc `id`', 'rc $(id)', 'rc; id', 'rc "1"', '-rc', 'a'.repeat(61)]) {
    assert.throws(() => channelFor(log(`## [0.9.0] - 2026-12-28 - pre-release: ${label}`), '0.9.0'), /label/, label);
  }
  assert.equal(channelFor(log(`## [0.9.0] - 2026-12-28 - pre-release: ${'a'.repeat(60)}`), '0.9.0').label.length, 60);
  assert.equal(channelFor(log('## [0.9.0] - 2026-12-28 - pre-release: Release candidate 1 (rc.1)'), '0.9.0').preRelease, true);
});

test('channelFor: a missing, undated, repeated or look-alike heading is refused', () => {
  assert.throws(() => channelFor(log('## [0.9.0] - 2026-12-28'), '0.9.1'), /no dated "## \[0.9.1\]" entry/);
  assert.throws(() => channelFor(log('## [0.9.01] - 2026-12-28'), '0.9.0'), /no dated/);
  assert.throws(() => channelFor(log('## [0.9.0]'), '0.9.0'), /not "## \[0.9.0\] - YYYY-MM-DD"/);
  assert.throws(() => channelFor(log('## [0.9.0] - soon'), '0.9.0'), /not "## \[0.9.0\] - YYYY-MM-DD"/);
  assert.throws(() => channelFor(log('## [0.9.0] - 2026-12-28', '## [0.9.0] - 2026-12-29 - pre-release: rc 1'), '0.9.0'), /2 "## \[0.9.0\]" entries/);
  assert.throws(() => channelFor('', '0.9.0'), /no dated/);
});

test('channelFor: only the heading of the asked version counts', () => {
  const text = log('## [0.9.1] - 2026-12-30 - pre-release: release candidate 2', '## [0.9.0] - 2026-12-28 - pre-release: release candidate 1', '## [0.1.7] - 2026-12-21');
  assert.equal(channelFor(text, '0.1.7').preRelease, false);
  assert.equal(channelFor(text, '0.9.1').label, 'release candidate 2');
});

test('checkChannel: boundaries of the pre-release range [0.7.0, 1.0.0)', () => {
  const ok = [['0.1.7', false], ['0.6.9', false], ['0.7.0', true], ['0.9.0', true], ['0.9.9', true], ['0.10.0', true], ['1.0.0', false], ['1.0.1', false], ['2.3.4', false]];
  for (const [version, pre] of ok) assert.doesNotThrow(() => checkChannel(version, pre), `${version} ${pre}`);
  assert.throws(() => checkChannel('0.6.9', true), /start at 0\.7\.0/);
  assert.throws(() => checkChannel('0.1.8', true), /start at 0\.7\.0/);
  assert.throws(() => checkChannel('1.0.0', true), /remove the marker/);
  assert.throws(() => checkChannel('1.0.1', true), /remove the marker/);
  assert.throws(() => checkChannel('2.0.0', true), /remove the marker/);
  assert.throws(() => checkChannel('0.7.0', false), /no ".*marker/);
  assert.throws(() => checkChannel('0.9.9', false), /would reach the regular channel/);
  assert.throws(() => checkChannel('0.10.0', false), /would reach the regular channel/);
});

test('releaseTitle and releaseNotice carry the stage label', () => {
  const rc = { preRelease: true, label: 'release candidate 1' };
  assert.equal(releaseTitle('0.9.0', rc), 'Familiar 0.9.0 (release candidate 1)');
  assert.equal(releaseTitle('1.0.0', { preRelease: false, label: '' }), 'Familiar 1.0.0');
  assert.match(releaseNotice(rc), /^> \*\*Pre-release: release candidate 1\.\*\*/);
});

/** Runs the CLI against a folder holding package.json and CHANGELOG.md. */
function runCli(version, heading) {
  const root = tempDir('test-release-channel-');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version }));
  fs.writeFileSync(path.join(root, 'CHANGELOG.md'), log(heading));
  try {
    return { code: 0, out: execFileSync('node', [SCRIPT, '--root', root], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (e) {
    return { code: e.status, out: e.stdout, err: e.stderr };
  }
}

test('CLI prints outputs for $GITHUB_OUTPUT, or ::error:: and exit 1', () => {
  const rc = runCli('0.9.0', '## [0.9.0] - 2026-12-28 - pre-release: release candidate 1');
  assert.equal(rc.code, 0);
  assert.equal(rc.out, 'version=0.9.0\nprerelease=true\nlabel=release candidate 1\ntitle=Familiar 0.9.0 (release candidate 1)\n');
  const regular = runCli('1.0.0', '## [1.0.0] - 2027-01-10');
  assert.equal(regular.out, 'version=1.0.0\nprerelease=false\nlabel=\ntitle=Familiar 1.0.0\n');
  const refused = runCli('1.0.0', '## [1.0.0] - 2027-01-10 - pre-release: release candidate 9');
  assert.equal(refused.code, 1);
  assert.equal(refused.out, '');
  assert.match(refused.err, /^::error::Release channel: 1\.0\.0 carries the pre-release marker/);
});
