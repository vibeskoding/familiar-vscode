'use strict';
// The prompt-cache clock against the shared conformance corpus: all 76 `cacheClock` cases of familiar-mobile `conformance/cases/cacheClock.json`
// (the spike's c01 to c28 keep their ids), copied to test/fixtures with the manifest entry that pins them. The corpus is the authority.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { cacheClock, workingClock, parseTimestamp } = require('../../src/core/cache-clock');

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

// workingClock (decision D-clock): the footer clock while a turn runs. Not pinned by the corpus; the shared cacheClock is untouched.
const NOW = '2026-12-22T12:00:00Z';
const WORK = { working: true };
const writing = (ts, ttl, extra = {}) => ({ type: 'assistant', timestamp: ts, message: { model: 'm', usage: { input_tokens: 1, cache_read_input_tokens: 100, cache_creation: ttl === '1h' ? { ephemeral_1h_input_tokens: 10 } : { ephemeral_5m_input_tokens: 10 } } }, ...extra });

test('workingClock: a last record two hours old still shows the full lifetime, warm, whichever the TTL', () => {
  assert.deepEqual(workingClock([writing('2026-12-22T10:00:00Z', '1h')], NOW, WORK), { state: 'warm', reason: null, ttl: '1h', minutes: 60 });
  assert.deepEqual(workingClock([writing('2026-12-22T10:00:00Z', '5m')], NOW, WORK), { state: 'warm', reason: null, ttl: '5m', minutes: 5 });
});

test('workingClock: never cooling or cold, at the boundaries of the idle reading', () => {
  const rec = [writing('2026-12-22T11:55:00Z', '5m')];
  for (const [now, idle] of [['2026-12-22T11:59:59Z', 'cooling'], ['2026-12-22T12:00:00Z', 'cold'], ['2026-12-22T12:00:01Z', 'cold']]) {
    assert.equal(cacheClock(rec, now).state, idle, `idle reading at ${now}`);
    assert.deepEqual(workingClock(rec, now, WORK), { state: 'warm', reason: null, ttl: '5m', minutes: 5 }, `working at ${now}`);
  }
});

test('workingClock: an unknown TTL (a read-only record, nothing earlier) uses the default of five minutes', () => {
  const readOnly = { type: 'assistant', timestamp: '2026-12-22T10:00:00Z', message: { model: 'm', usage: { cache_read_input_tokens: 100 } } };
  assert.deepEqual(workingClock([readOnly], NOW, WORK), { state: 'warm', reason: null, ttl: '5m', minutes: 5 });
  assert.deepEqual(workingClock([writing('2026-12-22T09:00:00Z', '1h'), readOnly], NOW, WORK), { state: 'warm', reason: null, ttl: '1h', minutes: 60 });
});

test('workingClock: nothing to show stays hidden (no reply, no cache tokens, a compaction, an error reply only)', () => {
  assert.equal(workingClock([], NOW, WORK).state, 'hidden');
  assert.equal(workingClock([{ type: 'assistant', timestamp: '2026-12-22T10:00:00Z', message: { model: 'm', usage: { input_tokens: 5 } } }], NOW, WORK).state, 'hidden');
  assert.equal(workingClock([writing('2026-12-22T10:00:00Z', '1h'), { type: 'system', subtype: 'compact_boundary', timestamp: '2026-12-22T10:30:00Z' }], NOW, WORK).state, 'hidden');
  assert.equal(workingClock([writing('2026-12-22T10:00:00Z', '1h', { isApiErrorMessage: true })], NOW, WORK).state, 'hidden');
});

test('workingClock: the turn ending hands back to cacheClock, which counts from the last real reply of the turn; a failed turn leaves its error reply out', () => {
  const before = writing('2026-12-22T10:00:00Z', '1h');
  const end = writing('2026-12-22T11:59:30Z', '1h');
  assert.deepEqual(cacheClock([before, end], NOW), { state: 'warm', reason: null, ttl: '1h', minutes: 60 });
  const failed = writing('2026-12-22T11:59:50Z', '1h', { isApiErrorMessage: true });
  assert.equal(cacheClock([before, failed], NOW).state, 'cold', 'the error reply does not refresh the clock; the 10:00 reply counts');
  assert.equal(workingClock([before, failed], NOW, WORK).state, 'warm');
});

test('workingClock does not change cacheClock: the working state still hides it there (the corpus, and the mobile app, rely on it)', () => {
  assert.equal(cacheClock([writing('2026-12-22T10:00:00Z', '1h')], NOW, { sessionState: 'working' }).reason, 'busy');
});

// The four cases where the first version differed from the shared workingClock corpus (familiar-mobile conformance, 84 cases; all 84 agree now).
const noStamp = (usage) => ({ type: 'assistant', isSidechain: false, message: { model: 'm', usage } });
const READ_ONLY = { input_tokens: 2, cache_read_input_tokens: 50000, cache_creation_input_tokens: 0 };

test('workingClock: a real reply without a timestamp still gives the full default lifetime while working (corpus case 8)', () => {
  assert.deepEqual(workingClock([noStamp(READ_ONLY)], NOW, WORK), { state: 'warm', reason: null, ttl: '5m', minutes: 5 });
  assert.equal(workingClock([noStamp(READ_ONLY)], NOW, { working: false }).reason, 'no_usage', 'between turns the same record sets no clock');
});

test('workingClock: a timestamp with an offset is no timestamp, and a working reply needs none', () => {
  const offset = { ...noStamp(READ_ONLY), timestamp: '2026-12-22T17:00:00.000+07:00' };
  assert.deepEqual(workingClock([offset], NOW, WORK), { state: 'warm', reason: null, ttl: '5m', minutes: 5 });
});

test('workingClock: a reply without a timestamp keeps its written lifetime, or inherits the earlier write', () => {
  const wrote1h = { input_tokens: 2, cache_creation_input_tokens: 500, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 500 } };
  assert.deepEqual(workingClock([noStamp(wrote1h)], NOW, WORK), { state: 'warm', reason: null, ttl: '1h', minutes: 60 });
  assert.deepEqual(workingClock([writing('2026-12-22T10:00:00Z', '1h'), noStamp(READ_ONLY)], NOW, WORK), { state: 'warm', reason: null, ttl: '1h', minutes: 60 });
});

test('workingClock: still hidden while working for a compaction, no reply, or no cache tokens (also without a timestamp)', () => {
  assert.equal(workingClock([noStamp({ input_tokens: 2 })], NOW, WORK).reason, 'no_cache_tokens');
  assert.equal(workingClock([{ type: 'system', subtype: 'compact_boundary' }], NOW, WORK).reason, 'compacted');
  assert.equal(workingClock([], NOW, WORK).reason, 'no_usage');
});

test('workingClock: working counts only as JSON true; not working is exactly cacheClock with the host offset; now is not read while working', () => {
  const rec = [writing('2026-12-22T10:00:00Z', '5m')];
  for (const w of ['true', 'working', 1, null, {}, [], false, undefined]) assert.deepEqual(workingClock(rec, NOW, { working: w }), cacheClock(rec, NOW, {}), String(w));
  assert.deepEqual(workingClock(rec, '2026-12-22T10:02:30Z', { hostOffsetMs: 240000 }), cacheClock(rec, '2026-12-22T10:02:30Z', { hostOffsetMs: 240000 }));
  assert.deepEqual(workingClock(rec, 'not a time', WORK), { state: 'warm', reason: null, ttl: '5m', minutes: 5 });
  assert.deepEqual(workingClock(rec, NOW), cacheClock(rec, NOW, {}), 'no context');
});
