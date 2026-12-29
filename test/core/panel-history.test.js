'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { historyEntries, labelOf, tabTitle, untagged, relativeTime, isNamed } = require('../../src/core/panel-history');

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const MIN = 60000;
const sid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const project = (n, title, ageMin, extra = {}) => ({ sessionId: sid(n), title, lastActivity: NOW - ageMin * MIN, cwd: `/work/p${n}`, ...extra });

/** A folder as this platform writes it: Windows paths carry a drive, without which they are refused. */
const abs = (p) => path.resolve(p);

test('relativeTime: now under a minute, minutes, hours and days, each at its edge (limit - 1, limit)', () => {
  const at = (ms) => relativeTime(NOW - ms, NOW);
  assert.equal(at(0), 'now');
  assert.equal(at(59999), 'now');
  assert.equal(at(MIN), '1m');
  assert.equal(at(59 * MIN + 59999), '59m');
  assert.equal(at(60 * MIN), '1h');
  assert.equal(at(23 * 60 * MIN + 59 * MIN), '23h');
  assert.equal(at(24 * 60 * MIN), '1d');
  assert.equal(at(400 * 24 * 60 * MIN), '400d');
});

test('relativeTime: an unknown time is empty and a time in the future reads as now', () => {
  for (const unknown of [undefined, null, 0, -5, NaN, Infinity, '5']) assert.equal(relativeTime(unknown, NOW), '', String(unknown));
  assert.equal(relativeTime(NOW + 5 * MIN, NOW), 'now');
});

test('historyEntries: most recent first, with the relative time', () => {
  const out = historyEntries([project(1, 'Old', 600), project(2, 'New', 3), project(3, 'Middle', 90)], NOW);
  assert.deepEqual(out.map((e) => [e.label, e.time]), [['New', '3m'], ['Middle', '1h'], ['Old', '10h']]);
});

test('historyEntries: a session in the agents listing and in Projects is one entry, with the newest time and the first name found', () => {
  const listing = { sessionId: sid(1), name: 'Docs sweep', kind: 'background', cwd: '/work/docs', updatedAt: NOW - 1 * MIN };
  const out = historyEntries([project(1, 'ai title', 30, { cwd: undefined }), listing], NOW);
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].label, out[0].time, out[0].cwd], ['Docs sweep', '1m', '/work/docs']);
});

test('historyEntries: a working session counts as active now', () => {
  const out = historyEntries([{ sessionId: sid(1), name: 'Busy', status: 'busy', updatedAt: NOW - 500 * MIN }, project(2, 'Idle', 2)], NOW);
  assert.equal(out[0].label, 'Busy');
});

test('historyEntries: leaves out other shapes, continued sessions and empty chats; keeps the rest', () => {
  const rows = [null, undefined, 'x', {}, { sessionId: 'not-a-uuid', title: 'bad' }, project(1, 'continued', 5, { continued: true }),
    { sessionId: sid(2), empty: true, title: 'empty chat' }, { sessionId: sid(3), empty: true, pid: 99, title: 'live empty' }, project(4, 'kept', 8)];
  assert.deepEqual(historyEntries(rows, NOW).map((e) => e.label), ['kept', 'live empty']);
});

test('historyEntries: a title is one clean line (controls, bidi, Unicode); a session with no name shows its folder', () => {
  const out = historyEntries([project(1, ' a\n\u202eb\u0007 日本語 😀 ', 1), { sessionId: sid(2), cwd: '/work/some-folder', lastActivity: NOW - 2 * MIN }, { sessionId: sid(3), lastActivity: NOW - 3 * MIN }], NOW);
  assert.deepEqual(out.map((e) => e.label), ['a b 日本語 😀', 'some-folder', 'session']);
});

test('historyEntries: equal times sort by label; an empty or odd input gives an empty list', () => {
  const out = historyEntries([project(1, 'b', 5), project(2, 'a', 5), project(3, 'c', 5)], NOW);
  assert.deepEqual(out.map((e) => e.label), ['a', 'b', 'c']);
  assert.deepEqual(historyEntries([], NOW), []);
});

test('historyEntries: every session is kept, newest first, whatever the count', () => {
  const make = (n) => Array.from({ length: n }, (_, i) => project(i + 1, `s${i}`, i));
  const many = historyEntries(make(5000), NOW);
  assert.equal(many.length, 5000);
  assert.equal(many[0].label, 's0');
  assert.equal(many[4999].label, 's4999', 'the oldest is kept');
});

test('labelOf: the first name of any row, else the first title, else the folder, else "session" (one rule for the list, the tab and a rename)', () => {
  assert.equal(labelOf([{ title: 'ai title', cwd: '/w/f' }, { name: 'Docs sweep' }]), 'Docs sweep', 'a name beats a title, whichever row comes first');
  assert.equal(labelOf([{ title: ' first\n' }, { title: 'second' }]), 'first');
  assert.equal(labelOf([{ cwd: '/w/some-folder' }, {}]), 'some-folder');
  assert.equal(labelOf([]), 'session');
  assert.equal(labelOf([{ name: '\u202e\u0007 ' }, { title: 'x' }]), 'x', 'a name that cleans to nothing is no name');
  const rows = [project(1, 'ai title', 5), { sessionId: sid(1), name: 'Docs sweep', updatedAt: NOW - MIN }];
  assert.equal(historyEntries(rows, NOW)[0].label, labelOf(rows), 'the list shows what the tab shows');
});

test('isNamed: a row with a name or a title is named, one with only a folder is not', () => {
  assert.equal(isNamed([{ cwd: '/work/docs' }]), false);
  assert.equal(isNamed([{ cwd: '/work/docs' }, { title: 'Docs sweep' }]), true);
  assert.equal(isNamed([{ name: 'Docs' }]), true);
  assert.equal(isNamed([{ name: '  ', title: '\u202e' }]), false);
});

test('tabTitle: the label alone for this project and a folder below it; the folder name after it for a parent or an unrelated folder', () => {
  const open = [abs('/work/app')];
  const row = (cwd, extra = {}) => [{ sessionId: sid(1), name: 'Fix login', cwd, ...extra }];
  assert.equal(tabTitle(row(abs('/work/app')), open), 'Fix login', 'this project');
  assert.equal(tabTitle(row(abs('/work/app/packages/web')), open), 'Fix login', 'a nested project');
  assert.equal(tabTitle(row(abs('/work/other')), open), 'Fix login · other', 'a folder outside every open folder');
  assert.equal(tabTitle(row(abs('/work')), open), 'Fix login · work', 'a parent of an open folder');
  assert.equal(tabTitle(row(abs('/work/app-old')), open), 'Fix login · app-old', 'a sibling that shares a prefix is outside');
});

test('tabTitle: no tag without an open folder, without a usable folder, or when the label already is the folder name', () => {
  assert.equal(tabTitle([{ sessionId: sid(1), name: 'Fix login', cwd: abs('/work/other') }], []), 'Fix login', 'no folder open: nothing is outside');
  assert.equal(tabTitle([{ sessionId: sid(1), name: 'Fix login' }], [abs('/work/app')]), 'Fix login', 'a session without a folder');
  assert.equal(tabTitle([{ sessionId: sid(1), name: 'Fix login', cwd: 'relative/dir' }], [abs('/work/app')]), 'Fix login', 'a relative path is not a folder');
  assert.equal(tabTitle([{ sessionId: sid(1), cwd: abs('/work/other') }], [abs('/work/app')]), 'other', 'the label is the folder name already');
  assert.equal(tabTitle([{ sessionId: sid(1), name: 'Fix\nlogin', cwd: abs('/work/ot\u0007her') }], [abs('/work/app')]), 'Fix login · other', 'control characters are cleaned');
});

test('tabTitle: the first folder found among the rows decides, so a Projects row and a listing row of one session agree', () => {
  const rows = [{ sessionId: sid(1), name: 'Fix login' }, { sessionId: sid(1), cwd: abs('/work/other') }];
  assert.equal(tabTitle(rows, [abs('/work/app')]), 'Fix login · other');
});

test('untagged: takes off the folder tag of a tab title and nothing else', () => {
  const cwd = abs('/other/tools');
  assert.equal(untagged(tabTitle([{ sessionId: 's', name: 'Fix login', cwd }], [abs('/work/app')]), cwd), 'Fix login');
  assert.equal(untagged('Fix login', cwd), 'Fix login', 'no tag');
  assert.equal(untagged('Fix · login', cwd), 'Fix · login', 'a separator of the title itself');
  assert.equal(untagged('Fix login · tools', undefined), 'Fix login · tools', 'no folder known');
});
