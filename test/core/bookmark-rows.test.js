'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const rows = require('../../src/core/bookmark-rows');

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

test('firstLine: Markdown marks are removed (heading, quote, list, emphasis, code ticks, links, images)', () => {
  assert.equal(rows.firstLine('## **Hello** [world](https://example.test) `code`'), 'Hello world code');
  assert.equal(rows.firstLine('> quoted _text_ here'), 'quoted text here');
  assert.equal(rows.firstLine('- [x] done item'), 'done item');
  assert.equal(rows.firstLine('12. numbered'), 'numbered');
  assert.equal(rows.firstLine('![alt text](https://example.test/a.png) after'), 'alt text after');
  assert.equal(rows.firstLine('~~gone~~ and __bold__'), 'gone and bold');
});

test('firstLine: the first line with words; fences, rules and table separators are skipped; blank text gives nothing', () => {
  assert.equal(rows.firstLine('\n\n   \nFirst real line\nsecond'), 'First real line');
  assert.equal(rows.firstLine('```js\nconst a = 1;\n```'), 'const a = 1;');
  assert.equal(rows.firstLine('---\n***\n| --- | :-: |\nAfter the rules'), 'After the rules');
  for (const blank of ['', '   ', '\n\n', '---', '```\n```', undefined, null, 5, {}]) assert.equal(rows.firstLine(blank), '', String(blank));
  assert.equal(rows.firstLine('line one\r\nline two'), 'line one', 'CRLF');
});

test('firstLine: cut at 120 characters with an ellipsis, 120 stays, 121 is cut; Unicode counts code points; a huge single line stays cheap', () => {
  assert.equal(rows.firstLine('x'.repeat(120)).length, 120);
  assert.equal(rows.firstLine('x'.repeat(120)).endsWith('\u2026'), false, '120 is not cut');
  const cut121 = rows.firstLine('x'.repeat(121));
  assert.equal(Array.from(cut121).length, 120);
  assert.ok(cut121.endsWith('\u2026'));
  const emoji = rows.firstLine('\u{1F600}'.repeat(121));
  assert.equal(Array.from(emoji).length, 120);
  assert.ok(!/[\ud800-\udbff]$/.test(emoji), 'no lone surrogate at the end');
  assert.equal(rows.firstLine('\u{1F600}'.repeat(120)), '\u{1F600}'.repeat(120), '120 emoji are kept');
  const started = Date.now();
  assert.equal(Array.from(rows.firstLine('y'.repeat(3000000))).length, 120);
  assert.ok(Date.now() - started < 500, 'only the start of a long line is scanned');
  assert.equal(rows.firstLine('abcdef', 4), 'abc\u2026');
});

test('clockTime: hh:mm for today, yyyy-mm-dd hh:mm for any other day, in local time', () => {
  const now = new Date(2026, 11, 22, 15, 30).getTime();
  assert.equal(rows.clockTime(new Date(2026, 11, 22, 9, 5).getTime(), now), '09:05');
  assert.equal(rows.clockTime(new Date(2026, 11, 22, 0, 0).getTime(), now), '00:00');
  assert.equal(rows.clockTime(new Date(2026, 11, 21, 23, 59).getTime(), now), '2026-12-21 23:59');
  assert.equal(rows.clockTime(new Date(2025, 0, 3, 4, 7).getTime(), now), '2025-01-03 04:07');
  assert.equal(rows.clockTime(new Date(2026, 11, 22, 23, 59).getTime(), new Date(2026, 11, 23, 0, 1).getTime()), '2026-12-22 23:59', 'across midnight it is yesterday');
});

test('agoTime: "{time} ago" for minutes, hours and days; "now" is never "now ago"; unknown time is empty', () => {
  const now = 1000 * DAY;
  assert.equal(rows.agoTime(now - 30000, now), 'now');
  assert.equal(rows.agoTime(now + 5 * MIN, now), 'now', 'the future reads as now');
  assert.equal(rows.agoTime(now - 5 * MIN, now), '5m ago');
  assert.equal(rows.agoTime(now - 59 * MIN, now), '59m ago');
  assert.equal(rows.agoTime(now - HOUR, now), '1h ago');
  assert.equal(rows.agoTime(now - 23 * HOUR, now), '23h ago');
  assert.equal(rows.agoTime(now - DAY, now), '1d ago');
  assert.equal(rows.agoTime(0, now), '');
  assert.equal(rows.agoTime(NaN, now), '');
});

const list = [
  { session: A, id: 'a1', at: 300 },
  { session: B, id: 'b1', at: 100 },
  { session: A, id: 'a2', at: 200 },
  { session: A, id: 'a3', at: 400 },
];

test('scoped: This session is this session only, oldest first; All sessions is everything, newest first; the input is not changed', () => {
  const before = JSON.stringify(list);
  assert.deepEqual(rows.scoped(list, 'this', A).map((b) => b.id), ['a2', 'a1', 'a3']);
  assert.deepEqual(rows.scoped(list, 'all', A).map((b) => b.id), ['a3', 'a1', 'a2', 'b1']);
  assert.deepEqual(rows.scoped(list, 'this', 'nobody'), []);
  assert.deepEqual(rows.scoped([], 'all', A), []);
  assert.equal(JSON.stringify(list), before);
});

test('Refs: a bookmark keeps its ref while it exists, a forgotten one is unknown, an unknown ref gives nothing', () => {
  const refs = new rows.Refs();
  refs.keep(list);
  const first = refs.refOf(list[0]);
  assert.equal(refs.get(first), list[0]);
  refs.keep(list.slice(0, 2));
  assert.equal(refs.refOf(list[0]), first, 'same ref after a rebuild');
  assert.equal(refs.get(refs.refOf(list[1])), list[1]);
  refs.keep(list.slice(1));
  assert.equal(refs.get(first), undefined, 'a removed bookmark has no ref any more');
  refs.keep(list);
  assert.equal(refs.get(first), list[0], 'an Undo gives it its old ref back');
  for (const bad of [undefined, null, 5, {}, '__proto__', 'constructor', 'b999']) assert.equal(refs.get(bad), undefined, String(bad));
  assert.equal(new Set(list.map((b) => refs.refOf(b))).size, list.length, 'refs are unique');
});

test('buildRows: pending rows with title and time, in the order of the scope; a missing title gets the placeholder; a long title is cut', () => {
  const refs = new rows.Refs();
  const now = new Date(2026, 11, 22, 12, 0).getTime();
  const at = (h, m) => new Date(2026, 11, 22, h, m).getTime();
  const marks = [{ session: A, id: 'x', at: at(11, 55) }, { session: B, id: 'y', at: at(9, 15) }];
  const titles = new Map([[A, 'Docs sweep']]);
  const mine = rows.buildRows({ bookmarks: marks, scope: 'this', sessionId: A, titleOf: (id) => titles.get(id), refs, now });
  assert.deepEqual(mine.map(({ first, state, title, time }) => ({ first, state, title, time })), [{ first: null, state: 'pending', title: 'Docs sweep', time: '5m ago' }]);
  const all = rows.buildRows({ bookmarks: marks, scope: 'all', sessionId: A, titleOf: (id) => titles.get(id), refs, now });
  assert.deepEqual(all.map((r) => [r.title, r.time]), [['Docs sweep', '11:55'], ['Untitled session', '09:15']]);
  const long = rows.buildRows({ bookmarks: marks, scope: 'all', sessionId: A, titleOf: () => 't'.repeat(500), refs, now });
  assert.equal(long[0].title.length, 200);
  assert.deepEqual(rows.buildRows({ bookmarks: [], scope: 'all', sessionId: A, titleOf: () => '', refs, now }), []);
});

test('filled: an ok reply gives its first line; a gone reply or session gives none; an unknown state counts as gone', () => {
  assert.deepEqual(rows.filled('r1', { state: 'ok', text: '# Title\nbody' }), { ref: 'r1', state: 'ok', first: 'Title' });
  assert.deepEqual(rows.filled('r1', { state: 'gone' }), { ref: 'r1', state: 'gone', first: null });
  assert.deepEqual(rows.filled('r1', { state: 'nosession' }), { ref: 'r1', state: 'nosession', first: null });
  assert.deepEqual(rows.filled('r1', { state: 'weird' }), { ref: 'r1', state: 'gone', first: null });
  assert.deepEqual(rows.filled('r1', { state: 'ok', text: '' }), { ref: 'r1', state: 'ok', first: '' });
});

test('Refs: the names of bookmarks that left the list are not kept without bound', () => {
  const refs = new rows.Refs();
  for (let i = 0; i < 2500; i += 1) refs.keep([{ session: A, id: `e${i}`, at: i }]);
  assert.ok(refs.byKey.size <= 1001, `kept ${refs.byKey.size}`);
  assert.equal(refs.byRef.size, 1);
});

test('security: a long blank line is read in linear time and rule lines stay rules', () => {
  const started = performance.now();
  assert.equal(rows.firstLine(`${' '.repeat(1999)}x`), 'x');
  assert.ok(performance.now() - started < 50, `${Math.round(performance.now() - started)} ms`);
  for (const rule of ['---', '|---|---|', '  | :-- | --: |  ', '* * *']) assert.equal(rows.firstLine(`${rule}\nafter`), 'after', rule);
});
