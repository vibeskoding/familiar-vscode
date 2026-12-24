'use strict';
// A message delivered in the middle of a turn is an attachment record: the channel counts it, the panel draws it once, and it never cuts the chain.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const probe = require('../../src/core/input-probe');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { RecordTail } = require('../../src/core/record-tail');
const { isMidTurnMessage, contentOf } = require('../../src/core/queued-command');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const T0 = Date.parse('2026-12-22T10:00:00.000Z');
const at = (s) => new Date(T0 + s * 1000).toISOString();
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const base = (n, parent, type) => ({ parentUuid: parent === null ? null : uid(parent), isSidechain: false, type, uuid: uid(n), timestamp: at(n), sessionId: uid(99) });
const user = (n, parent, text) => ({ ...base(n, parent, 'user'), message: { role: 'user', content: text } });
const reply = (n, parent, content) => ({ ...base(n, parent, 'assistant'), message: { role: 'assistant', content, stop_reason: 'end_turn' } });
/** The shape observed on CLI 2.1.348, field order included. */
const midTurn = (n, parent, prompt, extra = {}) => ({ parentUuid: uid(parent), isSidechain: false, attachment: { type: 'queued_command', prompt, source_uuid: uid(500 + n), commandMode: 'prompt', origin: { kind: 'human' }, timestamp: at(n), humanTurn: true, ...extra }, type: 'attachment', uuid: uid(n), timestamp: at(n), sessionId: uid(99) });

function write(records) {
  const file = path.join(tempDir('queued-command-'), `${uid(99)}.jsonl`);
  fs.writeFileSync(file, records.map((r) => `${JSON.stringify(r)}\n`).join(''));
  return file;
}
const items = async (records) => {
  const session = new TranscriptSession({ file: write(records), cwd: '/w' });
  await session.refresh();
  return (await session.window(0, session.size)).items;
};

test('only a person\'s prompt counts: not a task notification, not another attachment, not a user record', () => {
  assert.equal(isMidTurnMessage(midTurn(1, 0, 'x')), true);
  assert.equal(isMidTurnMessage(midTurn(1, 0, 'x', { origin: undefined })), true);
  assert.equal(isMidTurnMessage(midTurn(1, 0, 'x', { commandMode: 'task-notification' })), false);
  assert.equal(isMidTurnMessage(midTurn(1, 0, 'x', { origin: { kind: 'task' } })), false);
  assert.equal(isMidTurnMessage({ type: 'attachment', attachment: { type: 'skill_listing' } }), false);
  assert.equal(isMidTurnMessage(user(1, null, 'x')), false);
  assert.equal(contentOf(midTurn(1, 0, 'said')), 'said');
  assert.equal(contentOf(user(1, null, 'typed')), 'typed');
  assert.equal(contentOf(null), undefined);
});

test('the channel counts it as a prompt that arrived, with its words, and never as a draft left in the box', () => {
  const record = midTurn(5, 4, 'hurry up');
  assert.equal(probe.inputKind(record), 'prompt');
  assert.equal(probe.userText(record), 'hurry up');
  assert.equal(probe.userText(midTurn(5, 4, [{ type: 'image', source: {} }, { type: 'text', text: 'see' }])), 'see');
  assert.equal(probe.inputsSince([record], T0), 1);
  assert.equal(probe.draftMayRemain([user(1, null, 'q'), reply(2, 1, [{ type: 'text', text: 'ok' }]), record], { nowMs: T0 + 60000 }), false);
  assert.equal(probe.inputKind(midTurn(5, 4, 'x', { commandMode: 'task-notification' })), undefined);
});

test('the panel draws it once, in place, and nothing written before or after it disappears', async () => {
  const tool = { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/w/a' } };
  const result = { ...base(4, 3, 'user'), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x' }] } };
  const skipped = { parentUuid: uid(4), isSidechain: false, attachment: { type: 'total_tokens_reminder' }, type: 'attachment', uuid: uid(5), timestamp: at(5), sessionId: uid(99) };
  const list = [user(1, null, 'start'), reply(2, 1, [{ type: 'text', text: 'reading' }]), reply(3, 2, [tool]), result, skipped, midTurn(6, 4, 'also this'), reply(7, 6, [{ type: 'text', text: 'done, with that' }])];
  const got = await items(list);
  assert.deepEqual(got.filter((i) => i.k === 'user').map((i) => i.text), ['start', 'also this']);
  assert.ok(got.some((i) => JSON.stringify(i).includes('reading')), 'the reply before it stays');
  assert.ok(JSON.stringify(got.at(-1)).includes('done, with that'));
});

test('a long mid-turn message (beyond the head the index reads) is still drawn whole; a task notification never is', async () => {
  const long = `long ${'word '.repeat(3000)}end`;
  const got = await items([user(1, null, 'start'), reply(2, 1, [{ type: 'text', text: 'ok' }]), midTurn(3, 2, long), midTurn(4, 3, 'note', { commandMode: 'task-notification' })]);
  const users = got.filter((i) => i.k === 'user');
  assert.equal(users.length, 2);
  assert.ok(users[1].text.startsWith('long word') && users[1].text.trimEnd().endsWith('end'));
});

test('a mid-turn line too long to hold is still counted by the record tail', async () => {
  const file = write([midTurn(1, 0, [{ type: 'image', source: { data: 'A'.repeat(2 * 1048576) } }])]);
  const records = await new RecordTail(file, { windowBytes: 1000 }).read();
  assert.equal(records[0].oversize, true);
  assert.equal(probe.inputKind(records[0]), 'prompt');
  assert.equal(Date.parse(records[0].timestamp), T0 + 1000);
});

test('the working line gets the output tokens of the running turn, one count per message', async () => {
  const out = (n, parent, id, tokens, content) => ({ ...base(n, parent, 'assistant'), message: { id, role: 'assistant', content, usage: { input_tokens: 5, output_tokens: tokens } } });
  const session = new TranscriptSession({ file: write([
    user(1, null, 'earlier'), out(2, 1, 'msg_old', 999, [{ type: 'text', text: 'old turn' }]),
    user(3, 2, 'now'), out(4, 3, 'msg_a', 100, [{ type: 'thinking', thinking: 'x' }]), out(5, 4, 'msg_a', 100, [{ type: 'tool_use', id: 't', name: 'Read', input: {} }]), out(6, 5, 'msg_b', 31, [{ type: 'text', text: 'y' }]),
  ]), cwd: '/w' });
  await session.refresh();
  assert.equal(session.turnState().tokens, 131);
});
