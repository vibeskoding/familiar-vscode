'use strict';
// The chat text index over a real transcript file (TranscriptSession + ChatIndex + ChatQuery): which records count, folding, huge picture lines,
// the build from the tail, incremental appends and rewrites, and the lazy newest-first query.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { ChatIndex, ChatQuery, BACKFILL_ENTRIES } = require('../../src/core/chat-index');
const fold = require('../../src/core/chat-fold');
const { Transcript, SESSION } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

async function open(t) {
  const file = path.join(tempDir('chat-index-'), `${SESSION}.jsonl`);
  fs.writeFileSync(file, t.text_());
  const session = new TranscriptSession({ file, cwd: '/w/repo' });
  await session.refresh();
  const index = new ChatIndex(session);
  await index.update();
  return { session, index, file };
}

async function append(ctx, t) {
  fs.writeFileSync(ctx.file, t.text_());
  const result = await ctx.session.refresh();
  await ctx.index.update({ from: result.from, reset: result.reset });
  return result;
}

const all = (index) => index.newest(index.count);
const texts = (index) => all(index).map((m) => `${m.role}:${m.text}`);

test('role filtering: prompts, reply text and typed slash commands are kept; thinking, tool calls, tool results, meta, summaries, compaction and notices are not', async () => {
  const t = new Transcript();
  t.user('first prompt');
  t.thinking('private thoughts');
  const call = t.tool('Bash', { command: 'echo secret-input' });
  t.result(call.id, 'secret-output');
  t.text('the answer');
  t.user('<local-command-caveat>hidden</local-command-caveat>', { flags: { isMeta: true } });
  t.user('<command-name>/compact</command-name><command-message>compact</command-message><command-args>keep it short</command-args>');
  t.user('<local-command-stdout>output of a command</local-command-stdout>');
  t.compact();
  t.summary('A summary of the earlier talk');
  t.raw({ type: 'queue-operation', operation: 'enqueue', content: 'queued thing' });
  t.user('after the compaction');
  t.text('a second reply');
  const { index } = await open(t);
  assert.deepEqual(texts(index).reverse(), ['you:first prompt', 'ai:the answer', 'you:/compact keep it short', 'you:after the compaction', 'ai:a second reply']);
  assert.equal(index.complete, true);
  const seen = JSON.stringify(all(index));
  for (const leaked of ['private thoughts', 'secret-input', 'secret-output', 'hidden', 'output of a command', 'A summary', 'queued thing']) assert.equal(seen.includes(leaked), false, leaked);
});

test('items carry the entry index, uuid, role, time, text and its fold; a message before a compaction divider is kept', async () => {
  const t = new Transcript();
  const id = t.user('Selamat pagi, Saya ingin MEMBELI kopi di café');
  t.compact();
  t.user('setelah');
  const { index, session } = await open(t);
  const [after, before] = all(index);
  assert.equal(before.id, id);
  assert.equal(before.role, 'you');
  assert.equal(before.i, 0);
  assert.ok(after.i > before.i);
  assert.equal(before.at, Date.parse('2026-12-01T10:00:01.000Z'));
  assert.equal(before.norm, 'selamat pagi, saya ingin membeli kopi di cafe');
  assert.equal(session.index.entryOfUuid(id), before.i, 'the entry index is the one the page draws it under');
});

test('normalisation: a query finds text without regard to case or accents, in Indonesian and other text; a word may be anywhere; every word is needed', async () => {
  const t = new Transcript();
  t.user('Tolong BUATKAN laporan penjualan bulan Desember');
  t.text('Baik, ini laporan Pénjualan yang Anda minta. Café Münster ada di sana.');
  t.user('unrelated');
  const { index } = await open(t);
  const find = (q) => { const query = new ChatQuery(index, fold.words(q)); query.fill(100); return query.matches.map((m) => m.text.slice(0, 9)); };
  assert.deepEqual(find('penjualan'), ['Baik, ini', 'Tolong BU'], 'newest first; the accent in Pénjualan folds');
  assert.deepEqual(find('LAPORAN desember'), ['Tolong BU']);
  assert.deepEqual(find('cafe munster'), ['Baik, ini']);
  assert.deepEqual(find('tidak ada'), []);
});

test('huge picture lines: the text is found, the picture bytes are never kept, and the index stays small', async () => {
  const t = new Transcript();
  t.user('before');
  const big = 'A'.repeat(3 * 1024 * 1024);
  t.add('user', { message: { role: 'user', content: [{ type: 'text', text: 'Lihat gambar ini [Image #1]' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: big } }] } });
  t.text('Saya lihat sebuah kucing');
  const ctx = await open(t);
  const [reply, picture] = all(ctx.index);
  assert.equal(picture.text, 'Lihat gambar ini');
  assert.equal(picture.pics, 1, 'one image block and its [Image #1] mark are one picture');
  assert.equal(reply.text, 'Saya lihat sebuah kucing');
  assert.ok(JSON.stringify(all(ctx.index)).length < 2000);
});

test('a prompt with only pictures stays (to draw its marker) but never matches a word', async () => {
  const t = new Transcript();
  t.add('user', { message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] } });
  const { index } = await open(t);
  assert.equal(index.count, 1);
  assert.equal(index.itemAt(0).text, '');
  assert.equal(index.newest(5, { role: 'you', text: true }).length, 0);
  const query = new ChatQuery(index, fold.words('x'));
  query.fill(5);
  assert.equal(query.matches.length, 0);
});

test('an empty session: nothing indexed, complete at once, a query drains with no matches', async () => {
  const { index } = await open(new Transcript());
  assert.equal(index.count, 0);
  assert.equal(index.complete, true);
  assert.equal(index.itemAt(0), undefined);
  assert.deepEqual(index.after(-1), []);
  const query = new ChatQuery(index, []);
  assert.deepEqual(query.fill(10), { enough: false, sliced: false, drained: true, building: false });
});

test('built from the tail: the newest messages are ready before the old ones, and a long chat ends up whole in order', async () => {
  const t = new Transcript();
  const total = BACKFILL_ENTRIES * 3 + 7;
  for (let n = 0; n < total; n += 1) t.user(`prompt ${n}`);
  const file = path.join(tempDir('chat-index-'), `${SESSION}.jsonl`);
  fs.writeFileSync(file, t.text_());
  const session = new TranscriptSession({ file, cwd: '/w/repo' });
  await session.refresh();
  const index = new ChatIndex(session);
  const sizes = [];
  index.subscribe((event) => event.kind === 'add' && sizes.push([index.count, index.itemAt(0).text]));
  await index.update();
  assert.equal(sizes[0][1], `prompt ${total - 1}`, 'the first batch holds the newest');
  assert.ok(sizes[0][0] < total, 'the first step did not read everything');
  assert.deepEqual(index.newest(total).map((m) => m.text), Array.from({ length: total }, (_, n) => `prompt ${total - 1 - n}`));
  assert.equal(index.complete, true);
  assert.equal(index.below(5).toString(), String(total - 5), 'position of the first message below entry 5');
});

test('incremental append: new messages are read forward from where it stopped, and nothing already read is read twice', async () => {
  const t = new Transcript();
  t.user('one');
  t.text('reply one');
  const ctx = await open(t);
  const events = [];
  ctx.index.subscribe((e) => events.push(e.kind));
  t.user('two');
  t.text('partial');
  await append(ctx, t);
  assert.deepEqual(texts(ctx.index).reverse(), ['you:one', 'ai:reply one', 'you:two', 'ai:partial']);
  const before = ctx.index.itemAt(0).i;
  t.text('and then more');
  const result = await append(ctx, t);
  assert.equal(result.reset, false);
  assert.equal(ctx.index.itemAt(0).text, 'and then more');
  assert.ok(ctx.index.itemAt(0).i > before);
  assert.equal(ctx.index.count, 5, 'no duplicate');
  assert.equal(new Set(all(ctx.index).map((m) => m.i)).size, 5);
  assert.ok(events.includes('add'));
});

test('a rewrite of the file (a new head) starts the index over and tells the listeners the lot was cut', async () => {
  const t = new Transcript();
  t.user('old one');
  t.user('old two');
  const ctx = await open(t);
  const cuts = [];
  ctx.index.subscribe((e) => e.kind === 'cut' && cuts.push(e.from));
  const fresh = new Transcript({ start: Date.parse('2026-12-02T00:00:00Z') });
  fresh.user('new only');
  fs.writeFileSync(ctx.file, fresh.text_());
  const result = await ctx.session.refresh();
  assert.equal(result.reset, true);
  await ctx.index.update({ from: result.from, reset: result.reset });
  assert.deepEqual(texts(ctx.index), ['you:new only']);
  assert.deepEqual(cuts, [0]);
});

test('a rewind (a branch) cuts the changed entries and reads the new ones; a query keeps its matches below the cut', async () => {
  const t = new Transcript();
  t.user('keep me');
  t.text('reply');
  const fork = t.user('abandoned prompt');
  t.text('abandoned reply');
  const ctx = await open(t);
  const query = new ChatQuery(ctx.index, []);
  query.fill(10);
  assert.equal(query.matches.length, 4);
  ctx.index.subscribe((e) => e.kind === 'cut' && query.cut(e.from));
  t.leaf = t.lines.length ? JSON.parse(t.lines[1]).uuid : null;
  t.user('replacement prompt');
  void fork;
  const result = await append(ctx, t);
  assert.ok(result.from <= 2);
  assert.deepEqual(texts(ctx.index).reverse(), ['you:keep me', 'ai:reply', 'you:replacement prompt']);
  query.fill(10);
  assert.deepEqual(query.matches.map((m) => m.text), ['replacement prompt', 'reply', 'keep me']);
});

test('ChatQuery: lazy newest first (it stops at what was asked for), live newer messages join the front, a cut drops what it covers', async () => {
  const t = new Transcript();
  for (let n = 0; n < 50; n += 1) t.user(n % 5 === 0 ? `needle ${n}` : `hay ${n}`);
  const ctx = await open(t);
  const query = new ChatQuery(ctx.index, fold.words('NEEDLE'));
  const first = query.fill(3);
  assert.equal(first.enough, true);
  assert.deepEqual(query.matches.map((m) => m.text), ['needle 45', 'needle 40', 'needle 35']);
  assert.ok(query.low > 0, 'it did not read the whole chat for three matches');
  t.user('a late needle');
  await append(ctx, t);
  query.fill(4);
  assert.deepEqual(query.matches.map((m) => m.text), ['a late needle', 'needle 45', 'needle 40', 'needle 35']);
  const top = query.matches[0].i;
  query.cut(top);
  assert.deepEqual(query.matches.map((m) => m.text), ['needle 45', 'needle 40', 'needle 35'], 'a cut drops what it covers');
  const more = query.fill(100);
  assert.equal(more.drained, true);
  assert.equal(query.matches.length, 11, 'the index still holds the late needle, so the next fill takes it in again, in its place');
  assert.equal(query.matches[0].text, 'a late needle');
});

test('ChatQuery: a role filter (the user\'s own messages) and a time slice that stops early and resumes where it stopped', async () => {
  const t = new Transcript();
  for (let n = 0; n < 300; n += 1) {
    t.user(`q${n}`);
    t.text(`a${n}`);
  }
  const ctx = await open(t);
  const mine = new ChatQuery(ctx.index, [], { role: 'you' });
  mine.fill(2);
  assert.deepEqual(mine.matches.map((m) => m.text), ['q299', 'q298']);
  const clock = ((n) => () => (n += 100))(0);
  const slow = new ChatQuery(ctx.index, fold.words('a'));
  const step = slow.fill(10000, clock);
  assert.equal(step.sliced, true);
  const seen = slow.low;
  assert.ok(slow.matches.length > 0 && slow.matches.length < 300);
  let rounds = 0;
  while (!slow.fill(10000, clock).drained) rounds += 1;
  assert.ok(rounds > 1 && slow.low < seen, 'it went on from where it stopped');
  assert.equal(slow.matches.length, 300, 'the 300 replies hold the letter a; the prompts hold none');
});

test('cancellation: a disposed index stops reading, and listeners can be removed', async () => {
  const t = new Transcript();
  for (let n = 0; n < BACKFILL_ENTRIES * 2; n += 1) t.user(`p${n}`);
  const file = path.join(tempDir('chat-index-'), `${SESSION}.jsonl`);
  fs.writeFileSync(file, t.text_());
  const session = new TranscriptSession({ file, cwd: '/w/repo' });
  await session.refresh();
  const index = new ChatIndex(session);
  let heard = 0;
  const off = index.subscribe(() => { heard += 1; });
  const running = index.update();
  index.dispose();
  await running;
  assert.ok(index.count < BACKFILL_ENTRIES * 2, 'it stopped before the end');
  off();
  const quiet = heard;
  index.notify({ kind: 'add' });
  assert.equal(heard, quiet);
});

/** A source over a list of texts that counts what it is asked to read. */
function fakeSource(texts = []) {
  const source = {
    epoch: 1, texts, read: 0,
    get size() { return this.texts.length; },
    async textBatch(from, to) {
      const next = Math.min(to, this.size, from + BACKFILL_ENTRIES);
      this.read += next - from;
      return { items: this.texts.slice(from, next).map((text, k) => ({ i: from + k, id: '', role: 'you', at: 0, text, norm: text, pics: 0 })), next };
    },
  };
  return source;
}

test('an index made before the transcript was read builds from the tail: its first batch is the newest, never the oldest', async () => {
  const source = fakeSource();
  const index = new ChatIndex(source);
  await index.update({});
  source.texts = Array.from({ length: BACKFILL_ENTRIES * 2 + 50 }, (_, n) => `p${n}`);
  const newest = [];
  index.subscribe((event) => event.kind === 'add' && newest.push(index.itemAt(0).text));
  await index.update({});
  assert.equal(newest[0], `p${source.size - 1}`);
  assert.equal(index.count, source.size);
});

test('an update that names no change reads nothing again and cuts nothing', async () => {
  const source = fakeSource(['a', 'b', 'c']);
  const index = new ChatIndex(source);
  await index.update({});
  const cuts = [];
  index.subscribe((event) => event.kind === 'cut' && cuts.push(event.from));
  const read = source.read;
  await index.update({});
  await index.update();
  assert.equal(source.read, read);
  assert.deepEqual(cuts, []);
});
