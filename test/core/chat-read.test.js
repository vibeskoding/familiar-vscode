'use strict';
// Reading one record without holding picture bytes: a short line is parsed and its pictures emptied; a long line is filtered chunk by chunk.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { readRecord, RunFilter, CHUNK_BYTES, WHOLE_BYTES, RUN_MIN } = require('../../src/core/chat-read');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const base64 = (n) => Buffer.alloc(n, 0x5a).toString('latin1').replace(/Z/g, 'A').padEnd(n, 'Q');
const record = (text, pictureBytes) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: base64(pictureBytes) } }] } });

async function readFrom(line) {
  const file = path.join(tempDir('chat-read-'), 'a.jsonl');
  fs.writeFileSync(file, `${line}\n`);
  const handle = await fs.promises.open(file, 'r');
  try {
    return await readRecord(handle, 0, Buffer.byteLength(line));
  } finally {
    await handle.close();
  }
}

test('a short record is parsed and its picture is emptied', async () => {
  const doc = await readFrom(record('look at this', 500));
  assert.equal(doc.message.content[0].text, 'look at this');
  assert.deepEqual(doc.message.content[1].source, { type: 'base64', media_type: 'image/png' });
});

test('a record of several MiB keeps its text and drops every picture byte (before, between and after the text; across chunk edges)', async () => {
  for (const size of [WHOLE_BYTES + 10, CHUNK_BYTES * 3 + 17, 6 * 1024 * 1024]) {
    const text = 'Pertanyaan: apa kabar café? 你好';
    const doc = await readFrom(record(text, size));
    assert.equal(doc.message.content[0].text, text, String(size));
    const kept = JSON.stringify(doc);
    assert.ok(kept.length < 5000, `${size} bytes became ${kept.length}`);
  }
  const two = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', data: base64(700000) } }, { type: 'text', text: 'between' }, { type: 'image', source: { type: 'base64', data: base64(700000) } }, { type: 'text', text: 'after' }] } });
  const doc = await readFrom(two);
  assert.deepEqual(doc.message.content.filter((b) => b.type === 'text').map((b) => b.text), ['between', 'after']);
  assert.equal(doc.message.content.filter((b) => b.type === 'image').length, 2);
});

test('a long text that is not a picture stays whole, even a long word below the run length, and an escape is never split', async () => {
  const word = 'x'.repeat(RUN_MIN - 10);
  const text = `${word}\n${'é'.repeat(WHOLE_BYTES)}\\n${word}`;
  const doc = await readFrom(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } }));
  assert.equal(doc.message.content[0].text, text);
});

test('a line that is not JSON, or an empty one, gives undefined', async () => {
  assert.equal(await readFrom('{"type":"user","message":'), undefined);
  assert.equal(await readFrom('not json'), undefined);
});

test('RunFilter: a run over the limit is dropped across chunks, a shorter one is kept, state survives between pushes', () => {
  const filter = new RunFilter();
  const parts = [filter.push(Buffer.from(`"a":"${'A'.repeat(1500)}`)), filter.push(Buffer.from(`${'B'.repeat(1500)}"`)), filter.push(Buffer.from('}'))];
  const out = Buffer.concat(parts).toString();
  assert.ok(out.endsWith('"}'));
  assert.ok(out.length < 1600, 'the run that went over the limit is gone from the point it passed it');
  const keep = new RunFilter().push(Buffer.from(`"a":"${'A'.repeat(RUN_MIN - 1)}"`));
  assert.equal(keep.length, RUN_MIN + 5 - 1 + 1);
});
