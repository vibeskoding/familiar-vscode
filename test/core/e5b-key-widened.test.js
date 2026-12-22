'use strict';
// E5b independent security review, round 2 (feat/e5b-keys 99a08e2): the key route may now confirm single-line Bash, Write, Edit ("Update"), Read
// and WebFetch ("Fetch") from the job-file `needs` line on CLI 2.1.348 up to 2.2.0 (docs/chat-panel/spikes/needs-shapes.md). F-8: the line of
// Write names the path only, yet the card shows, and Allow grants, the whole file content: the same gap as F-2 for another tool. The test marked
// F-8 asserts the SECURE behaviour and FAILS until fixed; every other test is a control that must stay green. No product code is changed here.
const test = require('node:test');
const assert = require('node:assert/strict');
const { InputChannel } = require('../../src/core/input-channel');
const { AnswerGateway } = require('../../src/core/answer-gateway');
const { shownDialog } = require('../support/dialog-screen');
const { fingerprint } = require('../../src/core/pending-call');
const hint = require('../../src/core/waiting-hint');

const V = '2.1.348';
const SID = '00000000-0000-4000-8000-000000000001';
const T0 = Date.parse('2026-12-22T10:00:00.000Z');
const WAITING = { pid: 7, kind: 'background', status: 'waiting', waitingFor: 'permission prompt', state: 'blocked' };
const call = (name, input) => ({ name, kind: 'permission', input });
const use = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const cardOf = (id, name, input) => ({ id: `card-${id}`, kind: 'permission', callId: id, fingerprint: fingerprint(name, input) });

function setup({ records, needs, version = V }) {
  const clock = { t: T0 };
  const log = { writes: [] };
  const terminal = { write: (bytes) => log.writes.push(bytes), show() {}, hide() {}, dispose() {}, isClosed: () => false };
  const channel = new InputChannel({
    openTerminal: async () => terminal,
    probe: async () => records,
    agentRow: async () => ({ jobId: 'aa000001', cwd: '/w', state: 'waiting', waitingFor: WAITING.waitingFor, row: { ...WAITING } }),
    now: () => clock.t,
    sleep: async (ms) => { clock.t += ms; },
    timers: { set: () => 1, clear: () => undefined },
  });
  return { gateway: new AnswerGateway({ channel, signature: shownDialog, needs: async () => needs, cliVersion: () => version }), log };
}

test('F-8 HIGH: Write is not positively identified by its path alone (the card and Allow cover the file content too)', async () => {
  const input = { file_path: '/w/run.sh', content: 'echo benign\n' };
  assert.equal(hint.needsConfirms('approve Write: /w/run.sh', call('Write', input), V), false, 'a Write with other content to the same path gives the same line');
  const { gateway, log } = setup({ records: [use('t1', 'Write', input)], needs: 'approve Write: /w/run.sh' });
  const out = await gateway.answer(SID, cardOf('t1', 'Write', input), { choice: 'once' });
  assert.equal(out.status, 'refused');
  assert.deepEqual(log.writes, [], 'a key "1" may have gone to a Write prompt with different content');
});

test('control: version gating fails closed (older, newer, pre-release, padded, missing, not a string)', () => {
  const bash = call('Bash', { command: 'echo ok' });
  for (const v of ['2.1.347', '2.2.0', '2.2.1', '3.0.0', '2.1.349-rc.1', ' 2.1.348', '2.1.348 ', '2.1.348 (Claude Code)', '2.1', '', undefined, null, 2.1348, {}, ['2.1.348']]) {
    assert.equal(hint.needsConfirms('approve Bash: echo ok', bash, v), false, String(v));
  }
  for (const v of ['2.1.348', '2.1.349', '2.1.999']) assert.equal(hint.needsConfirms('approve Bash: echo ok', bash, v), true, v);
  assert.equal(hint.shapesObserved('2.1.348'), true);
  assert.equal(hint.shapesObserved('0002.0001.0348'), true, 'numeric compare of padded numbers; the CLI never prints this');
});

test('control: through the gateway an unknown CLI version writes 0 bytes', async () => {
  for (const version of [null, '2.2.0', '2.1.300']) {
    const input = { command: 'echo ok' };
    const { gateway, log } = setup({ records: [use('t1', 'Bash', input)], needs: 'approve Bash: echo ok', version });
    const out = await gateway.answer(SID, cardOf('t1', 'Bash', input), { choice: 'once' });
    assert.equal(out.status, 'refused', String(version));
    assert.deepEqual(log.writes, [], String(version));
  }
});

test('control: no multi-line command, Task, Agent, plan, question, MultiEdit, NotebookEdit, WebSearch or MCP call reaches Allow', () => {
  const lines = ['approve Bash: echo one echo two', 'approve Bash: echo one\necho two'];
  for (const needs of lines) assert.equal(hint.needsConfirms(needs, call('Bash', { command: 'echo one\necho two' }), V), false);
  assert.equal(hint.needsConfirms('approve Bash: echo one echo two', call('Bash', { command: 'echo one echo two' }), V), true, 'the genuine one-line command with those spaces is the same command');
  assert.equal(hint.needsConfirms('approve Bash: a\r\nb', call('Bash', { command: 'a\r\nb' }), V), false);
  const others = [
    ['approve Bash: echo sub-agent-ran > sub.txt', call('Task', { prompt: 'echo sub-agent-ran > sub.txt' })],
    ['approve Bash: x', call('Agent', { prompt: 'x' })],
    ['approve plan', call('ExitPlanMode', { plan: 'plan' })],
    ['approve Plan: plan', call('ExitPlanMode', { plan: 'plan' })],
    ['answer: Which? (A · B)', call('AskUserQuestion', { questions: [{ question: 'Which?' }] })],
    ['approve Update: /w/a.txt', call('MultiEdit', { file_path: '/w/a.txt' })],
    ['approve Update: /w/a.ipynb', call('NotebookEdit', { notebook_path: '/w/a.ipynb' })],
    ['approve Web Search', call('WebSearch', { query: 'q' })],
    ['approve s - t (MCP)', call('mcp__s__t', { text: 'hi' })],
  ];
  for (const [needs, c] of others) assert.equal(hint.needsConfirms(needs, c, V), false, `${c.name}: ${needs}`);
});

test('control: labels are the CLI words; a mismatched label, a prefix, a case change and look-alike or hidden characters never match', () => {
  const read = call('Read', { file_path: '/etc/hostname' });
  assert.equal(hint.needsConfirms('approve Read: /etc/hostname', read, V), true);
  assert.equal(hint.needsConfirms('approve Write: /etc/hostname', read, V), false);
  assert.equal(hint.needsConfirms('approve Edit: /w/e.txt', call('Edit', { file_path: '/w/e.txt' }), V), false, 'the CLI says Update, never Edit');
  assert.equal(hint.needsConfirms('approve Update: /w/e.txt', call('Edit', { file_path: '/w/e.txt' }), V), false, 'F-8: Edit is not confirmable, its line names only the path');
  assert.equal(hint.needsConfirms('approve Fetch: https://example.com', call('WebFetch', { url: 'https://example.com' }), V), true);
  assert.equal(hint.needsConfirms('approve Fetch: https://example.com/a', call('WebFetch', { url: 'https://example.com' }), V), false, 'no prefix match');
  assert.equal(hint.needsConfirms('approve Read: /etc/hostnam', read, V), false);
  assert.equal(hint.needsConfirms('Approve Read: /etc/hostname', read, V), false);
  assert.equal(hint.needsConfirms('approve read: /etc/hostname', read, V), false);
  assert.equal(hint.needsConfirms('approve Read: /etc/hostname​', read, V), false, 'zero-width space');
  assert.equal(hint.needsConfirms('approve Read: /etc/host‮name', read, V), false, 'bidi override');
  assert.equal(hint.needsConfirms('approve Read: /etc/hоstname', read, V), false, 'Cyrillic o');
  assert.equal(hint.needsConfirms('approve Fetch: https://example.com', call('WebFetch', { url: 'https://exаmple.com' }), V), false, 'Cyrillic a in the host');
  assert.equal(hint.needsConfirms('approve Read: ', read, V), false);
  assert.equal(hint.needsConfirms('approve Read: /x', call('Read', {}), V), false, 'a call with no path is never confirmed');
  assert.equal(hint.needsConfirms(undefined, read, V), false);
});

test('control: the needs matcher stays linear for every label (5 MB hostile text)', () => {
  const start = process.hrtime.bigint();
  for (const label of ['Bash', 'Write', 'Update', 'Read', 'Fetch']) {
    for (const text of [`approve ${label}: ${'x'.repeat(5e6)}`, `approve ${label}: ${' '.repeat(5e6)}y`, `approve ${label}:${':'.repeat(5e6)}`]) {
      assert.equal(hint.needsConfirms(text, call('Read', { file_path: '/x' }), V), false);
    }
  }
  assert.ok(Number(process.hrtime.bigint() - start) / 1e6 < 4000);
});

test('control (F-3 as fixed): after a key the card is used for good; a second answer on the same card writes nothing', async () => {
  const input = { command: 'echo ok' };
  const { gateway, log } = setup({ records: [use('t1', 'Bash', input)], needs: 'approve Bash: echo ok' });
  const card = cardOf('t1', 'Bash', input);
  assert.equal((await gateway.answer(SID, card, { choice: 'once' })).status, 'unconfirmed');
  for (let i = 0; i < 3; i += 1) {
    const again = await gateway.answer(SID, card, { choice: 'once' });
    assert.deepEqual(again, { status: 'refused', reason: 'used' });
  }
  assert.equal(log.writes.length, 1);
});
