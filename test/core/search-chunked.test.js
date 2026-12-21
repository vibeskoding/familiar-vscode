'use strict';
// The search path that keeps the event loop free (docs/performance.md): `SearchIndex.gather` (bounded, files held first, one pass)
// and `searchEntriesChunked`. They must give exactly what the earlier path gave: `index.build`, then every `index.messages` at
// once, then `searchEntries`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const search = require('../../src/core/search');
const projects = require('../../src/core/projects');
const { generate, optionsFrom } = require('../../tools/bench/generate');
const h = require('./helpers');

test.after(h.cleanup);

const { SearchIndex, searchEntries, searchEntriesChunked, GATHER_CONCURRENCY, MATCH_CHUNK } = search;
const FIXTURE_TRANSCRIPTS = path.join(h.REPO, 'test', 'fixtures', 'claude-2.1.348', 'transcripts');
const MIB = 1024 * 1024;

/** What `Searching.run` did before: a build pass, then every file's messages at once, then one synchronous match. */
async function legacySearch(index, items, query) {
  await index.build(items);
  const entries = await Promise.all(items.map(async ({ key, title, file }) => ({ key, title, messages: await index.messages(file) })));
  return searchEntries(entries, query);
}

/** What it does now: one gather, then the chunked match. */
async function currentSearch(index, items, query, chunk) {
  const found = await index.gather(items.map((x) => x.file));
  const entries = items.map(({ key, title }, i) => ({ key, title, messages: found[i] }));
  return searchEntriesChunked(entries, query, { chunk });
}

/** Items `{ key, title, file }` for every transcript of the recorded fixture. */
function fixtureItems() {
  return fs.readdirSync(FIXTURE_TRANSCRIPTS).sort().map((name) => ({ key: name, title: name.slice(-14, -6), file: path.join(FIXTURE_TRANSCRIPTS, name) }));
}

/** Items for a small generated tree (the benchmark's generator): mixed sizes, the common and the rare word, titles. */
async function generatedItems() {
  const out = path.join(h.tempDir('test-search-chunked-'), 'tree');
  const manifest = generate(optionsFrom(['--out', out, '--transcripts', '60', '--total-mb', '4', '--big', '0', '--jobs', '4', '--running', '1', '--rare-hits', '4']));
  const rows = await new projects.ProjectsSource({ configDir: manifest.configDir }).list([manifest.workRoot]);
  return { manifest, items: rows.map((r) => ({ key: r.sessionId, title: r.title, file: r.file })) };
}

const QUERIES = ['fixture', 'FIXTURE reply', 'prompt follow-up', 'zzz-nothing', '   ', 'function', 'function session', 'quokkaflux', 'quokkaflux function', 'café', 'データ'];

test('the same results in the same order as the earlier path, on the recorded fixture and on a generated tree, with room and with evictions', async () => {
  const { items } = await generatedItems();
  const sets = [['fixture', fixtureItems()], ['generated', items]];
  for (const [name, list] of sets) {
    for (const maxBytes of [64 * MIB, 40 * 1024]) {
      for (const chunk of [1, 7, MATCH_CHUNK]) {
        const before = new SearchIndex({ maxBytes });
        const after = new SearchIndex({ maxBytes });
        for (const query of QUERIES) {
          assert.deepEqual(await currentSearch(after, list, query, chunk), await legacySearch(before, list, query), `${name}, budget ${maxBytes}, chunk ${chunk}, query "${query}"`);
        }
      }
    }
  }
  const found = await currentSearch(new SearchIndex(), items, 'function', 7);
  assert.ok(found.length > 10, 'the common word is found in many sessions');
  assert.ok(found.some((r, i) => i > 0 && r.count === found[i - 1].count), 'there are equal counts, so the order of ties is tested too');
});

test('the rare word is found exactly in the transcripts it was written to', async () => {
  const { manifest, items } = await generatedItems();
  const found = await currentSearch(new SearchIndex(), items, manifest.words.rare, MATCH_CHUNK);
  assert.equal(found.length, manifest.expect.filesWithRareWord);
});

test('gather: messages in the order of the files, [] for a missing file, progress after each file, no files gives []', async () => {
  const { items } = await generatedItems();
  const files = [...items.slice(0, 5).map((x) => x.file), path.join(h.tempDir(), 'missing.jsonl')];
  const index = new SearchIndex();
  const progress = [];
  const got = await index.gather(files, { onProgress: (done, total) => progress.push([done, total]) });
  assert.equal(got.length, 6);
  assert.deepEqual(got[5], []);
  for (let i = 0; i < 5; i += 1) assert.deepEqual(got[i], await new SearchIndex().messages(files[i]), `file ${i}`);
  assert.deepEqual(progress.map(([, total]) => total), new Array(6).fill(6));
  assert.deepEqual(progress.map(([done]) => done), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(await new SearchIndex().gather([]), []);
});

test('gather: at most 16 files at once by default, the given limit otherwise, and the answer is the same', async () => {
  const { items } = await generatedItems();
  const files = items.map((x) => x.file);
  assert.equal(GATHER_CONCURRENCY, 16);
  assert.ok(files.length > 32);
  const peaks = {};
  const answers = {};
  for (const concurrency of [GATHER_CONCURRENCY, 3, 1]) {
    const index = new SearchIndex();
    let running = 0;
    let peak = 0;
    const messages = index.messages.bind(index);
    index.messages = async (...args) => {
      running += 1;
      peak = Math.max(peak, running);
      try {
        return await messages(...args);
      } finally {
        running -= 1;
      }
    };
    answers[concurrency] = await index.gather(files, { concurrency });
    peaks[concurrency] = peak;
  }
  assert.ok(peaks[16] <= 16 && peaks[16] > 3, `peak ${peaks[16]}`);
  assert.ok(peaks[3] <= 3 && peaks[3] >= 2, `peak ${peaks[3]}`);
  assert.equal(peaks[1], 1);
  assert.deepEqual(answers[16], answers[1]);
  assert.deepEqual(answers[3], answers[1]);
});

test('gather: files already held are read first, so a pass reads only what does not fit (a plain pass in file order reads them all)', async () => {
  const { items } = await generatedItems();
  const files = items.map((x) => x.file);
  const budget = 700 * 1024;
  const countLoads = (index) => {
    let loads = 0;
    const load = index.load.bind(index);
    index.load = (...args) => { loads += 1; return load(...args); };
    return () => loads;
  };
  const index = new SearchIndex({ maxBytes: budget });
  await index.gather(files);
  const held = index.stats().files;
  assert.ok(held > 3 && held < files.length, `the budget holds ${held} of ${files.length} files`);
  const loads = countLoads(index);
  const order = [];
  const messages = index.messages.bind(index);
  index.messages = (file, ...rest) => { order.push(file); return messages(file, ...rest); };
  const heldBefore = new Set([...index.files.keys()]);
  await index.gather(files, { concurrency: 1 });
  const firstMissing = order.findIndex((f) => !heldBefore.has(f));
  assert.ok(order.slice(0, firstMissing).every((f) => heldBefore.has(f)), 'every held file comes before the first missing one');
  assert.equal(firstMissing, heldBefore.size);
  assert.ok(loads() <= files.length - held + 1, `${loads()} reads for ${files.length - held} files that did not fit`);
  const plain = new SearchIndex({ maxBytes: budget });
  await plain.build(files.map((file) => ({ file })));
  const plainLoads = countLoads(plain);
  await plain.build(files.map((file) => ({ file })));
  assert.equal(plainLoads(), files.length, 'a pass in file order over a budget that is too small reads every file again');
});

test('gather: a file that shrank on disk is read again; a cancel stops starting files and keeps nothing half read', async () => {
  const dir = h.tempDir();
  const write = (name, text) => h.writeJsonl(path.join(dir, name), [h.user(text)]);
  const files = ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => { write(`${n}.jsonl`, `word ${n}`); return path.join(dir, `${n}.jsonl`); });
  const index = new SearchIndex();
  await index.gather(files);
  write('a.jsonl', 'new a');
  const [again] = await index.gather([files[0]]);
  assert.equal(again[0].text, 'new a');
  const fresh = new SearchIndex();
  let started = 0;
  const messages = fresh.messages.bind(fresh);
  fresh.messages = (...args) => { started += 1; return messages(...args); };
  const got = await fresh.gather(files, { concurrency: 1, isCancelled: () => started >= 2 });
  assert.equal(started, 2, 'no further file is started once cancelled');
  assert.deepEqual(got.slice(2), [[], [], [], []]);
  assert.equal(got.length, 6);
  assert.equal((await new SearchIndex().gather(files, { isCancelled: () => true })).flat().length, 0);
});

test('searchEntriesChunked: a turn of the event loop between chunks, none for one chunk, cancel between chunks, an empty query', async () => {
  const entries = Array.from({ length: 40 }, (_, i) => ({ key: String(i), title: `title ${i}`, messages: [{ role: 'you', text: `alpha beta ${i}`, lower: `alpha beta ${i}` }] }));
  let turns = 0;
  let spinning = true;
  const spin = () => { turns += 1; if (spinning) setImmediate(spin); };
  setImmediate(spin);
  const all = await searchEntriesChunked(entries, 'alpha', { chunk: 10 });
  spinning = false;
  assert.equal(all.length, 40);
  assert.ok(turns >= 3, `the loop ran ${turns} times during 4 chunks`);
  assert.deepEqual(all, searchEntries(entries, 'alpha'));
  assert.deepEqual(await searchEntriesChunked(entries, 'alpha', { chunk: 100 }), searchEntries(entries, 'alpha'));
  let polls = 0;
  assert.equal(await searchEntriesChunked(entries, 'alpha', { chunk: 10, isCancelled: () => (polls += 1) > 2 }), undefined);
  assert.ok(polls <= 4, `stopped after ${polls} polls`);
  assert.equal(await searchEntriesChunked(entries, 'alpha', { isCancelled: () => true }), undefined);
  assert.deepEqual(await searchEntriesChunked(entries, '   '), []);
  assert.deepEqual(await searchEntriesChunked([], 'alpha'), []);
  assert.deepEqual(await searchEntriesChunked(entries, 'nomatch'), []);
});
