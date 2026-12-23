'use strict';
// What reading the agents' files costs: a file that was not written since it was read is not opened again, and a logged API request (most of
// the bytes of a sub-agent's file) is passed over. Fake files under .cache only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('./helpers');
const { MainLedger } = require('../../src/core/agents-ledger');
const { SideFiles } = require('../../src/core/agents-side');
const { openRegular, readLines } = require('../../src/core/util');

test.after(cleanup);

const line = (o) => `${JSON.stringify(o)}\n`;
const reply = (id, at) => ({ type: 'assistant', timestamp: `2026-12-22T06:00:0${at}.000Z`, message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: '/p/a.js' } }] } });

/** `openRegular` that counts the files it opened. */
function counting() {
  const opened = [];
  return { opened, open: (file) => { opened.push(path.basename(file)); return openRegular(file); } };
}

test('a sub-agent file that was not written since it was read is not opened again; a written one is', async () => {
  const dir = tempDir('test-reading-');
  for (const id of ['a1', 'a2', 'a3']) fs.writeFileSync(path.join(dir, `agent-${id}.jsonl`), line(reply('t1', 1)));
  const seam = counting();
  const side = new SideFiles({ dir, open: seam.open });
  await side.update();
  assert.deepEqual([...new Set(seam.opened)].sort(), ['agent-a1.jsonl', 'agent-a2.jsonl', 'agent-a3.jsonl']);
  seam.opened.length = 0;
  await side.update();
  assert.deepEqual(seam.opened, [], 'nothing changed: nothing is opened');
  fs.appendFileSync(path.join(dir, 'agent-a2.jsonl'), line(reply('t2', 2)));
  await side.update();
  assert.deepEqual([...new Set(seam.opened)], ['agent-a2.jsonl']);
  assert.equal(side.agents.get('a2').tools.size, 2);
});

test('a sub-agent file rewritten to the same size is read again', async () => {
  const dir = tempDir('test-reading-');
  const file = path.join(dir, 'agent-a1.jsonl');
  fs.writeFileSync(file, line(reply('t1', 1)));
  const side = new SideFiles({ dir });
  await side.update();
  fs.writeFileSync(file, line(reply('t9', 1)));
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
  await side.update();
  assert.deepEqual([...side.agents.get('a1').tools], ['t9']);
});

test('the main transcript is not opened again until it is written', async () => {
  const file = path.join(tempDir('test-reading-'), 's.jsonl');
  const agent = (id) => ({ type: 'assistant', timestamp: '2026-12-22T06:00:00.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Agent', input: { description: 'd', prompt: 'p' } }] } });
  fs.writeFileSync(file, line(agent('toolu_a')));
  const seam = counting();
  const ledger = new MainLedger({ file, open: seam.open });
  assert.equal(await ledger.update(), true);
  assert.ok(seam.opened.length > 0);
  seam.opened.length = 0;
  assert.equal(await ledger.update(), false);
  assert.deepEqual(seam.opened, []);
  fs.appendFileSync(file, line(agent('toolu_b')));
  assert.equal(await ledger.update(), true);
  assert.equal(ledger.calls.size, 2);
});

test('lines with the skipped start are passed over, whatever their length, and the offset moves past them', async () => {
  const file = path.join(tempDir('test-reading-'), 's.jsonl');
  const blob = (n) => `{"type":"api-request-blob","x":"${'b'.repeat(n)}"}`;
  // The second blob starts a few bytes before the end of the first 64 KiB chunk, so its start is split over two chunks.
  const first = `{"type":"user","x":"${'u'.repeat(65536 - 40)}"}`;
  const lines = [first, blob(200000), '{"type":"assistant"}', blob(10), '{"type":"api"}', blob(5)];
  fs.writeFileSync(file, `${lines.join('\n')}`);
  const state = {};
  const got = [];
  for await (const text of readLines(file, { state, skipPrefix: Buffer.from('{"type":"api-request-blob"') })) got.push(text);
  assert.deepEqual(got, [first, '{"type":"assistant"}', '{"type":"api"}']);
  assert.equal(state.offset, fs.statSync(file).size - Buffer.byteLength(blob(5)), 'after the last line break');
});
