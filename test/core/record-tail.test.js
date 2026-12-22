'use strict';
// The incremental reader of a transcript's end (src/core/record-tail.js): what it has read stays read only while the file is the same one, grown by appends.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { RecordTail } = require('../../src/core/record-tail');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const line = (text) => `${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`;
const texts = (records) => records.map((r) => r.message.content);
const fileWith = (name, ...lines) => {
  const file = path.join(tempDir(`test-record-tail-${name}-`), 's.jsonl');
  fs.writeFileSync(file, lines.join(''));
  return file;
};

test('appended lines are added to what was read, once each', async () => {
  const file = fileWith('append', line('one'));
  const tail = new RecordTail(file);
  assert.deepEqual(texts(await tail.read()), ['one']);
  fs.appendFileSync(file, line('two'));
  assert.deepEqual(texts(await tail.read()), ['one', 'two']);
  assert.deepEqual(texts(await tail.read()), ['one', 'two']);
});

test('a file rewritten in place with the same or a larger size is read from the start again, not from the old offset', async () => {
  for (const [name, next] of [['same-size', 'neo'], ['larger', 'a much longer replacement text']]) {
    const file = fileWith(name, line('old'));
    const tail = new RecordTail(file);
    await tail.read();
    fs.writeFileSync(file, line(next) + (name === 'larger' ? line('second') : ''));
    assert.deepEqual(texts(await tail.read()), name === 'larger' ? [next, 'second'] : [next], name);
  }
});

test('a smaller rewrite is read from the start again; an emptied file then filled again too', async () => {
  const file = fileWith('smaller', line('a long first line that goes'), line('and another'));
  const tail = new RecordTail(file);
  await tail.read();
  fs.writeFileSync(file, line('new'));
  assert.deepEqual(texts(await tail.read()), ['new']);
  fs.writeFileSync(file, '');
  assert.deepEqual(await tail.read(), []);
  fs.writeFileSync(file, line('again after empty, and longer than before'));
  assert.deepEqual(texts(await tail.read()), ['again after empty, and longer than before']);
});

test('a line that is only half written is completed by the next read', async () => {
  const whole = line('split');
  const file = fileWith('half', line('first'), whole.slice(0, 10));
  const tail = new RecordTail(file);
  assert.deepEqual(texts(await tail.read()), ['first']);
  fs.appendFileSync(file, whole.slice(10));
  assert.deepEqual(texts(await tail.read()), ['first', 'split']);
});
