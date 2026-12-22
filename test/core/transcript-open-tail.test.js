'use strict';
// The latest page of a large transcript before its whole index: what is read follows the tail, not the file, and the whole index that
// follows keeps every entry and says how far the numbers moved.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { TranscriptSession, INIT_TAIL } = require('../../src/core/transcript-session');
const { Transcript } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

function write(turns, filler = 200) {
  const tr = new Transcript();
  for (let i = 0; i < turns; i += 1) {
    tr.user(`question ${i} ${'x'.repeat(filler)}`);
    tr.text(`answer ${i} é ${'y'.repeat(filler)}`);
  }
  const file = path.join(tempDir('test-tail-'), 'a.jsonl');
  fs.writeFileSync(file, tr.text_());
  return file;
}

const textsOf = async (session, from, to) => (await session.window(from, to)).items.map((i) => i.md || i.text);

test('openTail: a small file is left for the whole read; a large one gives the latest page from its end only', async () => {
  const small = new TranscriptSession({ file: write(10) });
  assert.equal(await small.openTail(), false);
  assert.equal(small.size, 0);
  const file = write(400);
  const session = new TranscriptSession({ file });
  const size = fs.statSync(file).size;
  assert.equal(await session.openTail({ minBytes: 1000, firstBytes: 30000 }), true);
  assert.ok(session.size >= INIT_TAIL && session.size < 800, `a tail of ${session.size} entries`);
  assert.ok(session.index.records < 800);
  assert.ok(size > 30000);
  assert.match((await textsOf(session, session.size - 1, session.size))[0], /^answer 399 é/);
});

test('openTail: the window grows until the page is full, and a file that would be read whole anyway is not previewed', async () => {
  const file = write(100);
  const session = new TranscriptSession({ file });
  assert.equal(await session.openTail({ minBytes: 1, firstBytes: 100 }), true);
  assert.ok(session.size >= INIT_TAIL);
  const short = new TranscriptSession({ file: write(5) });
  assert.equal(await short.openTail({ minBytes: 1, firstBytes: 100 }), false);
});

test('backfill: every entry is back, the latest ones keep their text at the shifted numbers, and the epoch rises', async () => {
  const session = new TranscriptSession({ file: write(300) });
  await session.openTail({ minBytes: 1000, firstBytes: 30000 });
  const n = session.size;
  const last = await textsOf(session, n - 3, n);
  const { epoch } = session;
  const shift = await session.backfill();
  assert.equal(session.size, 600);
  assert.equal(shift, 600 - n);
  assert.deepEqual(await textsOf(session, n - 3 + shift, n + shift), last);
  assert.equal(session.epoch, epoch + 1);
});

test('backfill: the session that moved to another file meanwhile is left alone', async () => {
  const session = new TranscriptSession({ file: write(300) });
  await session.openTail({ minBytes: 1000, firstBytes: 30000 });
  const running = session.backfill();
  await session.setFile(write(2));
  assert.equal(await running, undefined);
});
