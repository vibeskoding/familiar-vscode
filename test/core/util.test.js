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
  assert.deepEqual(await collect(util.readLines(f, { maxLineBytes: cap })), ['first', 'x'.repeat(cap), 'last']);
  fs.writeFileSync(f, `${'z'.repeat(cap + 5)}`);
  assert.deepEqual(await collect(util.readLines(f, { maxLineBytes: cap })), [], 'an over-long last line without newline is skipped too');
});

test('readLines: lines across the 64 KiB chunk boundary stay intact and over-long ones are skipped', async () => {
  const dir = h.tempDir();
  const f = path.join(dir, 'big.jsonl');
  const filler = `${'ü日本語😀'.repeat(20000)}`;
  const lines = ['head', filler, 'ü'.repeat(70000), 'tail'];
  fs.writeFileSync(f, lines.join('\n'));
  const got = await collect(util.readLines(f, { maxLineBytes: 1024 * 1024 }));
  assert.deepEqual(got, lines);
  const skipped = await collect(util.readLines(f, { maxLineBytes: 1000 }));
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

test('readLines: state.offset follows the last line that ended with a line break', async () => {
  const dir = h.tempDir();
  const f = path.join(dir, 'a.jsonl');
  const read = async (opts) => {
    const state = {};
    await collect(util.readLines(f, { ...opts, state }));
    return state.offset;
  };
  fs.writeFileSync(f, 'aaaa\nbbbb\ncc');
  assert.equal(await read({}), 10, 'the unterminated last line is not counted');
  fs.writeFileSync(f, 'aaaa\nbbbb\n');
  assert.equal(await read({}), 10);
  assert.equal(await read({ start: 5 }), 10);
  assert.equal(await read({ start: 5, end: 8 }), 5, 'no complete line inside the range');
  assert.equal(await read({ start: 3, end: 3 }), 3);
  fs.writeFileSync(f, `ok\n${'x'.repeat(50)}\nü日\r\nz\n`);
  assert.equal(await read({ maxLineBytes: 10 }), fs.statSync(f).size, 'skipped lines still advance the offset');
  fs.writeFileSync(f, '');
  assert.equal(await read({}), 0);
});

test('N-11: readLines opens like the other reads: a symbolic link is not followed and a FIFO does not block', { skip: process.platform === 'win32' }, async () => {
  const dir = h.tempDir();
  const real = path.join(dir, 'real.jsonl');
  fs.writeFileSync(real, 'secret\n');
  fs.symlinkSync(real, path.join(dir, 'link.jsonl'));
  await assert.rejects(collect(util.readLines(path.join(dir, 'link.jsonl'))), { code: 'ELOOP' });
  const fifo = path.join(dir, 'pipe.jsonl');
  require('child_process').execFileSync('mkfifo', [fifo]);
  const outcome = await Promise.race([
    collect(util.readLines(fifo)).then(() => ({ read: true }), (error) => ({ error })),
    new Promise((resolve) => setTimeout(() => resolve({ hung: true }), 2000).unref()),
  ]);
  assert.equal(outcome.hung, undefined, 'a FIFO must not block');
  assert.equal(outcome.error && outcome.error.code, 'ENOTREG');
  assert.deepEqual(await collect(util.readLines(real)), ['secret'], 'a regular file still reads');
});

test('N-11: readLines releases the file handle when the consumer stops early', { skip: !fs.existsSync('/proc/self/fd') }, async () => {
  const f = path.join(h.tempDir(), 'early.jsonl');
  fs.writeFileSync(f, `${'x'.repeat(100)}\n`.repeat(2000));
  const before = fs.readdirSync('/proc/self/fd').length;
  for (let i = 0; i < 20; i += 1) {
    for await (const line of util.readLines(f)) {
      assert.ok(line);
      break;
    }
  }
  assert.ok(fs.readdirSync('/proc/self/fd').length <= before + 1, 'no handle is left open');
});

test('createLimiter: at most N calls at once across all callers, results and errors pass through', async () => {
  const limit = util.createLimiter(3);
  let running = 0;
  let peak = 0;
  const job = (n) => limit(async () => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((r) => setTimeout(r, 5));
    running -= 1;
    return n;
  });
  const results = await Promise.all([...Array(12).keys()].map(job));
  assert.deepEqual(results, [...Array(12).keys()]);
  assert.equal(peak, 3);
  await assert.rejects(limit(async () => { throw new Error('boom'); }), /boom/);
  assert.equal(await limit(async () => 'still works'), 'still works', 'a failure frees its slot');
});

test('mapChunked: order and index kept, concurrency capped inside a chunk, a turn of the event loop between chunks', async () => {
  let running = 0;
  let peak = 0;
  const seen = [];
  let turns = 0;
  let spinning = true;
  const spin = () => { turns += 1; if (spinning) setImmediate(spin); };
  setImmediate(spin);
  const items = Array.from({ length: 23 }, (_, i) => i);
  const out = await util.mapChunked(items, 5, 3, async (n, i) => {
    running += 1;
    peak = Math.max(peak, running);
    await Promise.resolve();
    running -= 1;
    seen.push(i);
    return n * 2;
  });
  spinning = false;
  assert.deepEqual(out, items.map((n) => n * 2));
  assert.deepEqual([...seen].sort((a, b) => a - b), items, 'fn gets the index in the whole list');
  assert.ok(peak <= 3 && peak >= 2, `peak ${peak}`);
  assert.ok(turns >= 4, `5 chunks give 4 turns of the loop, saw ${turns}`);
  assert.deepEqual(await util.mapChunked([], 5, 3, async () => 1), []);
  assert.deepEqual(await util.mapChunked([7], 5, 3, async (x) => x), [7]);
  assert.deepEqual(await util.mapChunked([1, 2, 3, 4, 5], 5, 2, async (x) => x), [1, 2, 3, 4, 5], 'exactly one chunk: no yield needed');
  for (const bad of [0, -1, NaN, 1.5, Infinity, undefined, '5']) await assert.rejects(() => util.mapChunked([1, 2], bad, 2, async (x) => x), RangeError, String(bad));
  await assert.rejects(() => util.mapChunked([1, 2, 3], 2, 2, async (x) => { if (x === 3) throw new Error('boom'); return x; }), /boom/);
});

test('yieldToLoop resolves after the I/O and timers that are due', async () => {
  const order = [];
  setImmediate(() => order.push('immediate'));
  await util.yieldToLoop();
  order.push('after yield');
  assert.deepEqual(order, ['immediate', 'after yield']);
});

test('readLines: a line over the cap is reported as skipped, also when it starts and ends in one chunk', async () => {
  const f = path.join(h.tempDir(), 'capped.txt');
  fs.writeFileSync(f, 'one\nfar too long for the cap\ntwo\n');
  const state = {};
  const lines = [];
  for await (const line of util.readLines(f, { maxLineBytes: 8, state })) lines.push(line);
  assert.deepEqual([lines, state.skipped], [['one', 'two'], true]);
});
