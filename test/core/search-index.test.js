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
  const cost = (await new SearchIndex().messages(file)).reduce((n, m) => n + m.text.length + m.lower.length, 0);
  assert.equal(cost, 10 * 200);
  const index = new SearchIndex({ maxFileBytes: 1000 });
  const kept = await index.messages(file);
  assert.deepEqual(kept.map((m) => m.text.slice(0, 3)), ['m 5', 'm 6', 'm 7', 'm 8', 'm 9'], 'the newest five of ten');
  assert.equal(index.stats().bytes, 1000);
  const edge = new SearchIndex({ maxFileBytes: 1001 });
  assert.equal((await edge.messages(file)).length, 5, 'limit + 1 byte is not enough for a sixth message');
  const exact = new SearchIndex({ maxFileBytes: 1200 });
  assert.equal((await exact.messages(file)).length, 6);
  const small = new SearchIndex({ maxFileBytes: 199 });
  const single = await small.messages(file);
  assert.equal(single.length, 1, 'the newest message always stays');
  assert.ok(single[0].text.length + single[0].lower.length <= 199, 'cut to fit');
  assert.equal(single[0].text.startsWith('m 9'), true);
});

test('LRU: least recently used files go first when the total exceeds maxBytes', async () => {
  const dir = h.tempDir();
  const files = ['a', 'b', 'c', 'd'].map((n) => transcript(dir, n, { n: 1, size: 50 }));
  const index = new SearchIndex({ maxBytes: 300, maxFileBytes: 1000 });
  for (const f of files.slice(0, 3)) await index.messages(f);
  assert.deepEqual(index.stats(), { files: 3, bytes: 300 });
  await index.messages(files[0]);
  await index.messages(files[3]);
  assert.deepEqual(index.stats(), { files: 3, bytes: 300 });
  assert.deepEqual([...index.files.keys()], [files[2], files[0], files[3]], 'b was the least recently used and went first');
  await index.messages(files[1]);
  assert.deepEqual([...index.files.keys()], [files[0], files[3], files[1]], 'then c');
  const tight = new SearchIndex({ maxBytes: 99, maxFileBytes: 1000 });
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
  assert.equal(index.stats().bytes, 3 * 4 * 100);
  index.setLimits({ maxFileBytes: 250 });
  assert.equal(index.stats().bytes, 3 * 200, 'each file trimmed to its newest two messages');
  index.setLimits({ maxBytes: 450 });
  assert.deepEqual(index.stats(), { files: 2, bytes: 400 }, 'the oldest file was evicted');
  index.setLimits({ maxBytes: 10 ** 12 });
  assert.equal(index.maxBytes, 256 * 1024 * 1024);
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
  assert.equal(index.stats().bytes, 2 * 3 * (10 + 10), 'bytes follow the pruned files');
  const fresh = new SearchIndex();
  let calls = 0;
  const done = await fresh.build(files.map((file) => ({ file })), undefined, () => { calls += 1; return calls > 2; });
  assert.equal(done, 2);
  assert.equal(fresh.stats().files, 2);
  assert.equal(await new SearchIndex().build([], undefined, () => false), 0);
  const cancelledAtOnce = new SearchIndex();
  assert.equal(await cancelledAtOnce.build(files.map((file) => ({ file })), undefined, () => true), 0);
  assert.equal(cancelledAtOnce.stats().files, 0);
});
