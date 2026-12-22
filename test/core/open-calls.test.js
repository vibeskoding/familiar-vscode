'use strict';
// Every open call of a session, sub-agents' included (src/core/open-calls.js), and the pick of the one a waiting card shows. A sub-agent's
// permission prompt is only in its own file, so without this a session waiting on it had no card at all.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { OpenCalls } = require('../../src/core/open-calls');
const { pick } = require('../../src/core/waiting-request');
const { AnswerGateway } = require('../../src/core/answer-gateway');
const { fingerprint } = require('../../src/core/pending-call');

const SID = '00000000-0000-4000-8000-000000000001';
const CMD = 'new=(${(f)"$(ls)"}); echo ${#new}';
const use = (id, name, input, extra = {}) => ({ type: 'assistant', ...extra, message: { content: [{ type: 'tool_use', id, name, input }] } });
const result = (id, extra = {}) => ({ type: 'user', ...extra, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
const SIDE = { isSidechain: true };

let counter = 0;
function tree({ main = [], agents = {} } = {}) {
  counter += 1;
  const root = path.resolve('.cache', 'open-calls', `${process.pid}-${counter}`);
  const dir = path.join(root, SID, 'subagents');
  fs.mkdirSync(path.join(dir, 'workflows', 'w1'), { recursive: true });
  const write = (file, records) => fs.writeFileSync(file, records.map((r) => `${JSON.stringify(r)}\n`).join(''));
  for (const [id, { records, meta, folder = '' }] of Object.entries(agents)) {
    write(path.join(dir, folder, `agent-${id}.jsonl`), records);
    if (meta) fs.writeFileSync(path.join(dir, folder, `agent-${id}.meta.json`), JSON.stringify(meta));
  }
  const world = { main: [...main], root, dir, write };
  world.open = new OpenCalls({ records: async () => world.main, locate: async () => path.join(root, `${SID}.jsonl`) });
  return world;
}

test('a sub-agent call is listed with the name it was given, and the Agent call that waits for it is not', async () => {
  const world = tree({
    main: [use('m1', 'Agent', { prompt: 'x' })],
    agents: { a1: { records: [use('t1', 'Bash', { command: CMD }, SIDE)], meta: { name: 'ci-platforms', agentType: 'general-purpose' } } },
  });
  const { calls, complete } = await world.open.list(SID);
  assert.equal(complete, true);
  assert.deepEqual(calls.map((c) => [c.id, c.agent, c.input.command]), [['t1', 'ci-platforms', CMD]]);
  assert.equal(await world.open.agentName(SID, 'a1'), 'ci-platforms');
  assert.equal(await world.open.agentName(SID, '../x'), '');
});

test('nested folders are read; a finished call, an old file and a missing folder give nothing', async () => {
  const world = tree({ agents: {
    a1: { records: [use('t1', 'Bash', { command: 'a' }, SIDE), result('t1', SIDE)] },
    a2: { records: [use('t2', 'Bash', { command: 'b' }, SIDE)], folder: path.join('workflows', 'w1'), meta: { description: 'probe' } },
  } });
  assert.deepEqual((await world.open.list(SID)).calls.map((c) => [c.id, c.agent]), [['t2', 'probe']]);
  assert.deepEqual((await world.open.list(SID, { since: Date.now() + 60000 })).calls, [], 'written before the process started');
  const none = new OpenCalls({ records: async () => [], locate: async () => undefined });
  assert.deepEqual(await none.list(SID), { calls: [], complete: true });
});

test('a changed file is read again, and the result of a sub-agent call is found in its own file', async () => {
  const world = tree({ agents: { a1: { records: [use('t1', 'Bash', { command: 'a' }, SIDE)] } } });
  assert.equal((await world.open.list(SID)).calls.length, 1);
  assert.equal(await world.open.answered(SID, 't1'), false);
  world.write(path.join(world.dir, 'agent-a1.jsonl'), [use('t1', 'Bash', { command: 'a' }, SIDE), result('t1', SIDE)]);
  assert.equal(await world.open.answered(SID, 't1'), true);
  assert.equal((await world.open.list(SID)).calls.length, 0);
});

test('pick: keys only for the one open call that fits the row; the needs line chooses what is shown, never what is answered', () => {
  const bash = { id: 'a', name: 'Bash', kind: 'permission', input: { command: 'one\ntwo' } };
  const other = { id: 'b', name: 'Bash', kind: 'permission', input: { command: 'sleep 60' } };
  const sole = pick({ situation: 'permission', calls: [bash], complete: true });
  assert.deepEqual([sole.call.id, sole.why], ['a', undefined]);
  const several = pick({ situation: 'permission', calls: [bash, other], complete: true, needs: 'approve Bash: one two' });
  assert.deepEqual([several.call.id, several.why], ['a', 'several']);
  assert.equal(pick({ situation: 'permission', calls: [bash, other], complete: true, needs: 'approve Bash: three' }).call, undefined);
  assert.equal(pick({ situation: 'permission', calls: [bash, { ...bash, id: 'c' }], complete: true, needs: 'approve Bash: one two' }).call, undefined, 'two alike');
  assert.equal(pick({ situation: 'permission', calls: [bash], complete: false }).why, 'unreadable');
  assert.equal(pick({ situation: 'question', calls: [bash], complete: true }).why, 'unreadable');
  assert.equal(pick({ situation: 'sandbox', calls: [bash], complete: true }).why, 'dialog');
});

test('gateway: a sub-agent call is confirmed only while it is the one open call of the whole session', async () => {
  const world = tree({ agents: { a1: { records: [use('t1', 'Bash', { command: CMD }, SIDE)] } } });
  const row = { jobId: 'aa000001', row: { status: 'waiting', waitingFor: 'permission prompt', pid: 3 } };
  const gateway = new AnswerGateway({ channel: { row: async () => row, records: async () => world.main }, needs: async () => `approve Bash: ${CMD}`, cliVersion: () => '2.1.348', open: world.open });
  const card = { id: 'k1', kind: 'permission', callId: 't1', fingerprint: fingerprint('Bash', { command: CMD }) };
  assert.deepEqual(await gateway.check(SID, card), { ok: true, jobId: 'aa000001', identified: true });
  world.main = [use('m9', 'Bash', { command: CMD })];
  assert.deepEqual(await gateway.check(SID, card), { ok: false, reason: 'call' }, 'the same command open in the main thread too');
});
