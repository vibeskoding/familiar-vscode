'use strict';
// One transcript that cannot be read must not fail a search (`SearchIndex.gather`), and the chunk size of the chunked helpers
// is validated. Companion of search-chunked.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { SearchIndex, searchEntriesChunked } = require('../../src/core/search');
const h = require('./helpers');

test.after(h.cleanup);

/** Transcripts `a` to `e` (one message each) in a fresh folder; their paths. */
function fiveTranscripts() {
  const dir = h.tempDir();
  return ['a', 'b', 'c', 'd', 'e'].map((n) => {
    const file = path.join(dir, `${n}.jsonl`);
    h.writeJsonl(file, [h.user(`word ${n}`)]);
    return file;
  });
}

/** `gather` over `files` must resolve, give `[]` for the files at `badAt`, and the messages of a plain read for every other file. */
async function assertOnlyTheBadFilesFail(files, badAt, options) {
  const index = new SearchIndex();
  const got = await index.gather(files, options);
  assert.equal(got.length, files.length);
  for (let i = 0; i < files.length; i += 1) {
    if (badAt.includes(i)) assert.deepEqual(got[i], [], `file ${i} cannot be read: no messages`);
    else assert.equal(got[i][0].text, `word ${'abcde'[i]}`, `file ${i} is read as usual`);
  }
  assert.deepEqual([...index.files.keys()].sort(), files.filter((_, i) => !badAt.includes(i)).sort(), 'nothing is kept for a bad file');
}

test('gather: a symbolic link in place of a transcript gives [] for it and the search goes on (the link is never followed)', async (t) => {
  // Like the other no-follow tests (N-11 in util.test.js): Windows has no O_NOFOLLOW, so the link is not refused there.
  if (process.platform === 'win32') return t.skip('no O_NOFOLLOW on Windows');
  const files = fiveTranscripts();
  const target = path.join(path.dirname(files[0]), 'real-target.jsonl');
  fs.renameSync(files[2], target);
  try {
    fs.symlinkSync(target, files[2]);
  } catch (e) {
    if (e.code === 'EPERM' || e.code === 'EACCES') return t.skip('symbolic links are not allowed here');
    throw e;
  }
  await assertOnlyTheBadFilesFail(files, [2], { concurrency: 2 });
});

test('gather: an unreadable file (mode 000) gives [] for it and the search goes on', async (t) => {
  if (process.platform === 'win32') return t.skip('POSIX file modes');
  if (typeof process.getuid === 'function' && process.getuid() === 0) return t.skip('root reads any file');
  const files = fiveTranscripts();
  fs.chmodSync(files[1], 0);
  try {
    await assertOnlyTheBadFilesFail(files, [1]);
  } finally {
    fs.chmodSync(files[1], 0o600);
  }
});

test('gather: a file renamed away between its stat and its open (a race) gives [] for it and the search goes on', async () => {
  const files = fiveTranscripts();
  const victim = files[3];
  const stat = fs.promises.stat;
  fs.promises.stat = async (file, ...rest) => {
    const st = await stat(file, ...rest);
    if (file === victim) fs.renameSync(victim, `${victim}.moved`);
    return st;
  };
  try {
    await assertOnlyTheBadFilesFail(files, [3]);
  } finally {
    fs.promises.stat = stat;
  }
});

test('gather: a folder or a missing file in place of a transcript gives [] too, and progress still counts every file', async () => {
  const files = fiveTranscripts();
  const dir = path.dirname(files[0]);
  fs.renameSync(files[4], path.join(dir, 'moved-e.jsonl'));
  fs.mkdirSync(files[4]);
  const progress = [];
  const got = await new SearchIndex().gather([...files, path.join(dir, 'never-existed.jsonl')], { onProgress: (done, total) => progress.push([done, total]) });
  assert.deepEqual(got.slice(4), [[], []]);
  assert.equal(got[0][0].text, 'word a');
  assert.deepEqual(progress.at(-1), [6, 6], 'every file counts as done, the ones that failed too');
});

test('a chunk size that is not a positive integer is refused, so a chunk walk that never advances cannot start', async () => {
  const entries = [{ key: 'a', title: 'alpha', messages: [] }];
  for (const bad of [0, -1, NaN, 0.5, Infinity, '3']) {
    await assert.rejects(() => searchEntriesChunked(entries, 'alpha', { chunk: bad }), RangeError, String(bad));
  }
  assert.equal((await searchEntriesChunked(entries, 'alpha', { chunk: 1 })).length, 1);
});
