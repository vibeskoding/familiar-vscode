'use strict';
// Bug "sent twice": a message with a pasted picture stayed as a grey Queued bubble after it showed in the transcript. The record of such a message
// carries the picture as base64 inside one line, often longer than the tail window the panel reads, so the line was cut and skipped and the
// message was never matched; a picture-only record has no text and was not a prompt at all.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const host = require('../../src/core/host');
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

test('a record longer than the tail window is read whole by readTailLines and was lost by readTail', async () => {
  const file = transcript([prompt('before', 0), picture(1, 3 * WINDOW), { type: 'assistant', timestamp: new Date(T0 + 2000).toISOString(), message: { content: [] } }]);
  const old = probe.parseTail(await host.readTail(file, WINDOW));
  assert.equal(old.some((r) => probe.inputKind(r) === 'prompt'), false, 'the cut record is skipped: the defect');
  const records = probe.parseTail(await host.readTailLines(file, WINDOW));
  assert.equal(records.filter((r) => probe.inputKind(r) === 'prompt').length, 1, 'the picture message, read whole (the record before it is outside the window)');
  assert.equal(probe.inputsSince(records, T0 + 500), 1);
});

test('readTailLines: a window that starts on a line start adds nothing; a short file is read whole; the line start is found across several pieces', async () => {
  const small = transcript([prompt('a', 0), prompt('b', 1)]);
  assert.equal(await host.readTailLines(small, WINDOW), fs.readFileSync(small, 'utf8'));
  const head = `${JSON.stringify(prompt('x'.repeat(1000), 0))}\n`;
  const tail = `${JSON.stringify(prompt('y', 1))}\n`;
  const exact = path.join(tempDir('double-bubble-'), 'exact.jsonl');
  fs.writeFileSync(exact, head + tail);
  assert.equal(await host.readTailLines(exact, Buffer.byteLength(tail)), tail, 'the window starts right after a newline');
  assert.equal(await host.readTailLines(exact, Buffer.byteLength(tail) + 1), head + tail, 'one byte more is the whole line before');
  const long = transcript([prompt('z'.repeat(200000), 0), prompt('end', 1)]);
  const last = Buffer.byteLength(JSON.stringify(prompt('end', 1))) + 1;
  assert.equal(probe.parseTail(await host.readTailLines(long, last - 5)).length, 1, 'a window inside the last line holds that line');
  assert.equal(probe.parseTail(await host.readTailLines(long, last - 5))[0].message.content, 'end');
  assert.equal(probe.parseTail(await host.readTailLines(long, last + 5)).length, 2, 'a window inside the long line before it holds that line whole, across several pieces');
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
