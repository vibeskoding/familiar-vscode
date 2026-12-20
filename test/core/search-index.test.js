'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { SearchIndex } = require('../../src/core/search');
const h = require('./helpers');

test.after(h.cleanup);

/** A transcript with `n` messages "<tag> <i>" of `size` characters each (alternating prompt and reply). */
function transcript(dir, name, { n = 3, size = 10, tag = name } = {}) {
  const file = path.join(dir, `${name}.jsonl`);
  const lines = [];
  for (let i = 0; i < n; i += 1) {
    const text = `${tag} ${i} `.padEnd(size, 'x');
    lines.push(i % 2 === 0 ? h.user(text) : h.assistant(text));
  }
  h.writeJsonl(file, lines);
  return file;
}

test('messages: prompts and replies only, with a normalized copy; missing and empty files give []', async () => {
  const dir = h.tempDir();
  const file = path.join(dir, 'a.jsonl');
  h.writeJsonl(file, [
    h.user('Café 日本語 😀'), h.assistant('Réponse'), { type: 'user', message: { content: [{ type: 'tool_result', content: 'tool out' }] } },
    h.user('<command-name>/x</command-name>'), h.user('meta', { isMeta: true }), h.user('side', { isSidechain: true }), 'not json {', { type: 'last-prompt' },
  ]);
  const index = new SearchIndex();
  const got = await index.messages(file);
  assert.deepEqual(got.map((m) => [m.role, m.text, m.lower]), [['you', 'Café 日本語 😀', 'cafe 日本語 😀'], ['claude', 'Réponse', 'reponse']]);
  assert.deepEqual(await index.messages(path.join(dir, 'missing.jsonl')), []);
  fs.writeFileSync(path.join(dir, 'empty.jsonl'), '');
  assert.deepEqual(await index.messages(path.join(dir, 'empty.jsonl')), []);
  assert.deepEqual(index.stats().files, 2);
});

test('messages: cached by (mtime, size), concurrent reads share one load', async () => {
  const dir = h.tempDir();
  const file = transcript(dir, 'a', { n: 2 });
  fs.utimesSync(file, 1000, 1000);
  const index = new SearchIndex();
  const [x, y] = [index.messages(file), index.messages(file)];
  const first = await x;
  assert.equal(await y, first, 'one in-flight load: both callers got the very same array');
  assert.equal(await index.messages(file), first, 'same array from the cache');
  const original = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, original.replace('a 0', 'b 0'));
  fs.utimesSync(file, 1000, 1000);
  assert.equal((await index.messages(file))[0].text.startsWith('a 0'), true, 'same mtime and size: cached');
  fs.utimesSync(file, 2000, 2000);
  assert.equal((await index.messages(file))[0].text.startsWith('b 0'), true, 'new mtime: re-read');
  fs.appendFileSync(file, `${JSON.stringify(h.user('appended'))}\n`);
  assert.equal((await index.messages(file)).length, 3, 'new size: re-read');
  fs.rmSync(file);
  assert.deepEqual(await index.messages(file), []);
  assert.equal(index.stats().files, 0, 'a vanished file leaves the index');
});

test('per-file cap keeps only the newest messages up to maxFileBytes of text', async () => {
  const dir = h.tempDir();
  const file = transcript(dir, 'big', { n: 10, size: 100, tag: 'm' });
  const cost = (await new SearchIndex().messages(file)).reduce((n, m) => n + 2 * (m.text.length + m.lower.length), 0);
  assert.equal(cost, 10 * 400);
  const index = new SearchIndex({ maxFileBytes: 2000 });
  const kept = await index.messages(file);
  assert.deepEqual(kept.map((m) => m.text.slice(0, 3)), ['m 5', 'm 6', 'm 7', 'm 8', 'm 9'], 'the newest five of ten');
  assert.equal(index.stats().bytes, 2000);
  const edge = new SearchIndex({ maxFileBytes: 2001 });
  assert.equal((await edge.messages(file)).length, 5, 'limit + 1 byte is not enough for a sixth message');
  const exact = new SearchIndex({ maxFileBytes: 2400 });
  assert.equal((await exact.messages(file)).length, 6);
  const small = new SearchIndex({ maxFileBytes: 399 });
  const single = await small.messages(file);
  assert.equal(single.length, 1, 'the newest message always stays');
  assert.ok(2 * (single[0].text.length + single[0].lower.length) <= 399, 'cut to fit');
  assert.equal(single[0].text.startsWith('m 9'), true);
});

test('LRU: least recently used files go first when the total exceeds maxBytes', async () => {
  const dir = h.tempDir();
  const files = ['a', 'b', 'c', 'd'].map((n) => transcript(dir, n, { n: 1, size: 50 }));
  const index = new SearchIndex({ maxBytes: 600, maxFileBytes: 2000 });
  for (const f of files.slice(0, 3)) await index.messages(f);
  assert.deepEqual(index.stats(), { files: 3, bytes: 600 });
  await index.messages(files[0]);
  await index.messages(files[3]);
  assert.deepEqual(index.stats(), { files: 3, bytes: 600 });
  assert.deepEqual([...index.files.keys()], [files[2], files[0], files[3]], 'b was the least recently used and went first');
  await index.messages(files[1]);
  assert.deepEqual([...index.files.keys()], [files[0], files[3], files[1]], 'then c');
  const tight = new SearchIndex({ maxBytes: 199, maxFileBytes: 2000 });
  assert.equal((await tight.messages(files[0])).length, 1, 'the caller still gets the messages');
  assert.deepEqual(tight.stats(), { files: 0, bytes: 0 }, 'a file bigger than the whole budget is not kept');
});

test('setLimits: partial objects keep the other limit; shrinking trims and evicts at once; hard ceiling', async () => {
  const dir = h.tempDir();
  const files = ['a', 'b', 'c'].map((n) => transcript(dir, n, { n: 4, size: 50 }));
  const index = new SearchIndex();
  assert.deepEqual([index.maxBytes, index.maxFileBytes], [64 * 1024 * 1024, 4 * 1024 * 1024]);
  index.setLimits({ maxBytes: 1024 * 1024 });
  assert.deepEqual([index.maxBytes, index.maxFileBytes], [1024 * 1024, 4 * 1024 * 1024]);
  index.setLimits({ maxFileBytes: 500 });
  assert.deepEqual([index.maxBytes, index.maxFileBytes], [1024 * 1024, 500]);
  index.setLimits({});
  index.setLimits();
  index.setLimits({ maxBytes: -1, maxFileBytes: 'x' });
  index.setLimits({ maxBytes: NaN, maxFileBytes: 0 });
  assert.deepEqual([index.maxBytes, index.maxFileBytes], [1024 * 1024, 500], 'invalid values are ignored');
  index.setLimits({ maxFileBytes: 4 * 1024 * 1024 });
  for (const f of files) await index.messages(f);
  assert.equal(index.stats().bytes, 3 * 4 * 200);
  index.setLimits({ maxFileBytes: 500 });
  assert.equal(index.stats().bytes, 3 * 400, 'each file trimmed to its newest two messages');
  index.setLimits({ maxBytes: 900 });
  assert.deepEqual(index.stats(), { files: 2, bytes: 800 }, 'the oldest file was evicted');
  index.setLimits({ maxBytes: 10 ** 12 });
  assert.equal(index.maxBytes, 1024 * 1024 * 1024, 'the ceiling equals the settings maximum of 1024 MB');
  assert.equal(new SearchIndex({ maxBytes: 12345 }).maxBytes, 12345);
  assert.equal(new SearchIndex({ maxBytes: 12345 }).maxFileBytes, 4 * 1024 * 1024);
});

test('a line over 1 MiB is skipped without breaking the lines around it', async () => {
  const dir = h.tempDir();
  const file = path.join(dir, 'a.jsonl');
  const huge = JSON.stringify(h.assistant('h'.repeat(1024 * 1024 + 10)));
  h.writeJsonl(file, [h.user('before'), huge, h.assistant('after')]);
  const msgs = await new SearchIndex().messages(file);
  assert.deepEqual(msgs.map((m) => m.text), ['before', 'after']);
});

test('build: progress after each file, stops when cancelled, returns the count; prune drops unlisted files', async () => {
  const dir = h.tempDir();
  const files = ['a', 'b', 'c', 'd'].map((n) => transcript(dir, n));
  const index = new SearchIndex();
  const progress = [];
  assert.equal(await index.build(files.map((file) => ({ file })), (done, total) => progress.push([done, total])), 4);
  assert.deepEqual(progress, [[1, 4], [2, 4], [3, 4], [4, 4]]);
  assert.equal(index.stats().files, 4);
  index.prune([files[0], files[2]]);
  assert.deepEqual([...index.files.keys()].sort(), [files[0], files[2]].sort());
  assert.equal(index.stats().bytes, 2 * 3 * 2 * (10 + 10), 'bytes follow the pruned files');
  const fresh = new SearchIndex();
  let stop = false;
  const done = await fresh.build(files.map((file) => ({ file })), (n) => { stop = n >= 2; }, () => stop);
  assert.equal(done, 2);
  assert.equal(fresh.stats().files, 2);
  assert.equal(await new SearchIndex().build([], undefined, () => false), 0);
  const cancelledAtOnce = new SearchIndex();
  assert.equal(await cancelledAtOnce.build(files.map((file) => ({ file })), undefined, () => true), 0);
  assert.equal(cancelledAtOnce.stats().files, 0);
});

/** Total bytes read by every read stream opened while `fn` runs, from a path or from a file handle (`readLines` opens by handle). */
async function bytesRead(fn) {
  const original = fs.createReadStream;
  const probe = await fs.promises.open(__filename);
  const handles = Object.getPrototypeOf(probe);
  await probe.close();
  const originalFromHandle = handles.createReadStream;
  const streams = [];
  fs.createReadStream = (...args) => {
    const stream = original(...args);
    streams.push(stream);
    return stream;
  };
  handles.createReadStream = function createReadStream(...args) {
    const stream = originalFromHandle.apply(this, args);
    streams.push(stream);
    return stream;
  };
  try {
    await fn();
  } finally {
    fs.createReadStream = original;
    handles.createReadStream = originalFromHandle;
  }
  return streams.reduce((n, st) => n + st.bytesRead, 0);
}

/** A transcript of about `mib` MiB: numbered one-line messages, written in pieces. */
function bigTranscript(file, mib) {
  const fd = fs.openSync(file, 'w');
  const target = mib * 1024 * 1024;
  let written = 0;
  let n = 0;
  let batch = '';
  while (written < target) {
    const text = `msg ${n} `.padEnd(120, 'x');
    batch += `${JSON.stringify(n % 2 ? h.assistant(text) : h.user(text))}\n`;
    n += 1;
    if (batch.length > 1024 * 1024) {
      written += fs.writeSync(fd, batch);
      batch = '';
    }
  }
  written += fs.writeSync(fd, batch);
  fs.closeSync(fd);
  return n;
}

test('a first load reads only the tail window and an append reads only the new bytes (64 MiB transcript)', { timeout: 120000 }, async () => {
  const dir = h.tempDir();
  const file = path.join(dir, 'huge.jsonl');
  const total = bigTranscript(file, 64);
  const size = fs.statSync(file).size;
  assert.ok(size >= 64 * 1024 * 1024);
  const index = new SearchIndex();
  let first;
  const read1 = await bytesRead(async () => { first = await index.messages(file); });
  assert.ok(read1 <= 16 * 1024 * 1024, `first load read ${read1} bytes`);
  assert.ok(read1 >= 4 * 1024 * 1024, 'and it did read a real tail');
  assert.match(first[first.length - 1].text, new RegExp(`^msg ${total - 1} `), 'the newest message is last');
  assert.ok(first.every((m) => /^msg \d+ x+$/.test(m.text)), 'no message is cut: the partial first line was dropped');
  assert.ok(index.stats().bytes <= 4 * 1024 * 1024);
  const appended = `${JSON.stringify(h.user('appended one'))}\n${JSON.stringify(h.assistant('appended two'))}\n`.repeat(3);
  assert.ok(appended.length > 400 && appended.length < 1024);
  fs.appendFileSync(file, appended);
  let second;
  const read2 = await bytesRead(async () => { second = await index.messages(file); });
  assert.ok(read2 <= appended.length + 300, `growth read ${read2} bytes for ${appended.length} appended`);
  assert.ok(second.length >= 6 && index.stats().bytes <= 4 * 1024 * 1024, 'still within the budget');
  assert.deepEqual(second.slice(-2).map((m) => m.text), ['appended one', 'appended two']);
  assert.equal(second.filter((m) => m.text === 'appended two').length, 3);
  const unchanged = await bytesRead(async () => { await index.messages(file); });
  assert.equal(unchanged, 0, 'nothing changed: nothing read');
});

test('growth: an unterminated last line is read again once it is complete, never twice', async () => {
  const dir = h.tempDir();
  const file = path.join(dir, 'a.jsonl');
  fs.writeFileSync(file, `${JSON.stringify(h.user('one'))}\n${JSON.stringify(h.assistant('two'))}`);
  const index = new SearchIndex();
  assert.deepEqual((await index.messages(file)).map((m) => m.text), ['one', 'two'], 'a complete last line without a line break is indexed');
  fs.appendFileSync(file, `\n${JSON.stringify(h.user('three'))}\n`);
  assert.deepEqual((await index.messages(file)).map((m) => m.text), ['one', 'two', 'three']);
  fs.appendFileSync(file, '{"type":"user","message":{"content":"par');
  assert.deepEqual((await index.messages(file)).map((m) => m.text), ['one', 'two', 'three'], 'a half-written line is not a message');
  fs.appendFileSync(file, 'tial"}}\n');
  assert.deepEqual((await index.messages(file)).map((m) => m.text), ['one', 'two', 'three', 'partial']);
});

test('a file that is replaced or shrinks is read afresh, not as growth', async () => {
  const dir = h.tempDir();
  const file = path.join(dir, 'a.jsonl');
  h.writeJsonl(file, [h.user('old one'), h.assistant('old two'), h.user('old three')]);
  const index = new SearchIndex();
  assert.equal((await index.messages(file)).length, 3);
  h.writeJsonl(file, [h.user('new')]);
  assert.deepEqual((await index.messages(file)).map((m) => m.text), ['new']);
  fs.renameSync(file, `${file}.old`);
  h.writeJsonl(file, [h.user('replaced one'), h.user('replaced two')]);
  assert.deepEqual((await index.messages(file)).map((m) => m.text), ['replaced one', 'replaced two'], 'another inode, larger: still a fresh read');
});

test('the tail window starts mid-line without producing a broken message', async () => {
  const dir = h.tempDir();
  const file = transcript(dir, 'a', { n: 200, size: 20, tag: 'm' });
  const index = new SearchIndex({ maxFileBytes: 1000 });
  const read = await bytesRead(async () => { await index.messages(file); });
  assert.ok(read <= 4000, `read ${read}`);
  const msgs = await index.messages(file);
  assert.ok(msgs.length > 5 && msgs.length < 200);
  assert.ok(msgs.every((m) => /^m \d+ x+$/.test(m.text)), msgs.map((m) => m.text).join('|'));
  assert.match(msgs[msgs.length - 1].text, /^m 199 /);
});

test('cancellation inside a file: nothing is kept, the next caller reads normally', async () => {
  const dir = h.tempDir();
  const file = transcript(dir, 'a', { n: 500, size: 30 });
  const index = new SearchIndex();
  let polled = 0;
  const got = await index.messages(file, { isCancelled: () => { polled += 1; return polled > 20; } });
  assert.deepEqual(got, []);
  assert.ok(polled > 20 && polled < 100, `polled ${polled} times: inside the line loop, stopped early`);
  assert.deepEqual(index.stats(), { files: 0, bytes: 0 });
  assert.equal((await index.messages(file)).length, 500);
  const other = new SearchIndex();
  assert.equal(await other.build([{ file }], undefined, () => true), 0);
  let buildPolls = 0;
  assert.equal(await other.build([{ file }, { file }], undefined, () => { buildPolls += 1; return buildPolls > 5; }), 0, 'cancelled mid-file: the file does not count as indexed');
  assert.equal(other.stats().files, 0);
});
