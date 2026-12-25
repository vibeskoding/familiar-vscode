'use strict';
// Live state of background work from the transcript's own records (TOL-L): the notification and launch readers, the index that re-sends
// the group of a task whose state changed, and the rows that take their state from the latest notification.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { notificationsOf, monitorExpiriesOf, launchOf, taskIdOf } = require('../../src/core/task-notes');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { Transcript } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const note = (id, status, usage = '') => `<task-notification>\n<task-id>${id}</task-id>\n<status>${status}</status>\n<summary>s</summary>\n${usage}</task-notification>`;

test('notificationsOf: id, status and the usage figures; a block without an id or a status, or never closed, is left out', () => {
  const text = JSON.stringify(`${note('a1', 'completed', '<usage>\ntotal_tokens: 74700\ntool_uses: 18\nduration_ms: 68000\n</usage>\n')}${note('b2', 'running')}`);
  assert.deepEqual(notificationsOf(text), [{ id: 'a1', status: 'completed', tokens: 74700, tools: 18, ms: 68000 }, { id: 'b2', status: 'running' }]);
  assert.deepEqual(notificationsOf('<task-notification><status>x</status></task-notification>'), []);
  assert.deepEqual(notificationsOf('<task-notification><task-id>c</task-id><status>done</status>'), []);
  assert.deepEqual(notificationsOf('plain text'), []);
});

const monitorNote = (id, event, extra = '') => `<task-notification>\n<task-id>${id}</task-id>\n${extra}<summary>Monitor event: "watch the build"</summary>\n<event>${event}</event>\n</task-notification>`;

test('monitorExpiriesOf: a Monitor expiry notice in every seen wording; no other event, a block with a status, several ids or no end', () => {
  const expired = [
    '[Monitor expired after 25m with 8 events delivered. Re-arm it if you still need the watch.]',
    '[Monitor expired after 15m with no events delivered. Re-arm it if you still need the watch — and widen the filter if silence was unexpected.]',
    '[Monitor expired after 1m 30s with 1 event delivered. Re-arm it if you still need the watch.]',
    '[Monitor expired after 45s with no events delivered. Re-arm it if you still need the watch.]',
  ];
  for (const event of expired) assert.deepEqual(monitorExpiriesOf(JSON.stringify(monitorNote('b1', event))), ['b1'], event);
  assert.deepEqual(monitorExpiriesOf(monitorNote('b1', expired[0]) + monitorNote('b2', 'ok build 3') + monitorNote('b3', expired[1])), ['b1', 'b3']);
  const no = [
    monitorNote('b1', 'ok build 3'),
    monitorNote('b1', '[exited with code 0]'),
    monitorNote('b1', `log: ${expired[0]}`),
    monitorNote('b1', `${expired[0]} and more`),
    monitorNote('b1', '[Monitor expired after soon with 8 events delivered.]'),
    monitorNote('b1', expired[0], '<status>running</status>\n'),
    monitorNote('b1', expired[0], '<task-id>b2</task-id>\n'),
    monitorNote('b1', expired[0]).replace('</task-notification>', ''),
    `<task-notification>\n<summary>Monitor event</summary>\n<event>${expired[0]}</event>\n</task-notification>`,
    expired[0],
  ];
  for (const text of no) assert.deepEqual(monitorExpiriesOf(text), [], text);
  assert.deepEqual(notificationsOf(monitorNote('b1', expired[0])), [], 'an expiry notice is no notification with a status');
});

test('launchOf and taskIdOf: a background command, an async agent, and a result that is neither', () => {
  assert.equal(launchOf('{"toolUseResult":{"backgroundTaskId":"bx_1"}}'), 'bx_1');
  assert.equal(launchOf('{"toolUseResult":{"isAsync":true,"agentId":"ag-2"}}'), 'ag-2');
  assert.equal(launchOf('{"toolUseResult":{"agentId":"ag-2"}}'), undefined, 'a finished synchronous agent also has an agentId');
  assert.equal(taskIdOf({ backgroundTaskId: 'bx_1' }), 'bx_1');
  assert.equal(taskIdOf({ isAsync: true, agentId: 'ag-2' }), 'ag-2');
  assert.equal(taskIdOf({ agentId: 'ag-2' }), undefined);
  assert.equal(taskIdOf({ backgroundTaskId: 'bad id' }), undefined);
  assert.equal(taskIdOf(null), undefined);
});

/** A turn that starts a background command and an async agent, then a second turn that runs an ordinary command. */
function launches() {
  const t = new Transcript();
  t.user('start things');
  const c = t.tool('Bash', { command: 'sleep 60', run_in_background: true });
  t.result(c.id, 'started', { extra: { toolUseResult: { backgroundTaskId: 'b1' } } });
  const a = t.tool('Task', { subagent_type: 'Explore', description: 'scan the tree', run_in_background: true });
  t.result(a.id, 'launched', { extra: { toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'a1' } } });
  const s = t.tool('Task', { subagent_type: 'Plan', description: 'sync' });
  t.result(s.id, 'done', { extra: { toolUseResult: { agentId: 'a9', totalTokens: 1200, totalToolUseCount: 3, totalDurationMs: 4000 } } });
  t.text('launched');
  t.user('next');
  const r = t.tool('Read', { file_path: '/w/x.js' });
  t.result(r.id, 'x');
  return t;
}

async function open(t) {
  const file = path.join(tempDir('task-notes-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const session = new TranscriptSession({ file, cwd: '/w' });
  await session.refresh();
  return { session, file };
}

const groupRows = async (session, index) => (await session.window(index, index + 1)).items[0].rows;
const toolsEntry = (session) => session.index.entries.findIndex((e) => e.kind === 'tools');

test('a launched command and agent stay pending (running) with no notification; a synchronous agent is done with its own tally', async () => {
  const { session } = await open(launches());
  const rows = await groupRows(session, toolsEntry(session));
  assert.deepEqual(rows.map((r) => [r.kind, r.state, r.bg === true, r.task]), [['run', 'pending', true, 'b1'], ['agent', 'pending', true, 'a1'], ['agent', 'done', false, undefined]]);
  assert.equal(rows[0].lines, undefined, 'the launch message is not output: no line count');
  assert.deepEqual(rows[2].tally, { tokens: 1200, tools: 3, ms: 4000 });
});

test('notifications end the rows: completed done with the usage as the tally, failed failed, killed and stopped stopped, running stays pending', async () => {
  const cases = [['completed', 'done'], ['failed', 'failed'], ['killed', 'stopped'], ['stopped', 'stopped'], ['running', 'pending']];
  for (const [status, state] of cases) {
    const t = launches();
    t.user(note('b1', status));
    t.user(note('a1', status, '<usage>\ntotal_tokens: 74700\ntool_uses: 18\nduration_ms: 68000\n</usage>\n'));
    const { session } = await open(t);
    const rows = await groupRows(session, toolsEntry(session));
    assert.deepEqual([rows[0].state, rows[1].state], [state, state], status);
    if (status === 'completed') assert.deepEqual(rows[1].tally, { tokens: 74700, tools: 18, ms: 68000 });
  }
});

test('the latest notification of a task wins', async () => {
  const t = launches();
  t.user(note('b1', 'running'));
  t.user(note('b1', 'completed'));
  const { session } = await open(t);
  assert.equal((await groupRows(session, toolsEntry(session)))[0].state, 'done');
});

test('a notification that arrives after later turns re-sends the group that launched the task', async () => {
  const t = launches();
  const { session, file } = await open(t);
  const group = toolsEntry(session);
  t.user(note('a1', 'completed'));
  fs.writeFileSync(file, t.text_());
  const result = await session.refresh();
  assert.equal(result.changed, true);
  assert.equal(result.from, group, 'from the launching group, not only from the last turn');
  assert.equal((await groupRows(session, group))[1].state, 'done');
});

test('a rewrite of the file drops the tasks of the old one', async () => {
  const t = launches();
  t.user(note('b1', 'completed'));
  const { session, file } = await open(t);
  assert.equal(session.index.taskNotes.size, 1);
  const fresh = new Transcript({ start: Date.parse('2027-01-01T00:00:00Z') });
  fresh.user('a new session, longer than the old head so the file does not shrink '.repeat(40));
  fresh.text('ok');
  fs.writeFileSync(file, fresh.text_());
  const result = await session.refresh();
  assert.equal(result.reset, true);
  assert.deepEqual([session.index.taskNotes.size, session.index.taskLaunch.size], [0, 0]);
});

test('a notification for a task that was never launched here changes nothing in the list start', async () => {
  const t = launches();
  const { session, file } = await open(t);
  const before = session.size;
  t.user(note('zz', 'completed'));
  fs.writeFileSync(file, t.text_());
  const result = await session.refresh();
  assert.ok(result.from >= before - 2, `from ${result.from} stays in the newest turn`);
});

const longBlock = (id, status, report) => `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>toolu_${id}</tool-use-id>\n<output-file>/t/tasks/${id}.output</output-file>\n<status>${status}</status>\n<summary>done</summary>\n<result>${report}</result>\n<usage><subagent_tokens>900</subagent_tokens><tool_uses>4</tool_uses><duration_ms>7000</duration_ms></usage>\n</task-notification>`;

test('notificationsOf: a block is read to its closing tag whatever its length (a long report inside the block), figures from its end', () => {
  for (const size of [0, 3999, 4001, 6001, 250000]) {
    const got = notificationsOf(JSON.stringify(longBlock('a1', 'completed', 'r'.repeat(size))), { detail: true });
    assert.deepEqual(got.map((n) => [n.id, n.status, n.tokens, n.tools, n.ms, n.toolUseId]), [['a1', 'completed', 900, 4, 7000, 'toolu_a1']], `report of ${size} characters`);
  }
  assert.equal(notificationsOf(JSON.stringify(longBlock('a1', 'completed', '<status>failed</status><task-id>x</task-id>'.repeat(200)))).length, 1, 'tags inside the report are not read');
});

test('notificationsOf: a block that names several tasks gives each one a note; only a one-task block carries figures', () => {
  const text = JSON.stringify(`<task-notification>\n<task-id>a1</task-id>\n<task-id>b2</task-id>\n<task-id>c3</task-id>\n<status>failed</status>\n<summary>3 background agents didn't finish before the previous session ended</summary>\n</task-notification>`);
  assert.deepEqual(notificationsOf(text), [{ id: 'a1', status: 'failed' }, { id: 'b2', status: 'failed' }, { id: 'c3', status: 'failed' }]);
  assert.deepEqual(notificationsOf(text, { detail: true }).map((n) => n.summary.slice(0, 2)), ['3 ', '3 ', '3 ']);
});

test('notificationsOf: an unclosed block is left out, or read from its head when the caller reads lines that may be cut', () => {
  const cut = JSON.stringify(`<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<result>${'x'.repeat(5000)}`);
  assert.deepEqual(notificationsOf(cut), []);
  assert.deepEqual(notificationsOf(cut, { unclosed: true }), [{ id: 'a1', status: 'completed' }]);
});

test('notificationsOf: 3,000 notes with 7,000-character reports parse in one linear pass, well under a second', () => {
  const text = JSON.stringify(Array.from({ length: 3000 }, (_, i) => longBlock(`t${i}`, i % 2 ? 'failed' : 'completed', 'y'.repeat(7000))).join('\n'));
  const t0 = Date.now();
  const got = notificationsOf(text);
  const ms = Date.now() - t0;
  assert.equal(got.length, 3000);
  assert.equal(got[2999].id, 't2999');
  assert.ok(ms < 1000, `parsing took ${ms} ms`);
});
