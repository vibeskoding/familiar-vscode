'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const util = require('../../src/core/util');
const h = require('./helpers');

test.after(h.cleanup);

const collect = async (gen) => {
  const out = [];
  for await (const line of gen) out.push(line);
  return out;
};

test('mapLimit: order kept, concurrency capped, empty input, errors propagate', async () => {
  let running = 0;
  let peak = 0;
  const out = await util.mapLimit([5, 1, 4, 2, 3, 6, 7, 8], 3, async (n) => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((r) => setTimeout(r, n));
    running -= 1;
    return n * 2;
  });
  assert.deepEqual(out, [10, 2, 8, 4, 6, 12, 14, 16]);
  assert.ok(peak <= 3 && peak >= 2, `peak ${peak}`);
  assert.deepEqual(await util.mapLimit([], 4, async () => 1), []);
  assert.deepEqual(await util.mapLimit([1], 16, async (x) => x), [1]);
  await assert.rejects(util.mapLimit([1, 2, 3], 2, async (x) => { if (x === 2) throw new Error('bad'); return x; }), /bad/);
});

test('mapLimit handles a very large array without a spread or stack overflow', async () => {
  const items = Array.from({ length: 300000 }, (_, i) => i);
  const out = await util.mapLimit(items, 16, async (x) => x);
  assert.equal(out.length, 300000);
  assert.equal(out[299999], 299999);
});

test('SingleFlight: same key shares one run, a settled key runs again, different keys are independent', async () => {
  const flight = new util.SingleFlight();
  let runs = 0;
  const slow = async () => { runs += 1; await new Promise((r) => setTimeout(r, 20)); return runs; };
  const a = flight.run('k', slow);
  const b = flight.run('k', slow);
  assert.equal(a, b);
  assert.equal(await a, 1);
  assert.equal(await flight.run('k', slow), 2);
  const before = runs;
  await Promise.all([flight.run('x', slow), flight.run('y', slow)]);
  assert.equal(runs, before + 2, 'two keys, two runs');
  await assert.rejects(flight.run('e', async () => { throw new Error('fail'); }), /fail/);
  assert.equal(await flight.run('e', async () => 'again'), 'again', 'a failure does not stick');
});

test('readLines: LF, CRLF, last line without newline, blank lines, empty file', async () => {
  const dir = h.tempDir();
  const f = path.join(dir, 'a.jsonl');
  fs.writeFileSync(f, 'one\ntwo\r\n\nthree');
  assert.deepEqual(await collect(util.readLines(f)), ['one', 'two', '', 'three']);
  fs.writeFileSync(f, 'one\n');
  assert.deepEqual(await collect(util.readLines(f)), ['one']);
  fs.writeFileSync(f, '');
  assert.deepEqual(await collect(util.readLines(f)), []);
  await assert.rejects(collect(util.readLines(path.join(dir, 'missing'))), { code: 'ENOENT' });
});

test('readLines: a line over the cap is skipped whole, neighbours survive (cap, cap + 1)', async () => {
  const dir = h.tempDir();
  const f = path.join(dir, 'a.jsonl');
  const cap = 100;
  fs.writeFileSync(f, `first\n${'x'.repeat(cap)}\n${'y'.repeat(cap + 1)}\nlast`);
  assert.deepEqual(await collect(util.readLines(f, { maxLineChars: cap })), ['first', 'x'.repeat(cap), 'last']);
  fs.writeFileSync(f, `${'z'.repeat(cap + 5)}`);
  assert.deepEqual(await collect(util.readLines(f, { maxLineChars: cap })), [], 'an over-long last line without newline is skipped too');
});

test('readLines: lines across the 64 KiB chunk boundary stay intact and over-long ones are skipped', async () => {
  const dir = h.tempDir();
  const f = path.join(dir, 'big.jsonl');
  const filler = `${'ü日本語😀'.repeat(20000)}`;
  const lines = ['head', filler, 'ü'.repeat(70000), 'tail'];
  fs.writeFileSync(f, lines.join('\n'));
  const got = await collect(util.readLines(f, { maxLineChars: 1024 * 1024 }));
  assert.deepEqual(got, lines);
  const skipped = await collect(util.readLines(f, { maxLineChars: 1000 }));
  assert.deepEqual(skipped, ['head', 'tail']);
});

test('readLines: byte range [start, end) and early stop', async () => {
  const dir = h.tempDir();
  const f = path.join(dir, 'a.jsonl');
  fs.writeFileSync(f, 'aaaa\nbbbb\ncccc\n');
  assert.deepEqual(await collect(util.readLines(f, { start: 5, end: 10 })), ['bbbb']);
  assert.deepEqual(await collect(util.readLines(f, { start: 5 })), ['bbbb', 'cccc']);
  assert.deepEqual(await collect(util.readLines(f, { end: 7 })), ['aaaa', 'bb']);
  assert.deepEqual(await collect(util.readLines(f, { start: 3, end: 3 })), []);
  assert.deepEqual(await collect(util.readLines(f, { start: 9, end: 3 })), []);
  const seen = [];
  for await (const line of util.readLines(f)) {
    seen.push(line);
    break;
  }
  assert.deepEqual(seen, ['aaaa']);
});
