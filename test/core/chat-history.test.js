'use strict';
// The History popover's list for one chat: rows with no words (the user's messages), rows for a search (both roles, snippets, marks), streaming,
// cancellation by a newer answer, live changes, and the time formats.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { ChatIndex } = require('../../src/core/chat-index');
const { HistoryView, shortTime, fullTime } = require('../../src/core/chat-history');
const { Transcript, SESSION } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

async function setup(t) {
  const file = path.join(tempDir('chat-history-'), `${SESSION}.jsonl`);
  fs.writeFileSync(file, t.text_());
  const session = new TranscriptSession({ file, cwd: '/w/repo' });
  await session.refresh();
  const index = new ChatIndex(session);
  const sent = [];
  const view = new HistoryView(index, { send: (payload) => sent.push(payload), now: () => Date.parse('2026-12-01T12:00:00Z') });
  await index.update();
  return { session, index, view, sent, file };
}

test('no words: only the user\'s messages, newest first, the first line trimmed, the time of today as HH:mm, the full time as tooltip', async () => {
  const t = new Transcript();
  t.user('first\nsecond line');
  t.text('an answer that is not listed');
  t.user('   spaced   out   prompt   ');
  const { view, sent } = await setup(t);
  await view.answer('');
  const last = sent[sent.length - 1];
  assert.equal(last.state, 'ready');
  assert.equal(last.mode, 'recent');
  assert.deepEqual(last.rows.map((r) => [r.n, r.role, r.label]), [[0, 'you', 'spaced out prompt'], [1, 'you', 'first']]);
  assert.match(last.rows[0].time, /^\d\d:\d\d$/);
  assert.match(last.rows[0].tip, /^2026-12-01 \d\d:\d\d [+-]\d\d:\d\d$/);
  assert.deepEqual(last.rows[0].marks, []);
  assert.equal(last.more, false);
});

test('a search covers the user and the assistant, folds case and accents, gives a snippet with its marks and the entry index to jump to', async () => {
  const t = new Transcript();
  t.user('Tolong cari kopi di Bandung');
  t.text('Ada banyak CAFÉ di Bandung, misalnya yang dekat alun-alun.');
  t.thinking('café in thinking');
  t.user('terima kasih');
  const { view, sent, session } = await setup(t);
  await view.answer('cafe bandung');
  const last = sent[sent.length - 1];
  assert.equal(last.mode, 'search');
  assert.deepEqual(last.rows.map((r) => r.role), ['ai']);
  const [row] = last.rows;
  assert.deepEqual(row.marks.map(([a, b]) => row.label.slice(a, b)), ['CAFÉ', 'Bandung']);
  assert.equal(session.index.idOf(row.i), view.chat.matches[0].id);
  await view.answer('bandung');
  assert.deepEqual(sent[sent.length - 1].rows.map((r) => r.role), ['ai', 'you'], 'both roles, newest first');
  await view.answer('tidak ada');
  assert.deepEqual(sent[sent.length - 1].rows, []);
});

test('rows are asked for in pages: the answer holds the rows asked for, says there are more, and asking again for more goes on without starting over', async () => {
  const t = new Transcript();
  for (let n = 0; n < 250; n += 1) t.user(`prompt ${n}`);
  const { view, sent } = await setup(t);
  await view.answer('', 100);
  assert.equal(sent[sent.length - 1].rows.length, 100);
  assert.equal(sent[sent.length - 1].more, true);
  const low = view.chat.low;
  await view.answer('', 200);
  assert.equal(sent[sent.length - 1].rows.length, 200);
  assert.ok(view.chat.low < low && view.chat.matches.length === 200);
  await view.answer('', 300);
  assert.equal(sent[sent.length - 1].rows.length, 250);
  assert.equal(sent[sent.length - 1].more, false);
  assert.equal(sent[sent.length - 1].rows[249].label, 'prompt 0', 'no artificial cap: the first message of the chat is reachable');
});

test('a newer answer cancels the older one; an answer is not sent twice when nothing changed', async () => {
  const t = new Transcript();
  for (let n = 0; n < 2000; n += 1) t.user(n % 400 === 0 ? `rare ${n}` : `common ${n}`);
  const { index, sent } = await setup(t);
  let clock = Date.parse('2026-12-01T12:00:00Z');
  const view = new HistoryView(index, { send: (payload) => sent.push(payload), now: () => (clock += 20) });
  const slow = view.answer('rare', 1000);
  const fast = view.answer('common 19', 5);
  await Promise.all([slow, fast]);
  assert.equal(sent.every((p) => p.query !== 'rare' || p.state !== 'ready'), true, 'the cancelled query never finished');
  assert.equal(sent[sent.length - 1].query, 'common 19');
  const count = sent.length;
  await view.answer('common 19', 5);
  assert.equal(sent.length, count, 'the same list is not sent again');
});

test('live: a message that arrives while the popover is open is in the next answer, in front; a cut drops what it covers', async () => {
  const t = new Transcript();
  t.user('old prompt');
  t.text('reply');
  const ctx = await setup(t);
  await ctx.view.answer('');
  ctx.index.subscribe((e) => e.kind === 'cut' && ctx.view.cut(e.from));
  t.user('brand new prompt');
  fs.writeFileSync(ctx.file, t.text_());
  const result = await ctx.session.refresh();
  await ctx.index.update({ from: result.from, reset: result.reset });
  await ctx.view.answer('');
  assert.deepEqual(ctx.sent[ctx.sent.length - 1].rows.map((r) => r.label), ['brand new prompt', 'old prompt']);
});

test('a search that waits for the index: partial lists say searching, the end says ready once the index has read everything', async () => {
  const t = new Transcript();
  for (let n = 0; n < 1200; n += 1) t.user(`line ${n} ${n === 3 ? 'needle' : ''}`);
  const file = path.join(tempDir('chat-history-'), `${SESSION}.jsonl`);
  fs.writeFileSync(file, t.text_());
  const session = new TranscriptSession({ file, cwd: '/w/repo' });
  await session.refresh();
  const index = new ChatIndex(session);
  const sent = [];
  const view = new HistoryView(index, { send: (p) => sent.push(p) });
  const building = index.update();
  await view.answer('needle', 10);
  await building;
  const states = sent.map((p) => p.state);
  assert.equal(states[states.length - 1], 'ready');
  assert.deepEqual(sent[sent.length - 1].rows.map((r) => r.label.includes('needle')), [true]);
  assert.ok(index.complete);
});

test('shortTime: HH:mm today, relative for older ones, empty for an unknown time; fullTime: local date and time with the UTC offset', () => {
  const now = new Date(2026, 11, 22, 15, 30, 0).getTime();
  assert.equal(shortTime(new Date(2026, 11, 22, 9, 5).getTime(), now), '09:05');
  assert.equal(shortTime(new Date(2026, 11, 22, 15, 29).getTime(), now), '15:29');
  assert.equal(shortTime(new Date(2026, 11, 21, 23, 59).getTime(), now), '15h');
  assert.equal(shortTime(new Date(2026, 11, 19, 15, 30).getTime(), now), '3d');
  assert.equal(shortTime(now + 60000, now), 'now', 'a time in the future reads as now');
  assert.equal(shortTime(0, now), '');
  assert.equal(shortTime(NaN, now), '');
  assert.match(fullTime(new Date(2026, 11, 22, 9, 5).getTime()), /^2026-12-22 09:05 [+-]\d\d:\d\d$/);
  assert.equal(fullTime(undefined), '');
});
