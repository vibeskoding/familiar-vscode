'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { BookmarkReader, CACHE_SESSIONS } = require('../../src/core/bookmark-reader');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { Transcript } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const sid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A fake config folder with the transcript of session `n`; resolves `{ configDir, reply, second }`. */
function fixture(configDir, n, build) {
  const tr = new Transcript();
  tr.user('Question');
  const reply = tr.text('# Answer one\nwith **words**');
  const second = build ? build(tr) : tr.text('Second reply');
  const file = path.join(configDir, 'projects', '-work', `${sid(n)}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, tr.text_());
  return { configDir, reply, second, file };
}

test('read: the text of a reply on the active chain comes from the transcript', async () => {
  const configDir = tempDir('test-bmr-');
  const { reply } = fixture(configDir, 1);
  const reader = new BookmarkReader({ configDir });
  const read = await reader.read({ session: sid(1), id: reply, at: 1 });
  assert.equal(read.state, 'ok');
  assert.match(read.text, /Answer one/);
  reader.dispose();
});

test('read: a reply that is not in the transcript is gone, a session with no file is nosession, an unreadable file is gone, and none of them throws', async () => {
  const configDir = tempDir('test-bmr-');
  fixture(configDir, 1);
  const reader = new BookmarkReader({ configDir });
  assert.deepEqual(await reader.read({ session: sid(1), id: 'no-such-entry', at: 1 }), { state: 'gone' });
  assert.deepEqual(await reader.read({ session: sid(9), id: 'x', at: 1 }), { state: 'nosession' });
  assert.deepEqual(await reader.read({ session: 'not-a-session-id', id: 'x', at: 1 }), { state: 'nosession' }, 'a bad id is no session');
  const bad = fixture(configDir, 2);
  fs.writeFileSync(bad.file, 'not json at all\n{"half":');
  assert.deepEqual(await reader.read({ session: sid(2), id: bad.reply, at: 1 }), { state: 'gone' });
  assert.equal(await reader.exists(sid(1)), true);
  assert.equal(await reader.exists(sid(9)), false);
  reader.dispose();
});

test('read: a reply that left the active chain (rewind) is gone', async () => {
  const configDir = tempDir('test-bmr-');
  const tr = new Transcript();
  tr.user('Question');
  const first = tr.text('First answer');
  const branchPoint = tr.leaf;
  tr.user('Another question');
  const stale = tr.text('Answer on a branch that was rewound');
  tr.add('user', { message: { role: 'user', content: 'New direction' } }, { parent: branchPoint });
  tr.text('Fresh answer');
  const file = path.join(configDir, 'projects', '-work', `${sid(1)}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, tr.text_());
  const reader = new BookmarkReader({ configDir });
  assert.equal((await reader.read({ session: sid(1), id: first, at: 1 })).state, 'ok');
  assert.equal((await reader.read({ session: sid(1), id: stale, at: 1 })).state, 'gone');
  reader.dispose();
});

test('an open panel is read through its own session, which the reader never refreshes or caches', async () => {
  const configDir = tempDir('test-bmr-');
  const { reply, file } = fixture(configDir, 1);
  const live = new TranscriptSession({ file });
  await live.refresh();
  let refreshes = 0;
  const refresh = live.refresh.bind(live);
  live.refresh = () => { refreshes += 1; return refresh(); };
  const reader = new BookmarkReader({ configDir, live: (id) => (id === sid(1) ? live : undefined) });
  assert.equal((await reader.read({ session: sid(1), id: reply, at: 1 })).state, 'ok');
  assert.equal(refreshes, 0);
  assert.equal(reader.cache.size, 0);
});

test('readAll: one batch per session, in order; a stop between batches ends it; at most CACHE_SESSIONS sessions stay indexed; dispose empties the cache', async () => {
  const configDir = tempDir('test-bmr-');
  const marks = [];
  for (let n = 1; n <= CACHE_SESSIONS + 2; n += 1) {
    const f = fixture(configDir, n);
    marks.push({ session: sid(n), id: f.reply, at: n }, { session: sid(n), id: f.second, at: n + 100 });
  }
  const reader = new BookmarkReader({ configDir });
  const batches = [];
  await reader.readAll(marks, (results) => batches.push(results));
  assert.equal(batches.length, CACHE_SESSIONS + 2);
  assert.ok(batches.every((b) => b.length === 2 && b.every((r) => r.read.state === 'ok')));
  assert.equal(reader.cache.size, CACHE_SESSIONS);
  const seen = [];
  let go = true;
  await reader.readAll(marks, (results) => { seen.push(results.length); go = false; }, () => go);
  assert.equal(seen.length, 1, 'stopped after the first batch');
  reader.dispose();
  assert.equal(reader.cache.size, 0);
  await reader.readAll([], () => assert.fail('no bookmarks, no batch'));
});

test('a cached session sees what was appended since (refresh before each read)', async () => {
  const configDir = tempDir('test-bmr-');
  const f = fixture(configDir, 1);
  const reader = new BookmarkReader({ configDir });
  assert.equal((await reader.read({ session: sid(1), id: f.reply, at: 1 })).state, 'ok');
  const more = new Transcript();
  more.leaf = f.second;
  const added = more.text('Added later');
  fs.appendFileSync(f.file, more.text_());
  assert.equal((await reader.read({ session: sid(1), id: added, at: 2 })).state, 'ok');
  reader.dispose();
});
