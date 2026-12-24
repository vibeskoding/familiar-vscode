'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildReport, settingValues, countByState, CLAUDE_PATH_SETTING } = require('../../src/core/diagnostics');
const { STATES } = require('../../src/core/model');

const NOW = Date.UTC(2026, 11, 21, 3, 0, 0);
const PRIVATE_TEXT = '/home/someone/clients/acme-confidential';
const SORT_VALUES = ['nameAsc', 'nameDesc', 'timeDesc'];

const info = (over = {}) => ({
  familiar: '0.9.0',
  vscode: '1.151.1',
  appName: 'Visual Studio Code',
  probe: { ok: true, version: '2.1.353', tested: true },
  platform: 'linux',
  arch: 'x64',
  osRelease: '6.8.0-45-generic',
  remote: undefined,
  trusted: true,
  officialExtension: true,
  settings: [['familiar.pollSeconds', 5], ['familiar.notify', true], ['familiar.sortBy', 'nameAsc', SORT_VALUES]],
  claudePathSet: false,
  counts: { panel: 1, waiting: 2, working: 3 },
  lastErrorClass: undefined,
  heartbeat: { status: 'ok', at: NOW - 3000 },
  ...over,
});

test('the report is one fact per line, in a fixed order', () => {
  assert.equal(buildReport(info(), NOW), [
    'Familiar diagnostics (copied to your clipboard only; nothing was sent anywhere)',
    'Familiar: 0.9.0',
    'Visual Studio Code: 1.151.1 (Visual Studio Code)',
    'Claude Code CLI: 2.1.353 (tested)',
    'CLI probe: ok',
    'Operating system: linux 6.8 x64',
    'Remote: local',
    'Workspace trust: trusted',
    'Official Claude Code extension: installed',
    'Settings:',
    '  familiar.pollSeconds: 5',
    '  familiar.notify: true',
    '  familiar.sortBy: "nameAsc"',
    '  familiar.claudePath: unset',
    'Sessions by state: panel 1, waiting 2, working 3, done 0, stopped 0, saved 0, interrupted 0, rewound 0',
    'Last CLI error class: none',
    'Window heartbeat: ok (3 s ago)',
  ].join('\n'));
});

test('the CLI probe: untested, failed, not finished, and a version that is not one', () => {
  const lines = (probe) => buildReport(info({ probe }), NOW).split('\n').filter((l) => /^(Claude Code CLI|CLI probe)/.test(l));
  assert.deepEqual(lines({ ok: true, version: '2.9.9', tested: false }), ['Claude Code CLI: 2.9.9 (not in the tested list: 2.1.348, 2.1.353 and 2.1.357)', 'CLI probe: ok']);
  assert.deepEqual(lines({ ok: false, code: 'ENOENT' }), ['Claude Code CLI: unknown', 'CLI probe: failed (ENOENT)']);
  assert.deepEqual(lines({ ok: false, code: 'EXIT_1' }), ['Claude Code CLI: unknown', 'CLI probe: failed (EXIT_1)']);
  assert.deepEqual(lines(undefined), ['Claude Code CLI: not checked yet', 'CLI probe: not finished']);
  assert.deepEqual(lines({ ok: false, code: PRIVATE_TEXT }), ['Claude Code CLI: unknown', 'CLI probe: failed (UNKNOWN)']);
  assert.match(lines({ ok: true, version: PRIVATE_TEXT })[0], /^Claude Code CLI: unknown /);
});

test('no field can carry a path or free text, whatever the caller passes', () => {
  const hostile = info({
    familiar: PRIVATE_TEXT, vscode: `${PRIVATE_TEXT}\nInjected: line`, appName: PRIVATE_TEXT, platform: PRIVATE_TEXT, arch: 'x\ny', osRelease: PRIVATE_TEXT,
    remote: PRIVATE_TEXT, lastErrorClass: PRIVATE_TEXT, heartbeat: { status: PRIVATE_TEXT, at: NOW },
    settings: [['familiar.otherFolderOpen', PRIVATE_TEXT, ['ask', 'move']], ['familiar.sortBy', 'Acme-Confidential', SORT_VALUES], ['familiar.free', 'acme', undefined], ['familiar.x', { path: PRIVATE_TEXT }], ['not-familiar.key', 1], [`familiar.${PRIVATE_TEXT}`, 1], [CLAUDE_PATH_SETTING, PRIVATE_TEXT]],
    counts: { panel: PRIVATE_TEXT, waiting: -1, working: 1.5 },
  });
  const text = buildReport(hostile, NOW);
  assert.doesNotMatch(text, /someone|acme|confidential|Injected/);
  assert.deepEqual(text.split('\n').filter((l) => /^(Remote|Last CLI|Window)/.test(l)), ['Remote: other', 'Last CLI error class: UNKNOWN', 'Window heartbeat: unknown (0 s ago)']);
  assert.match(text, /familiar\.otherFolderOpen: other$/m);
  assert.match(text, /familiar\.sortBy: other$/m, 'a word that is not one of the setting\'s values');
  assert.match(text, /familiar\.free: other$/m, 'a string setting without a value list');
  assert.match(text, /familiar\.x: \[not shown\]/);
  assert.doesNotMatch(text, /not-familiar/);
  assert.equal(text.match(/familiar\.claudePath/g).length, 1, 'the path setting is only the set/unset line');
  assert.match(text, /Sessions by state: panel 0, waiting 0, working 0,/);
});

test('familiar.claudePath is reported only as set or unset', () => {
  assert.match(buildReport(info({ claudePathSet: true }), NOW), /^ {2}familiar\.claudePath: set$/m);
  assert.match(buildReport(info({ claudePathSet: false }), NOW), /^ {2}familiar\.claudePath: unset$/m);
});

test('remote kind: local when absent, the kind when it is a short label, other otherwise', () => {
  const remote = (value) => buildReport(info({ remote: value }), NOW).match(/^Remote: (.*)$/m)[1];
  assert.equal(remote(undefined), 'local');
  assert.equal(remote(''), 'local');
  assert.equal(remote('ssh-remote'), 'ssh-remote');
  assert.equal(remote('wsl'), 'wsl');
  assert.equal(remote('a'.repeat(40)), 'a'.repeat(40), 'limit');
  assert.equal(remote('a'.repeat(41)), 'other', 'limit + 1');
  assert.equal(remote('ssh/remote'), 'other');
});

test('workspace trust and the official extension', () => {
  const text = buildReport(info({ trusted: false, officialExtension: false }), NOW);
  assert.match(text, /^Workspace trust: restricted$/m);
  assert.match(text, /^Official Claude Code extension: not installed$/m);
});

test('setting values: booleans and finite numbers as they are, a string only when it is one of the setting\'s values', () => {
  const shown = (value, allowed) => buildReport(info({ settings: [['familiar.k', value, allowed]] }), NOW).match(/^ {2}familiar\.k: (.*)$/m)[1];
  const values = ['folder', 'custom', '', 'a'.repeat(40)];
  assert.equal(shown(true), 'true');
  assert.equal(shown(false), 'false');
  assert.equal(shown(0), '0');
  assert.equal(shown(-1.5), '-1.5');
  for (const value of values) assert.equal(shown(value, values), JSON.stringify(value), `a listed value: ${value}`);
  for (const other of ['Folder', 'folder ', 'fold', 'a'.repeat(41), 'C:\\Users\\x', '/home/x', 'two words', 'üñí']) assert.equal(shown(other, values), 'other', other);
  for (const noList of [undefined, null, [], 'folder', {}]) assert.equal(shown('folder', noList), 'other', `no usable list: ${JSON.stringify(noList)}`);
  for (const hidden of [NaN, Infinity, null, undefined, [], {}, ['folder']]) assert.equal(shown(hidden, values), '[not shown]', String(hidden));
});

test('the operating system line is the platform, release major.minor and architecture, never a kernel suffix', () => {
  const line = (osRelease) => buildReport(info({ osRelease }), NOW).match(/^Operating system: (.*)$/m)[1];
  assert.equal(line('6.8.0-45-generic'), 'linux 6.8 x64');
  assert.equal(line('6.8.0-acme-confidential'), 'linux 6.8 x64', 'a custom localversion');
  assert.equal(line('5.15.153.1-microsoft-standard-WSL2'), 'linux 5.15 x64');
  assert.equal(line('10.0.22631'), 'linux 10.0 x64', 'a Windows build');
  assert.equal(line('24.1.0'), 'linux 24.1 x64', 'a Darwin release');
  assert.equal(line('6.8'), 'linux 6.8 x64');
  for (const bad of ['6', '6.', '.8', 'acme-6.8.0', '12345.1.0', '6.12345.0', PRIVATE_TEXT, '', undefined, null, 6.8]) assert.equal(line(bad), 'linux unknown x64', String(bad));
});

test('settingValues skips claudePath, sorts by key and reads each setting once', () => {
  const read = [];
  const properties = { 'familiar.sortBy': { enum: ['a', 'b'] }, [CLAUDE_PATH_SETTING]: {}, 'familiar.archiveAfterDays': {}, 'other.setting': {}, 'familiar.move.addPreviousFolder': {} };
  const values = settingValues(properties, (key) => { read.push(key); return key.length; });
  assert.deepEqual(values.map(([key]) => key), ['familiar.archiveAfterDays', 'familiar.move.addPreviousFolder', 'familiar.sortBy']);
  assert.deepEqual(read, values.map(([key]) => key), 'claudePath is never read');
  assert.deepEqual(values.map(([, , allowed]) => allowed), [undefined, undefined, ['a', 'b']], 'each setting carries its own value list');
  assert.deepEqual(settingValues(undefined, () => 1), []);
  assert.deepEqual(settingValues({}, () => 1), []);
});

test('countByState counts every state, zero included', () => {
  const counts = countByState([
    { kind: 'background', state: 'working', pid: 1 }, { kind: 'background', state: 'working', pid: 2 }, { kind: 'background', state: 'blocked' },
    { kind: 'background', state: 'done' }, { kind: 'background', state: 'failed' }, { inPanel: true }, { inOtherWindow: true },
    { kind: 'interactive', endState: 'interrupted' }, { kind: 'interactive', rewoundTo: 'x' }, { kind: 'interactive' },
  ]);
  assert.deepEqual(counts, { panel: 2, waiting: 1, working: 2, done: 1, stopped: 1, saved: 1, interrupted: 1, rewound: 1 });
  assert.deepEqual(Object.keys(counts), Object.keys(STATES));
  assert.deepEqual(Object.values(countByState([])), Object.keys(STATES).map(() => 0));
});

test('the heartbeat line: age in seconds, never negative, status checked', () => {
  const line = (heartbeat) => buildReport(info({ heartbeat }), NOW).match(/^Window heartbeat: (.*)$/m)[1];
  assert.equal(line({ status: 'pending' }), 'pending');
  assert.equal(line({ status: 'failed', at: NOW - 61500 }), 'failed (62 s ago)');
  assert.equal(line({ status: 'no-start-key', at: NOW }), 'no-start-key (0 s ago)');
  assert.equal(line({ status: 'ok', at: NOW + 5000 }), 'ok (0 s ago)', 'a clock that moved back');
  assert.equal(line({ status: 'ok', at: NaN }), 'ok');
  assert.equal(line(undefined), 'unknown');
});

test('the last CLI error class is a code, never a message', () => {
  const line = (lastErrorClass) => buildReport(info({ lastErrorClass }), NOW).match(/^Last CLI error class: (.*)$/m)[1];
  assert.equal(line('ENOENT'), 'ENOENT');
  assert.equal(line('EXIT_3'), 'EXIT_3');
  assert.equal(line(undefined), 'none');
  assert.equal(line('claude failed: boom'), 'UNKNOWN');
});
