'use strict';
// Pending background work of a session, read from synthetic transcripts (the record shapes are the ones Claude Code writes; no real content is used).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const tasks = require('../../src/core/tasks');
const sources = require('../../src/core/sources');
const h = require('./helpers');

test.after(h.cleanup);

const SID = '0b3f1c52-8d4e-4a67-9c21-5e7a1d9f3b48';
const FOUR_MIB = 4 * 1024 * 1024;

const shellLaunch = (id) => ({
  type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'running' }] },
  toolUseResult: { stdout: '', stderr: '', interrupted: false, isImage: false, noOutputExpected: false, backgroundTaskId: id },
});
const agentLaunch = (id) => ({
  type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_2', content: 'launched' }] },
  toolUseResult: { isAsync: true, status: 'async_launched', agentId: id, description: 'review', prompt: 'p', outputFile: '/x', canReadOutputFile: true, canContinueAgent: true },
});
const notificationText = (id, status = 'completed') => `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>toolu_9</tool-use-id>\n<output-file>/x/${id}.output</output-file>\n<status>${status}</status>\n<summary>done</summary>\n</task-notification>`;
const delivered = (id, status) => ({ type: 'user', origin: { kind: 'task-notification' }, message: { role: 'user', content: notificationText(id, status) } });
const queued = (id, status) => ({ type: 'queue-operation', operation: 'enqueue', content: notificationText(id, status) });
const attached = (id, status) => ({ type: 'attachment', attachment: { type: 'queued_command', prompt: notificationText(id, status) } });
const chat = (text) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });

/** A transcript file under .cache with `lines`; returns its path. */
function transcript(lines, name = `${SID}.jsonl`) {
  const file = path.join(h.tempDir('test-tasks-'), name);
  h.writeJsonl(file, lines);
  return file;
}

/** The `fs` stand-in that records every read, for checking that only the tail is read. */
function recordingFs() {
  const reads = [];
  const api = {
    promises: {
      open: async (file, flags) => {
        const fh = await fs.promises.open(file, flags);
        return { stat: () => fh.stat(), close: () => fh.close(), read: async (buf, off, len, pos) => { reads.push([pos, len]); return fh.read(buf, off, len, pos); } };
      },
    },
  };
  return { api, reads };
}

test('no background work: a plain conversation and a launch that finished both give 0', async () => {
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('hello'), chat('hi')])), 0);
  assert.equal(await tasks.pendingBackgroundWork(transcript([shellLaunch('bq7x3k9ab'), delivered('bq7x3k9ab', 'completed')])), 0);
});

test('some pending: shell commands and async agents without a finish count, finished ones do not', async () => {
  const file = transcript([
    h.user('go'), shellLaunch('bq7x3k9ab'), agentLaunch('a12272ef196a4910e'), agentLaunch('a99999999aaaaaaaa'), chat('working'),
    delivered('a12272ef196a4910e', 'completed'),
  ]);
  assert.equal(await tasks.pendingBackgroundWork(file), 2);
});

test('all finished whatever the status, and the same notification in several record kinds counts once', async () => {
  const file = transcript([
    shellLaunch('b1'), agentLaunch('a2'), agentLaunch('a3'), agentLaunch('a4'),
    queued('b1', 'completed'), attached('b1', 'completed'), delivered('b1', 'completed'),
    delivered('a2', 'failed'), queued('a3', 'killed'), attached('a4', 'stopped'),
  ]);
  assert.equal(await tasks.pendingBackgroundWork(file), 0);
});

test('a notification with a non-terminal status does not finish the task', async () => {
  const file = transcript([agentLaunch('a1'), delivered('a1', 'running'), agentLaunch('a2'), delivered('a2', 'in_progress')]);
  assert.equal(await tasks.pendingBackgroundWork(file), 2);
});

test('a notification for another id, or a launch that is not async, is not counted', async () => {
  const sync = { type: 'user', message: { role: 'user', content: 'x' }, toolUseResult: { isAsync: false, agentId: 'a5' } };
  const plain = { type: 'user', message: { role: 'user', content: 'x' }, toolUseResult: { stdout: 'ok', stderr: '' } };
  const bad = { type: 'user', message: { role: 'user', content: 'x' }, toolUseResult: { backgroundTaskId: 'has space/..' } };
  const file = transcript([sync, plain, bad, agentLaunch('a1'), delivered('zzz', 'completed')]);
  assert.equal(await tasks.pendingBackgroundWork(file), 1);
});

test('unknown is undefined, never 0: missing file, folder, empty file, text that is not a transcript, JSON without a record type', async () => {
  const dir = h.tempDir('test-tasks-');
  assert.equal(await tasks.pendingBackgroundWork(path.join(dir, 'missing.jsonl')), undefined);
  assert.equal(await tasks.pendingBackgroundWork(dir), undefined);
  const empty = path.join(dir, 'empty.jsonl');
  fs.writeFileSync(empty, '');
  assert.equal(await tasks.pendingBackgroundWork(empty), undefined);
  assert.equal(await tasks.pendingBackgroundWork(transcript(['this is not a transcript', 'neither is this'], 'text.jsonl')), undefined);
  assert.equal(await tasks.pendingBackgroundWork(transcript([{ hello: 'world' }, [1, 2, 3]], 'other.jsonl')), undefined);
  const denied = { promises: { open: async () => { throw Object.assign(new Error('no'), { code: 'EACCES' }); } } };
  assert.equal(await tasks.pendingBackgroundWork(path.join(dir, 'x.jsonl'), denied), undefined);
});

test('a half-written last line and a missing final newline do not change the count', async () => {
  const file = transcript([agentLaunch('a1'), agentLaunch('a2'), delivered('a2', 'completed')]);
  fs.appendFileSync(file, '{"type":"assistant","message":{"ro');
  assert.equal(await tasks.pendingBackgroundWork(file), 1);
  const noNewline = path.join(h.tempDir('test-tasks-'), 'n.jsonl');
  fs.writeFileSync(noNewline, [agentLaunch('a1'), delivered('a2', 'completed')].map((l) => JSON.stringify(l)).join('\n'));
  assert.equal(await tasks.pendingBackgroundWork(noNewline), 1);
});

test('CRLF line endings and multi-byte text across read boundaries are handled', async () => {
  const filler = chat('€'.repeat(30000));
  const lines = [agentLaunch('a1'), filler, shellLaunch('b2'), filler, delivered('b2', 'completed'), filler, agentLaunch('a3')];
  const file = path.join(h.tempDir('test-tasks-'), 'crlf.jsonl');
  fs.writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join('\r\n')}\r\n`);
  assert.equal(await tasks.pendingBackgroundWork(file), 2);
});

test('only the tail is read: a launch before it is not seen, one inside it is, and no byte before the tail is read', async () => {
  const filler = chat('x'.repeat(20000));
  const early = [agentLaunch('early-unfinished')];
  const fill = Array.from({ length: Math.ceil((FOUR_MIB + 300000) / 20100) }, () => filler);
  const file = transcript([...early, ...fill, agentLaunch('late-unfinished'), shellLaunch('late-done'), delivered('late-done', 'completed')]);
  const size = fs.statSync(file).size;
  assert.ok(size > FOUR_MIB + 300000, `the file is ${size} bytes`);
  const rec = recordingFs();
  assert.equal(await tasks.pendingBackgroundWork(file, rec.api), 1);
  const start = size - FOUR_MIB;
  assert.ok(rec.reads.length > 0);
  assert.ok(rec.reads.every(([pos]) => pos >= start), 'every read starts inside the tail');
  assert.equal(rec.reads.reduce((n, [, len]) => n + len, 0) <= FOUR_MIB, true);
  assert.ok(rec.reads.every(([, len]) => len <= 64 * 1024), 'reads are chunked, never the whole tail at once');
});

test('a launch line cut by the start of the tail is dropped, one line later counts', async () => {
  const file = transcript([agentLaunch('a-cut'), agentLaunch('a-whole')]);
  const lineLength = JSON.stringify(agentLaunch('a-cut')).length + 1;
  assert.equal(await tasks.pendingBackgroundWork(file, fs, { tailBytes: lineLength + 10 }), 1);
  assert.equal(await tasks.pendingBackgroundWork(file, fs, { tailBytes: 10 }), undefined, 'a tail without a whole record is unknown');
});

test('an over-long line keeps its first 256 KiB: a notification inside is still found, a launch is not', async () => {
  const big = { type: 'user', origin: { kind: 'task-notification' }, message: { role: 'user', content: `${notificationText('a1', 'completed')}\n${'y'.repeat(tasks.MAX_LINE_BYTES + 1000)}` } };
  assert.equal(await tasks.pendingBackgroundWork(transcript([agentLaunch('a1'), big])), 0);
  const bigLaunch = { ...agentLaunch('a2'), toolUseResult: { ...agentLaunch('a2').toolUseResult, prompt: 'z'.repeat(tasks.MAX_LINE_BYTES + 1000) } };
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('hi'), bigLaunch, agentLaunch('a3')])), 1);
});

test('the transcript location follows the project folder encoding, for POSIX and Windows paths', () => {
  assert.equal(sources.transcriptOf(SID, '/home/me/my proj', '/home/me/.claude', path.posix), `/home/me/.claude/projects/-home-me-my-proj/${SID}.jsonl`);
  assert.equal(sources.transcriptOf(SID, 'C:\\Users\\me\\My Project', 'C:\\Users\\me\\.claude', path.win32), `C:\\Users\\me\\.claude\\projects\\C--Users-me-My-Project\\${SID}.jsonl`);
  assert.equal(sources.transcriptOf(SID, '\\\\server\\share\\app', 'C:\\Users\\me\\.claude', path.win32), `C:\\Users\\me\\.claude\\projects\\--server-share-app\\${SID}.jsonl`);
  assert.equal(sources.transcriptOf(SID, 'relative\\dir', 'C:\\Users\\me\\.claude', path.win32), undefined);
  assert.equal(sources.transcriptOf('not-an-id', 'C:\\x\\y', 'C:\\c', path.win32), undefined);
});

test('pendingFor finds the transcript of a session in a config folder, and gives undefined for a session it cannot place', async () => {
  const configDir = h.tempDir('test-tasks-');
  const cwd = path.join(configDir, 'work', 'proj');
  const file = sources.transcriptOf(SID, cwd, configDir);
  h.writeJsonl(file, [agentLaunch('a1'), agentLaunch('a2'), delivered('a1', 'completed')]);
  assert.equal(await tasks.pendingFor({ sessionId: SID, cwd }, { configDir }), 1);
  assert.equal(await tasks.pendingFor({ sessionId: SID, cwd: path.join(configDir, 'other') }, { configDir }), undefined, 'no transcript there');
  assert.equal(await tasks.pendingFor({ sessionId: 'bad', cwd }, { configDir }), undefined);
  assert.equal(await tasks.pendingFor(undefined, { configDir }), undefined);
});

test('canStopSafely decision table: working or pending work is not safe, unknown or none on an idle session is', () => {
  const row = (state, extra = {}) => ({ kind: 'background', pid: 1, state, ...extra });
  const cases = [
    [row('working'), undefined, false, 'it is working right now', undefined],
    [row('working'), 0, false, 'it is working right now', 0],
    [row('working'), 3, false, '3 background tasks still running', 3],
    [row('blocked'), 2, false, '2 background tasks still running', 2],
    [row('blocked', { status: 'waiting' }), 1, false, '1 background task still running', 1],
    [row('failed'), 1, false, '1 background task still running', 1],
    [row('done'), 1, false, '1 background task still running', 1],
    [row('blocked'), 0, true, '', 0],
    [row('blocked'), undefined, true, '', undefined],
    [row('failed'), undefined, true, '', undefined],
    [{ kind: 'background', pid: 1, status: 'busy' }, undefined, false, 'it is working right now', undefined],
    [{ kind: 'interactive', inPanel: true }, 0, true, '', 0],
    [row('blocked'), -1, true, '', undefined],
    [row('blocked'), NaN, true, '', undefined],
    [row('blocked'), 1.5, true, '', undefined],
    [row('blocked'), '2', true, '', undefined],
    [undefined, 2, false, '2 background tasks still running', 2],
  ];
  for (const [session, pending, ok, reason, pendingCount] of cases) {
    assert.deepEqual(tasks.canStopSafely(session, pending), { ok, reason, pendingCount }, `${JSON.stringify(session)} / ${pending}`);
  }
});

test('the texts: kept notice, reason and the stopped suffix of the move notice', () => {
  assert.equal(tasks.keptNotice('Chat', 3), '"Chat" kept running in Background: 3 background tasks still running; open it in the chat panel after they finish');
  assert.equal(tasks.keptNotice('Chat', 1), '"Chat" kept running in Background: 1 background task still running; open it in the chat panel after they finish');
  assert.equal(tasks.keptNotice('Chat', 0), '"Chat" kept running in Background: it is working right now; open it in the chat panel when it is idle');
  assert.equal(tasks.keptNotice('Chat', undefined), '"Chat" kept running in Background: it is working right now; open it in the chat panel when it is idle');
  assert.equal(tasks.stoppedSuffix(2), '; 2 background tasks it was running were stopped');
  assert.equal(tasks.stoppedSuffix(1), '; 1 background task it was running was stopped');
  assert.equal(tasks.stoppedSuffix(0), '');
  assert.equal(tasks.stoppedSuffix(undefined), '');
});

test('PendingTracker rereads only a changed transcript after the minimum interval, keeps unknowns unknown, and retains running sessions only', async () => {
  let now = 1000000;
  const calls = [];
  const answers = new Map([['a', 2], ['b', undefined]]);
  const tracker = new tasks.PendingTracker({ clock: () => now, read: async (s) => { calls.push(s.sessionId); return answers.get(s.sessionId); } });
  const rows = [{ sessionId: 'a', lastActivity: 1 }, { sessionId: 'b', lastActivity: 1 }];
  await tracker.observe(rows);
  assert.deepEqual(calls, ['a', 'b']);
  assert.equal(tracker.count('a'), 2);
  assert.equal(tracker.count('b'), undefined);
  assert.equal(tracker.count('c'), undefined);
  await tracker.observe(rows);
  assert.equal(calls.length, 2, 'unchanged transcript: no reread');
  answers.set('a', 0);
  rows[0].lastActivity = 2;
  now += 5000;
  await tracker.observe(rows);
  assert.equal(calls.length, 2, 'changed, but read less than 15 s ago');
  assert.equal(tracker.count('a'), 2);
  now += 10000;
  await tracker.observe(rows);
  assert.equal(calls.length, 3);
  assert.equal(tracker.count('a'), 0);
  tracker.retain(new Set(['b']));
  assert.equal(tracker.count('a'), undefined);
  const failing = new tasks.PendingTracker({ read: async () => { throw new Error('boom'); } });
  await failing.observe([{ sessionId: 'x', lastActivity: 1 }]);
  assert.equal(failing.count('x'), undefined, 'a failing read is unknown, not an error');
});

test('canStopSafely: only the job a /cd just created, working but idle, is stoppable; every other case keeps the guard', () => {
  const job = (over) => ({ kind: 'background', id: 'ee000001', state: 'working', status: 'idle', pid: 5, ...over });
  const own = { ownCdJob: 'ee000001' };
  assert.equal(tasks.canStopSafely(job(), 0, own).ok, true, 'the /cd job, idle');
  assert.equal(tasks.canStopSafely(job(), undefined, own).ok, true, 'unknown pending count');
  assert.equal(tasks.canStopSafely(job({ status: undefined }), 0, own).ok, true, 'no status');
  assert.equal(tasks.canStopSafely(job(), 0).ok, false, 'a working and idle job without the option (a session that re-prompts itself)');
  assert.equal(tasks.canStopSafely(job({ id: 'ab12cd34' }), 0, own).ok, false, 'a different job');
  assert.equal(tasks.canStopSafely(job({ status: 'busy' }), 0, own).ok, false, 'not idle');
  assert.equal(tasks.canStopSafely(job(), 2, own).ok, false, 'pending background tasks');
  assert.equal(tasks.canStopSafely(job(), 2, own).pendingCount, 2);
  assert.equal(tasks.canStopSafely(job(), 0, { ownCdJob: undefined }).ok, false);
});

const START = Date.UTC(2026, 11, 19, 12, 5, 46, 476);
const stamped = (record, ms) => ({ ...record, timestamp: new Date(ms).toISOString() });
const since = (file, startedAt) => tasks.pendingBackgroundWork(file, fs, { since: startedAt });

test('B1: only launches of the current process count; before, at and after the start, with the 2 s tolerance', async () => {
  const at = (offset, id) => stamped(agentLaunch(id), START + offset);
  const count = (...offsets) => since(transcript(offsets.map((o, i) => at(o, `a${i}`))), START);
  assert.equal(await count(-3 * 3600000), 0, 'launched hours before the process started: it died with the old process');
  assert.equal(await count(-2001), 0, 'just outside the tolerance');
  assert.equal(await count(-2000), 1, 'exactly at the tolerance edge');
  assert.equal(await count(-1), 1, 'a moment before the start: clock skew');
  assert.equal(await count(0), 1, 'at the start');
  assert.equal(await count(1), 1, 'just after');
  assert.equal(await count(3600000), 1, 'long after');
  assert.equal(await count(-3 * 3600000, -2001, -1, 0, 5000), 3, 'mixed: the real case, three old tasks then new ones');
});

test('B1: the real case: three launches of a chat-panel process, then a new job; the count is 0 for the new process and 3 for the old', async () => {
  const lines = [
    stamped(agentLaunch('a1'), Date.UTC(2026, 11, 19, 10, 32)), stamped(shellLaunch('b2'), Date.UTC(2026, 11, 19, 11, 9)), stamped(agentLaunch('a3'), Date.UTC(2026, 11, 19, 11, 19)),
    stamped(chat('after the move'), START),
  ];
  const file = transcript(lines);
  assert.equal(await since(file, START), 0);
  assert.equal(await since(file, Date.UTC(2026, 11, 19, 9, 0)), 3, 'the process that launched them');
});

test('B1: unknown start or unreadable timestamp keeps the old, conservative count', async () => {
  const file = transcript([stamped(agentLaunch('a1'), START - 3600000), agentLaunch('a2'), { ...agentLaunch('a3'), timestamp: 'not a date' }, { ...agentLaunch('a4'), timestamp: 12345 }]);
  assert.equal(await tasks.pendingBackgroundWork(file), 4, 'no since');
  assert.equal(await since(file, undefined), 4);
  assert.equal(await since(file, NaN), 4);
  assert.equal(await since(file, null), 4);
  assert.equal(await since(file, START), 3, 'only the launch with a good old timestamp drops; missing, invalid and non-string stay counted');
});

test('B1: a finished task is not counted whatever its time; a notification never revives an old launch', async () => {
  const file = transcript([
    stamped(agentLaunch('a1'), START + 1000), stamped(delivered('a1', 'completed'), START + 2000), stamped(agentLaunch('a2'), START + 3000),
    stamped(agentLaunch('old'), START - 3600000), stamped(delivered('old', 'killed'), START - 3000000),
  ]);
  assert.equal(await since(file, START), 1);
});

test('B1: pendingFor and PendingTracker pass the row startedAt on, and a changed startedAt forces a reread', async () => {
  const configDir = h.tempDir('test-tasks-');
  const cwd = path.join(configDir, 'work', 'proj');
  h.writeJsonl(sources.transcriptOf(SID, cwd, configDir), [stamped(agentLaunch('a1'), START - 3600000), stamped(agentLaunch('a2'), START + 5000)]);
  assert.equal(await tasks.pendingFor({ sessionId: SID, cwd, startedAt: START }, { configDir }), 1);
  assert.equal(await tasks.pendingFor({ sessionId: SID, cwd, startedAt: START - 7200000 }, { configDir }), 2);
  assert.equal(await tasks.pendingFor({ sessionId: SID, cwd }, { configDir }), 2, 'no startedAt on the row');
  let now = 1000000;
  const calls = [];
  const tracker = new tasks.PendingTracker({ clock: () => now, read: async (s) => { calls.push(s.startedAt); return calls.length; } });
  const row = { sessionId: 'a', lastActivity: 1, startedAt: 10 };
  await tracker.observe([row]);
  await tracker.observe([{ ...row }]);
  assert.deepEqual(calls, [10], 'same process, same transcript: no reread');
  await tracker.observe([{ ...row, startedAt: 20 }]);
  assert.deepEqual(calls, [10, 20], 'a new process rereads at once, without the 15 s wait');
  assert.equal(tracker.count('a'), 2);
});
