'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { historyEntries, labelOf, tabTitle, relativeTime, filterEntries, pageOf, folderOf, isNamed, MAX_ENTRIES } = require('../../src/core/panel-history');

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const MIN = 60000;
const sid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const project = (n, title, ageMin, extra = {}) => ({ sessionId: sid(n), title, lastActivity: NOW - ageMin * MIN, cwd: `/work/p${n}`, ...extra });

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

test('historyEntries: capped at the maximum, keeping the newest (limit - 1, limit, limit + 1)', () => {
  const make = (n) => Array.from({ length: n }, (_, i) => project(i + 1, `s${i}`, i));
  assert.equal(historyEntries(make(MAX_ENTRIES - 1), NOW).length, MAX_ENTRIES - 1);
  assert.equal(historyEntries(make(MAX_ENTRIES), NOW).length, MAX_ENTRIES);
  const over = historyEntries(make(MAX_ENTRIES + 1), NOW);
  assert.equal(over.length, MAX_ENTRIES);
  assert.equal(over[0].label, 's0');
  assert.equal(over[over.length - 1].label, `s${MAX_ENTRIES - 1}`, 'the oldest is the one dropped');
  assert.equal(historyEntries(make(10), NOW, 3).length, 3);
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

const entry = (n, label, cwd = `/work/p${n}`) => ({ sessionId: sid(n), label, cwd, at: NOW - n * MIN, time: `${n}m` });

test('filterEntries: a blank query keeps everything in order; words match the title and the folder name, all of them, any case', async () => {
  const list = [entry(1, 'Docs sweep', '/work/site'), entry(2, 'Fix the build', '/work/api'), entry(3, 'Release notes', '/work/site')];
  assert.equal(await filterEntries(list, ''), list);
  assert.equal(await filterEntries(list, '   '), list);
  const ids = async (q) => (await filterEntries(list, q)).map((e) => e.sessionId);
  assert.deepEqual(await ids('DOCS'), [sid(1)]);
  assert.deepEqual(await ids('site'), [sid(1), sid(3)], 'the folder name counts, the order stays newest first');
  assert.deepEqual(await ids('release site'), [sid(3)], 'every word');
  assert.deepEqual(await ids('docs api'), []);
  assert.deepEqual(await ids('zzz'), []);
});

test('filterEntries: Unicode and accents match without regard to case; a regular expression is plain text', async () => {
  const list = [entry(1, 'Café \u65e5\u672c\u8a9e'), entry(2, 'a.b (c) [d]')];
  assert.equal((await filterEntries(list, 'CAFÉ')).length, 1);
  assert.equal((await filterEntries(list, '\u65e5\u672c')).length, 1);
  assert.equal((await filterEntries(list, '.*')).length, 0);
  assert.equal((await filterEntries(list, '[d]')).length, 1);
});

test('filterEntries: a word that is only in the conversation the index holds matches, and a session without indexed text does not', async () => {
  const list = [entry(1, 'First'), entry(2, 'Second')];
  const messagesOf = async (e) => (e.sessionId === sid(2) ? [{ role: 'you', text: 'rotate the signing key', lower: 'rotate the signing key' }] : []);
  assert.deepEqual((await filterEntries(list, 'signing key', { messagesOf })).map((e) => e.label), ['Second']);
  assert.deepEqual(await filterEntries(list, 'signing key'), [], 'no index: titles only');
  assert.deepEqual((await filterEntries(list, 'first signing', { messagesOf })).length, 0, 'every word must be covered by the title or a message of that session');
});

test('filterEntries: resolves undefined when the answer went stale, before or while it works', async () => {
  const list = Array.from({ length: 600 }, (_, i) => entry(i + 1, `Session ${i}`));
  assert.equal(await filterEntries(list, 'session', { isCancelled: () => true }), undefined);
  let polls = 0;
  assert.equal(await filterEntries(list, 'session', { isCancelled: () => (polls += 1) > 601 }), undefined, 'cancelled in the middle of the match');
});

test('pageOf: the first 100 entries with their row number, label, age and folder; the number is the place in the shown list', () => {
  const list = Array.from({ length: 150 }, (_, i) => entry(i + 1, `S${i}`, `/work/f${i}`));
  const { shown, rows } = pageOf(list);
  assert.equal(shown.length, 100);
  assert.deepEqual(rows[0], { n: 0, label: 'S0', time: '1m', folder: 'f0' });
  assert.deepEqual(rows[99].n, 99);
  assert.equal(pageOf(list, 3).rows.length, 3);
  assert.deepEqual(pageOf([]), { shown: [], rows: [] });
  assert.equal(pageOf([entry(1, 'x'.repeat(500))]).rows[0].label.length, 200, 'a label never exceeds what the protocol allows');
});

test('folderOf and isNamed: the folder name as one line; a row with a name or a title is named, one with only a folder is not', () => {
  assert.equal(folderOf('/work/docs'), 'docs');
  assert.equal(folderOf('/work/docs/'), 'docs');
  assert.equal(folderOf(undefined), '');
  assert.equal(folderOf(5), '');
  assert.equal(isNamed([{ cwd: '/w/x' }]), false);
  assert.equal(isNamed([{ cwd: '/w/x' }, { title: ' \n ' }]), false);
  assert.equal(isNamed([{ cwd: '/w/x' }, { title: 'Real' }]), true);
  assert.equal(isNamed([{ name: 'Named' }]), true);
  assert.equal(isNamed([]), false);
});

test('tabTitle: the label alone for this project and a folder below it; the folder name after it for a parent or an unrelated folder', () => {
  const open = ['/work/app'];
  const row = (cwd, extra = {}) => [{ sessionId: sid(1), name: 'Fix login', cwd, ...extra }];
  assert.equal(tabTitle(row('/work/app'), open), 'Fix login', 'this project');
  assert.equal(tabTitle(row('/work/app/packages/web'), open), 'Fix login', 'a nested project');
  assert.equal(tabTitle(row('/work/other'), open), 'Fix login · other', 'a folder outside every open folder');
  assert.equal(tabTitle(row('/work'), open), 'Fix login · work', 'a parent of an open folder');
  assert.equal(tabTitle(row('/work/app-old'), open), 'Fix login · app-old', 'a sibling that shares a prefix is outside');
});

test('tabTitle: no tag without an open folder, without a usable folder, or when the label already is the folder name', () => {
  assert.equal(tabTitle([{ sessionId: sid(1), name: 'Fix login', cwd: '/work/other' }], []), 'Fix login', 'no folder open: nothing is outside');
  assert.equal(tabTitle([{ sessionId: sid(1), name: 'Fix login' }], ['/work/app']), 'Fix login', 'a session without a folder');
  assert.equal(tabTitle([{ sessionId: sid(1), name: 'Fix login', cwd: 'relative/dir' }], ['/work/app']), 'Fix login', 'a relative path is not a folder');
  assert.equal(tabTitle([{ sessionId: sid(1), cwd: '/work/other' }], ['/work/app']), 'other', 'the label is the folder name already');
  assert.equal(tabTitle([{ sessionId: sid(1), name: 'Fix\nlogin', cwd: '/work/ot\u0007her' }], ['/work/app']), 'Fix login · other', 'control characters are cleaned');
});

test('tabTitle: the first folder found among the rows decides, so a Projects row and a listing row of one session agree', () => {
  const rows = [{ sessionId: sid(1), name: 'Fix login' }, { sessionId: sid(1), cwd: '/work/other' }];
  assert.equal(tabTitle(rows, ['/work/app']), 'Fix login · other');
});
