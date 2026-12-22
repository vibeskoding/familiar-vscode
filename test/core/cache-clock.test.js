'use strict';
// The prompt-cache clock against the shared conformance corpus: all 76 `cacheClock` cases of familiar-mobile `conformance/cases/cacheClock.json`
// (the spike's c01 to c28 keep their ids), copied to test/fixtures with the manifest entry that pins them. The corpus is the authority.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { cacheClock, parseTimestamp } = require('../../src/core/cache-clock');

const FIXTURES = path.resolve(__dirname, '..', 'fixtures');
const CORPUS_FILE = path.join(FIXTURES, 'cache-clock-corpus.json');
const PINNED_CORPUS_SHA256 = '7170c02b827dff856a467952ba74359cf9f5bd9a8fe3f1db90fe28d62536b42a';
const corpus = JSON.parse(fs.readFileSync(CORPUS_FILE, 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'cache-clock-manifest.json'), 'utf8'));

test('the copied corpus is the pinned one: its sha256 is the manifest entry of cases/cacheClock.json, and the manifest is the pinned corpus', () => {
  const entry = manifest.files.find((f) => f.path === 'cases/cacheClock.json');
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(CORPUS_FILE)).digest('hex'), entry.sha256);
  assert.equal(manifest.corpusSha256, PINNED_CORPUS_SHA256);
  assert.equal(corpus.function, 'cacheClock');
  assert.equal(corpus.cases.length, 76);
});

for (const c of corpus.cases) {
  test(`corpus cacheClock/${c.id}`, () => {
    assert.deepEqual(cacheClock(...c.input), c.expect.ok);
  });
}

test('the spike cases c01 to c28 are all in the corpus', () => {
  const ids = new Set(corpus.cases.map((c) => c.id));
  for (let n = 1; n <= 28; n += 1) assert.ok(ids.has(`c${String(n).padStart(2, '0')}`), `c${n}`);
});

test('timestamps: only UTC with Z count; fractions are cut to milliseconds; impossible dates are refused', () => {
  assert.equal(parseTimestamp('2026-12-22T10:00:00.1239Z') - parseTimestamp('2026-12-22T10:00:00Z'), 123);
  for (const bad of ['2026-12-22T10:00:00+07:00', '2026-02-30T10:00:00Z', '2026-12-22T10:00:60Z', '2026-12-22 10:00:00Z', 1766397600000, undefined, '']) assert.equal(parseTimestamp(bad), undefined);
  assert.equal(parseTimestamp('2028-02-29T00:00:00Z') - parseTimestamp('2028-02-28T00:00:00Z'), 86400000);
});

test('the module is the shape the mobile runner loads: cacheClock(records, now, context)', () => {
  assert.equal(typeof require('../../src/core/cache-clock').cacheClock, 'function');
  assert.deepEqual(cacheClock([], '2026-12-22T10:00:00Z', { sessionState: 'working' }), { state: 'hidden', reason: 'busy', ttl: null, minutes: null });
});
