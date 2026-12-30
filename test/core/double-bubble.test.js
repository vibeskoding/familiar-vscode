'use strict';
// Bug "sent twice": a message with a pasted picture stayed as a grey Queued bubble after it showed in the transcript. The record of such a message
// carries the picture as base64 inside one line, often longer than the tail window the panel reads, so the line was cut and skipped and the
// message was never matched; a picture-only record has no text and was not a prompt at all.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const host = require('../../src/core/host');
const { RecordTail, MARK_BYTES } = require('../../src/core/record-tail');
const probe = require('../../src/core/input-probe');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const T0 = Date.parse('2026-12-22T10:00:00.000Z');
const line = (record) => `${JSON.stringify(record)}\n`;
const prompt = (text, s) => ({ type: 'user', timestamp: new Date(T0 + s * 1000).toISOString(), message: { role: 'user', content: text } });
const picture = (s, bytes) => ({ type: 'user', timestamp: new Date(T0 + s * 1000).toISOString(), message: { role: 'user', content: [{ type: 'text', text: 'look [Image #1]' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(bytes) } }] } });
const WINDOW = 262144;

function transcript(records) {
  const file = path.join(tempDir('double-bubble-'), 'session.jsonl');
  fs.writeFileSync(file, records.map(line).join(''));
  return file;
}

/** A handle on a real file that counts every byte read and the biggest single buffer. */
function counting(stats) {
  return async (file) => {
    const handle = await fs.promises.open(file, 'r');
    return {
      stat: () => handle.stat(),
      close: () => handle.close(),
      async read(buffer, offset, length, position) {
        stats.bytes += length;
        stats.peak = Math.max(stats.peak, buffer.length);
        stats.reads += 1;
        return handle.read(buffer, offset, length, position);
      },
    };
  };
}
const newStats = () => ({ bytes: 0, peak: 0, reads: 0 });
const prompts = (records) => records.filter((r) => probe.inputKind(r) === 'prompt');

test('a record longer than the tail window is read by RecordTail and was lost by readTail (the defect)', async () => {
  const file = transcript([prompt('before', 0), picture(1, 3 * WINDOW), { type: 'assistant', timestamp: new Date(T0 + 2000).toISOString(), message: { content: [] } }]);
  assert.equal(prompts(probe.parseTail(await host.readTail(file, WINDOW))).length, 0, 'the cut record is skipped');
  const records = await new RecordTail(file, { windowBytes: WINDOW }).read();
  assert.equal(prompts(records).length, 1, 'the picture message');
  assert.equal(probe.inputsSince(records, T0 + 500), 1);
});

test('RecordTail: an owner-shaped record (pictures first, the text last, the timestamp after the content) is a prompt with its timestamp', async () => {
  const pics = { type: 'user', timestamp: new Date(T0 + 1000).toISOString(), message: { role: 'user', content: [{ type: 'image', source: { data: 'A'.repeat(2 * 1048576) } }, { type: 'image', source: { data: 'B'.repeat(1048576) } }, { type: 'text', text: 'last' }] } };
  const file = transcript([prompt('x', 0), { ...pics, uuid: 'u' }]);
  const records = await new RecordTail(file, { windowBytes: 1000 }).read();
  assert.equal(records.length, 1);
  assert.equal(records[0].oversize, true);
  assert.equal(probe.inputKind(records[0]), 'prompt');
  assert.equal(Date.parse(records[0].timestamp), T0 + 1000);
  assert.equal(records[0].uuid, 'u', 'the same id as the item the panel draws of it');
});

test('RecordTail: small lines parse as usual; a damaged line and a line cut by the window are skipped; appended lines come on the next read; a shorter file starts again', async () => {
  const file = path.join(tempDir('double-bubble-'), 'grow.jsonl');
  fs.writeFileSync(file, line(prompt('one', 0)) + 'not json\n' + line(prompt('two', 1)));
  const tail = new RecordTail(file, { windowBytes: 100000 });
  assert.deepEqual((await tail.read()).map((r) => r.message.content), ['one', 'two']);
  fs.appendFileSync(file, line(prompt('three', 2)));
  assert.deepEqual((await tail.read()).map((r) => r.message.content), ['one', 'two', 'three']);
  fs.appendFileSync(file, JSON.stringify(prompt('half', 3)).slice(0, 20));
  assert.equal((await tail.read()).length, 3, 'an unfinished line waits');
  fs.appendFileSync(file, `${JSON.stringify(prompt('half', 3)).slice(20)}\n`);
  assert.equal((await tail.read()).at(-1).message.content, 'half');
  fs.writeFileSync(file, line(prompt('fresh', 9)));
  assert.deepEqual((await tail.read()).map((r) => r.message.content), ['fresh']);
  const cut = new RecordTail(file, { windowBytes: 5 });
  assert.deepEqual((await cut.read()).map((r) => r.message.content), ['fresh'], 'a window inside the last line holds that line');
});

test('RecordTail: two reads at once do not share the open line', async () => {
  const file = transcript([prompt('a', 0), prompt('b', 1)]);
  const tail = new RecordTail(file);
  const [x, y] = await Promise.all([tail.read(), tail.read()]);
  assert.equal(x.length, 2);
  assert.equal(y.length, 2);
});

test('a 50 MB picture line: read in 64 KiB pieces, counted from its head and tail, never read again, and each poll well under 100 ms', async () => {
  const dir = tempDir('double-bubble-big-');
  const file = path.join(dir, 'big.jsonl');
  const head = `{"parentUuid":null,"isSidechain":false,"type":"user","message":{"role":"user","content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"`;
  const tailText = `"}},{"type":"text","text":"look [Image #1]"}]},"uuid":"u1","timestamp":"${new Date(T0 + 1000).toISOString()}"}\n`;
  const fd = fs.openSync(file, 'w');
  fs.writeSync(fd, line(prompt('before', 0)));
  fs.writeSync(fd, head);
  const block = Buffer.alloc(1048576, 65);
  for (let i = 0; i < 50; i += 1) fs.writeSync(fd, block);
  fs.writeSync(fd, tailText);
  fs.closeSync(fd);
  const size = fs.statSync(file).size;
  assert.ok(size > 50 * 1048576);
  const stats = newStats();
  const tail = new RecordTail(file, { open: counting(stats) });
  const start = process.hrtime.bigint();
  const first = await tail.read();
  const firstMs = Number(process.hrtime.bigint() - start) / 1e6;
  assert.equal(prompts(first).length, 1);
  assert.equal(probe.inputsSince(first, T0 + 500), 1, 'the picture message is counted from its head and tail');
  assert.ok(stats.peak <= 65536, `the biggest buffer is one piece: ${stats.peak}`);
  assert.ok(process.memoryUsage().arrayBuffers < 50 * 1048576, 'the line is not in memory');
  const before = { ...stats };
  const times = [];
  for (let i = 0; i < 5; i += 1) {
    const t0 = process.hrtime.bigint();
    assert.equal(probe.inputsSince(await tail.read(), T0 + 500), 1);
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  // Each poll reads only the bytes just before its position (a same-size rewrite keeps the stat on Windows), never the line it has counted.
  assert.equal(stats.bytes - before.bytes, times.length * MARK_BYTES, `each later poll reads the ${MARK_BYTES} bytes before its position and nothing else`);
  assert.ok(Math.max(...times) < 100, `each later poll is well under 100 ms: ${times.map((t) => t.toFixed(2)).join(', ')}`);
  fs.appendFileSync(file, line(prompt('after', 5)));
  const grown = await tail.read();
  assert.equal(grown.at(-1).message.content, 'after');
  assert.ok(stats.bytes - before.bytes < 70000, 'only the appended line was read');
  console.log(`# 50 MB line: first poll ${firstMs.toFixed(1)} ms, ${(before.bytes / 1048576).toFixed(0)} MiB read once (forward scan plus line-start search), peak buffer ${stats.peak} B`);
});

test('a picture-only message is a prompt; a tool result with a picture, a meta record and a harness record are not', () => {
  const only = { type: 'user', timestamp: new Date(T0).toISOString(), message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', data: 'AA' } }] } };
  assert.equal(probe.inputKind(only), 'prompt');
  assert.equal(probe.inputKind({ ...only, isMeta: true }), undefined);
  assert.equal(probe.inputKind({ ...only, rowSource: 'harness' }), undefined);
  const result = { ...only, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: [{ type: 'image', source: { data: 'AA' } }] }] } };
  assert.equal(probe.inputKind(result), undefined);
  assert.equal(probe.inputKind({ ...only, message: { role: 'user', content: [] } }), undefined);
});

test('a prompt that a busy turn pushed out of the window between two polls is still returned once', async () => {
  const file = transcript([prompt('start', 0)]);
  const tail = new RecordTail(file, { windowBytes: 1000 });
  await tail.read();
  const noise = { type: 'assistant', timestamp: new Date(T0 + 3000).toISOString(), message: { content: [{ type: 'text', text: 'x'.repeat(4000) }] } };
  fs.appendFileSync(file, line(prompt('woi', 2)) + line(noise));
  assert.equal(prompts(await tail.read()).some((r) => r.message.content === 'woi'), true, 'seen although far above the window');
  assert.equal(prompts(await tail.read()).some((r) => r.message.content === 'woi'), false, 'then it leaves the window');
});
