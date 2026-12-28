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
const MIB = 1024 * 1024;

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
  assert.equal(await tasks.pendingBackgroundWork(transcript([sync, plain, agentLaunch('a1'), delivered('zzz', 'completed')])), 1);
  assert.equal(await tasks.pendingBackgroundWork(transcript([sync, plain, bad, agentLaunch('a1')])), undefined, 'a launch whose id cannot be read is unknown, not skipped');
});

test('unknown is undefined, never 0: missing file, folder, empty file, text that is not a transcript, JSON without a record type', async (t) => {
  const dir = h.tempDir('test-tasks-');
  assert.equal(await tasks.pendingBackgroundWork(path.join(dir, 'missing.jsonl')), undefined);
  assert.equal(await tasks.pendingBackgroundWork(dir), undefined);
  const empty = path.join(dir, 'empty.jsonl');
  fs.writeFileSync(empty, '');
  assert.equal(await tasks.pendingBackgroundWork(empty), undefined);
  assert.equal(await tasks.pendingBackgroundWork(transcript(['this is not a transcript', 'neither is this'], 'text.jsonl')), undefined);
  assert.equal(await tasks.pendingBackgroundWork(transcript([{ hello: 'world' }, [1, 2, 3]], 'other.jsonl')), undefined);
  const readable = transcript([agentLaunch('a1')]);
  t.mock.method(fs.promises, 'open', async () => { throw Object.assign(new Error('no'), { code: 'EACCES' }); });
  assert.equal(await tasks.pendingBackgroundWork(readable), undefined, 'a file that may not be opened');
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

// ---------------------------------------------------------------------------------------------------------------------
// A launch record whose id cannot be read: the count is unknown, never a number that is too low (F2, WP10)

const backgroundUse = (toolUseId, name = 'Bash') => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: toolUseId, name, input: { command: 'sleep 60', run_in_background: true } }] } });
const foregroundUse = (toolUseId) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: toolUseId, name: 'Bash', input: { command: 'ls', run_in_background: false } }] } });
const result = (toolUseId, toolUseResult, item = {}) => ({
  type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'ok', ...item }] }, ...(toolUseResult === undefined ? {} : { toolUseResult }),
});

test('a launch-like record whose id cannot be read makes the count unknown, with or without readable launches beside it', async () => {
  const unreadable = {
    'a number as shell id': { stdout: '', backgroundTaskId: 42 },
    'an empty shell id': { stdout: '', backgroundTaskId: '' },
    'a shell id with a space': { stdout: '', backgroundTaskId: 'a b' },
    'a shell id over 128 characters': { stdout: '', backgroundTaskId: 'x'.repeat(129) },
    'a null shell id': { stdout: '', backgroundTaskId: null },
    'an async agent without agentId': { isAsync: true, status: 'async_launched' },
    'an async agent with a number as id': { isAsync: true, status: 'async_launched', agentId: 7 },
    'an async agent with an invalid id': { isAsync: true, status: 'async_launched', agentId: 'a b' },
    'async_launched without isAsync': { status: 'async_launched', agentId: 'a1' },
    'isAsync without status and agentId': { isAsync: true },
  };
  for (const [label, toolUseResult] of Object.entries(unreadable)) {
    assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('go'), result('toolu_x', toolUseResult), chat('idle')])), undefined, label);
    assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('go'), shellLaunch('bq7x3k9ab'), result('toolu_x', toolUseResult), chat('idle')])), undefined, `${label}, next to a readable launch`);
  }
});

test('a record that only looks near a launch is not one: finished work, a synchronous agent and plain tool results keep their count', async () => {
  const sync = { isAsync: false, status: 'completed', agentId: 'a1b2c3', content: [] };
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('go'), result('toolu_x', sync), result('toolu_y', { stdout: 'x', stderr: '' }), result('toolu_z'), chat('idle')])), 0);
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('go'), shellLaunch('bq7x3k9ab'), result('toolu_x', sync), chat('idle')])), 1);
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('go'), result('toolu_x', { stdout: 'backgroundTaskId is a word here' }), chat('idle')])), 0, 'the word in an output is not a field');
});

test('a tool call that asked for the background whose result carries no readable launch makes the count unknown', async () => {
  const bg = backgroundUse('toolu_bg');
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('go'), bg, result('toolu_bg', { stdout: '', stderr: '' }), chat('idle')])), undefined, 'the launch fields are gone');
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('go'), bg, result('toolu_bg'), chat('idle')])), undefined, 'the whole toolUseResult is gone');
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('go'), backgroundUse('toolu_ag', 'Task'), result('toolu_ag', { status: 'completed' }), chat('idle')])), undefined, 'an agent asked for the background');
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('go'), bg, result('toolu_bg', { stdout: '', backgroundTaskId: 'bq7x3k9ab' }), chat('idle')])), 1, 'a readable launch: counted');
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('go'), bg, result('toolu_bg', { stdout: '', backgroundTaskId: 'bq7x3k9ab' }), delivered('bq7x3k9ab', 'completed')])), 0, 'and finished');
});

test('a background call whose result is an error, still missing, or another call\'s does not make the count unknown', async () => {
  const bg = backgroundUse('toolu_bg');
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('go'), bg, result('toolu_bg', undefined, { is_error: true }), chat('idle')])), 0, 'the launch failed');
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('go'), bg])), 0, 'the result is not written yet');
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('go'), bg, result('toolu_other'), chat('idle')])), 0, 'another call\'s result');
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('go'), foregroundUse('toolu_fg'), result('toolu_fg', { stdout: 'x' }), chat('idle')])), 0, 'a foreground call');
  const blob = { type: 'api-request-blob', hash: 'h1', sessionId: SID, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_b', name: 'Bash', input: { command: 'x', run_in_background: true } }, { type: 'tool_result', tool_use_id: 'toolu_b', content: 'ok' }] } };
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('go'), blob, chat('idle')])), 0, 'a copy of an API request (real transcripts hold them) is not a conversation record');
});

test('a launch far back in a long transcript is still counted, and a later read takes only what was added', async () => {
  const filler = chat('x'.repeat(20000));
  const fill = Array.from({ length: Math.ceil((FOUR_MIB + 300000) / 20100) }, () => filler);
  const file = transcript([shellLaunch('early-long-running'), ...fill, agentLaunch('late-unfinished'), shellLaunch('late-done'), delivered('late-done', 'completed')]);
  assert.ok(fs.statSync(file).size > FOUR_MIB + 300000);
  assert.equal(await tasks.pendingBackgroundWork(file), 2);
  fs.appendFileSync(file, `${JSON.stringify(queued('early-long-running', 'completed'))}\n`);
  assert.equal(await tasks.pendingBackgroundWork(file), 1);
});

test('a rewritten or shrunk transcript is read again from the start', async () => {
  const file = transcript([agentLaunch('a1'), agentLaunch('a2')]);
  assert.equal(await tasks.pendingBackgroundWork(file), 2);
  h.writeJsonl(file, [agentLaunch('b1')]);
  assert.equal(await tasks.pendingBackgroundWork(file), 1, 'shorter');
  h.writeJsonl(file, [chat('a different start'), chat('y'.repeat(2000))]);
  assert.equal(await tasks.pendingBackgroundWork(file), 0, 'longer, with another start');
});

test('a long line is read whole: a launch and a notification of several MiB are both seen', async () => {
  const bigLaunch = { ...agentLaunch('a2'), toolUseResult: { ...agentLaunch('a2').toolUseResult, prompt: 'z'.repeat(2 * MIB) } };
  assert.equal(await tasks.pendingBackgroundWork(transcript([h.user('hi'), bigLaunch, agentLaunch('a3')])), 2);
  const big = { type: 'user', origin: { kind: 'task-notification' }, message: { role: 'user', content: `${notificationText('a1', 'completed')}\n${'y'.repeat(2 * MIB)}` } };
  assert.equal(await tasks.pendingBackgroundWork(transcript([agentLaunch('a1'), big])), 0);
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
  assert.equal(await tasks.pendingFor({ sessionId: SID, cwd: path.join(configDir, 'other') }, { configDir }), 1, 'found by its id in another folder');
  assert.equal(await tasks.pendingFor({ sessionId: SID.replace(/.$/, '0'), cwd }, { configDir }), undefined, 'no transcript');
  assert.equal(await tasks.pendingFor({ sessionId: 'bad', cwd }, { configDir }), undefined);
  assert.equal(await tasks.pendingFor(undefined, { configDir }), undefined);
});

test('canStopSafely decision table: working, pending or unknown work is not safe; none on an idle session is', () => {
  const row = (state, extra = {}) => ({ kind: 'background', pid: 1, state, ...extra });
  const UNKNOWN = 'Familiar cannot read its background tasks';
  const cases = [
    [row('working'), undefined, false, 'it is working right now', undefined],
    [row('working'), 0, false, 'it is working right now', 0],
    [row('working'), 3, false, '3 background tasks still running', 3],
    [row('blocked'), 2, false, '2 background tasks still running', 2],
    [row('blocked', { status: 'waiting' }), 1, false, '1 background task still running', 1],
    [row('failed'), 1, false, '1 background task still running', 1],
    [row('done'), 1, false, '1 background task still running', 1],
    [row('blocked'), 0, true, '', 0],
    [row('blocked'), undefined, false, UNKNOWN, undefined, true],
    [row('failed'), undefined, false, UNKNOWN, undefined, true],
    [{ kind: 'background', pid: 1, status: 'busy' }, undefined, false, 'it is working right now', undefined],
    [{ kind: 'interactive', inPanel: true }, 0, true, '', 0],
    [row('blocked'), -1, false, UNKNOWN, undefined, true],
    [row('blocked'), NaN, false, UNKNOWN, undefined, true],
    [row('blocked'), 1.5, false, UNKNOWN, undefined, true],
    [row('blocked'), '2', false, UNKNOWN, undefined, true],
    [row('blocked'), null, false, UNKNOWN, undefined, true],
    [undefined, 2, false, '2 background tasks still running', 2],
  ];
  for (const [session, pending, ok, reason, pendingCount, unknown] of cases) {
    assert.deepEqual(tasks.canStopSafely(session, pending), { ok, reason, pendingCount, ...(unknown ? { unknown } : {}) }, `${JSON.stringify(session)} / ${pending}`);
  }
});

test('canStopSafely: the own /cd job is exempt from its idle "working" status only, never from an unknown or positive count', () => {
  const own = { kind: 'background', pid: 1, id: 'ee000001', state: 'working', status: 'idle' };
  assert.deepEqual(tasks.canStopSafely(own, 0, { ownCdJob: 'ee000001' }), { ok: true, reason: '', pendingCount: 0 });
  assert.equal(tasks.canStopSafely(own, undefined, { ownCdJob: 'ee000001' }).ok, false, 'unknown');
  assert.equal(tasks.canStopSafely(own, 1, { ownCdJob: 'ee000001' }).ok, false, 'pending');
  assert.equal(tasks.canStopSafely(own, 0, { ownCdJob: 'ee000002' }).ok, false, 'another job');
});

test('checkStop: a transcript that cannot be read (missing, empty, unrecognised) is unknown, so an idle session is not stopped without asking', async () => {
  const configDir = h.tempDir('test-tasks-');
  const cwd = path.join(configDir, 'work', 'proj');
  const idle = { kind: 'background', pid: 1, state: 'blocked', sessionId: SID, cwd };
  const missing = await tasks.checkStop(idle, { configDir });
  assert.deepEqual([missing.ok, missing.pendingCount, missing.unknown], [false, undefined, true], 'no transcript');
  const file = sources.transcriptOf(SID, cwd, configDir);
  h.writeJsonl(file, ['not a transcript']);
  assert.equal((await tasks.checkStop(idle, { configDir })).ok, false, 'unrecognised');
  h.writeJsonl(file, [h.user('hi'), chat('hello')]);
  assert.deepEqual(await tasks.checkStop(idle, { configDir }), { ok: true, reason: '', pendingCount: 0 }, 'readable, nothing running');
  const noId = { kind: 'background', pid: 1, state: 'blocked', sessionId: 'bad', cwd };
  assert.equal((await tasks.checkStop(noId, { configDir })).ok, false, 'a session whose transcript cannot even be placed');
});

test('checkStopAll: every row counts, in any order; known work is named before an unreadable count; none or all ok gives undefined', async () => {
  const configDir = h.tempDir('test-tasks-');
  const cwd = path.join(configDir, 'work', 'proj');
  const file = sources.transcriptOf(SID, cwd, configDir);
  h.writeJsonl(file, [h.user('hi'), chat('hello')]);
  const idle = { kind: 'background', id: 'aa000001', pid: 1, state: 'blocked', sessionId: SID, cwd };
  const working = { kind: 'background', id: 'aa000002', pid: 2, state: 'working', sessionId: SID, cwd };
  assert.equal(await tasks.checkStopAll([], { configDir }), undefined, 'no row');
  assert.equal(await tasks.checkStopAll([idle, { ...idle, id: 'aa000003' }], { configDir }), undefined, 'every row ok');
  for (const rows of [[idle, working], [working, idle]]) {
    const guard = await tasks.checkStopAll(rows, { configDir });
    assert.deepEqual([guard.ok, guard.reason], [false, 'it is working right now']);
  }
  fs.appendFileSync(file, `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'x' }, toolUseResult: { stdout: '', backgroundTaskId: 42 } })}\n`);
  for (const rows of [[idle, working], [working, idle]]) assert.equal((await tasks.checkStopAll(rows, { configDir })).unknown, undefined, 'a working row is named, not the unreadable count');
  const unreadable = await tasks.checkStopAll([idle], { configDir });
  assert.deepEqual([unreadable.ok, unreadable.unknown], [false, true]);
});

test('isIdleStatus: idle or no status is idle; busy, waiting, an unknown word and null are busy', () => {
  assert.equal(tasks.isIdleStatus({}), true);
  assert.equal(tasks.isIdleStatus({ status: 'idle' }), true);
  for (const status of ['busy', 'waiting', 'thinking', '', null]) assert.equal(tasks.isIdleStatus({ status }), false, String(status));
});

test('refusalText: one sentence for every caller; unreadable work says Stop it first, busy work says once it is idle', () => {
  const busy = tasks.canStopSafely({ kind: 'background', pid: 1, state: 'working' }, 0);
  const counted = tasks.canStopSafely({ kind: 'background', pid: 1, state: 'blocked' }, 2);
  const unreadable = tasks.canStopSafely({ kind: 'background', pid: 1, state: 'blocked' }, undefined);
  assert.equal(tasks.refusalText(busy, 'Fix it', 'move'), '"Fix it" is still busy (it is working right now), so it was not moved. Move it once it is idle.');
  assert.equal(tasks.refusalText(counted, 'Fix it', 'rename'), '"Fix it" is still busy (2 background tasks still running), so it was not renamed. Rename it once it is idle.');
  assert.equal(tasks.refusalText(unreadable, 'Fix it', 'rename'), '"Fix it": Familiar cannot read its background tasks, so it was not renamed. Stop it first (Stop), then rename it.');
  assert.doesNotMatch(tasks.refusalText(unreadable, 'Fix it', 'move'), /idle|wait/);
});

test('the texts: kept notice, reason and the stopped suffix of the move notice', () => {
  assert.equal(tasks.keptNotice('Chat', 3), '"Chat" kept running in Background: 3 background tasks still running; open it in the chat panel after they finish');
  assert.equal(tasks.keptNotice('Chat', 1), '"Chat" kept running in Background: 1 background task still running; open it in the chat panel after they finish');
  assert.equal(tasks.keptNotice('Chat', 0), '"Chat" kept running in Background: it is working right now; open it in the chat panel when it is idle');
  assert.equal(tasks.keptNotice('Chat', undefined), '"Chat" kept running in Background: it is working right now; open it in the chat panel when it is idle');
  assert.equal(tasks.keptNotice('Chat', undefined, { unknown: true }), '"Chat" kept running in Background: Familiar cannot read its background tasks; open it in the chat panel once you have checked what it runs');
  assert.equal(tasks.keptReason(undefined, { unknown: true }), 'Familiar cannot read its background tasks');
  assert.equal(tasks.lossNote({ ok: true, reason: '', pendingCount: 0 }), '');
  assert.equal(tasks.lossNote(tasks.canStopSafely({ kind: 'background', state: 'working' }, 2)), 'Still busy: 2 background tasks still running. Stopping it ends that work and it is not restored.');
  assert.equal(tasks.lossNote(tasks.canStopSafely({ kind: 'background', state: 'blocked' }, undefined)), 'Familiar cannot read its background tasks. Stopping it may end work in flight and it is not restored.');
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
  assert.equal(tasks.canStopSafely(job(), undefined, own).ok, false, 'unknown pending count: the exception covers the idle status only');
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
const since = (file, startedAt) => tasks.pendingBackgroundWork(file, { since: startedAt });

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

const longDelivered = (id, status, report = 'r'.repeat(9000)) => ({ type: 'user', message: { role: 'user', content: `<task-notification>\n<task-id>${id}</task-id>\n<status>${status}</status>\n<summary>s</summary>\n<result>${report}</result>\n</task-notification>` } });
const batchDelivered = (ids, status) => ({ type: 'user', message: { role: 'user', content: `<task-notification>\n${ids.map((i) => `<task-id>${i}</task-id>\n`).join('')}<status>${status}</status>\n<summary>background agents didn't finish before the previous session ended</summary>\n</task-notification>` } });

test('the guard counts a task whose notification carries a long report as finished, and every task of a batch notification', async () => {
  const file = transcript([shellLaunch('b1'), agentLaunch('a2'), agentLaunch('a3'), agentLaunch('a4'), longDelivered('a2', 'completed'), batchDelivered(['a3', 'a4'], 'failed')]);
  assert.equal(await tasks.pendingBackgroundWork(file), 1, 'only the shell is still pending');
  assert.equal(await tasks.pendingBackgroundWork(transcript([agentLaunch('a1'), longDelivered('a1', 'running')])), 1, 'a non-terminal status still does not finish it');
});

// ---------- TaskStop, Monitor and the commands of sub-agents ----------

const use = (id, name, input = {}) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const reply = (id, toolUseResult, extra = {}) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'x', ...extra }] }, toolUseResult });
const stopOf = (taskId, extra) => [use(`toolu_stop_${taskId}`, 'TaskStop', { task_id: taskId }), reply(`toolu_stop_${taskId}`, { message: 'Successfully stopped task', task_id: taskId, task_type: 'local_bash', command: 'x' }, extra)];
const sideLaunch = (taskId, at) => [
  { ...use(`toolu_${taskId}`, 'Bash', { command: 'sleep 9', run_in_background: true }), isSidechain: true, ...(at ? { timestamp: at } : {}) },
  { ...reply(`toolu_${taskId}`, { backgroundTaskId: taskId }), isSidechain: true, ...(at ? { timestamp: at } : {}) },
];
const sideFile = (file, agentId) => path.join(path.dirname(file), SID, 'subagents', `agent-${agentId}.jsonl`);
function sideWrite(file, agentId, lines) {
  fs.mkdirSync(path.dirname(sideFile(file, agentId)), { recursive: true });
  h.writeJsonl(sideFile(file, agentId), lines);
}
const idleRow = { sessionId: SID, id: 'job1', status: 'idle', state: 'done', pid: 1 };

test('a shell only a sub-agent started keeps the session: stopping it would kill that shell, also when the agent has finished', async () => {
  const file = transcript([agentLaunch('agentDone'), delivered('agentDone', 'completed')]);
  assert.equal(await tasks.pendingBackgroundWork(file), 0, 'without sub-agent files nothing runs');
  sideWrite(file, 'agentDone', sideLaunch('bsub1'));
  const pending = await tasks.pendingBackgroundWork(file);
  assert.equal(pending, 1);
  assert.deepEqual(tasks.canStopSafely(idleRow, pending), { ok: false, reason: '1 background task still running', pendingCount: 1 });
  // It ends: the next read takes only the added lines, and the session may stop.
  fs.appendFileSync(sideFile(file, 'agentDone'), `${JSON.stringify(queued('bsub1', 'completed'))}\n`);
  assert.equal(await tasks.pendingBackgroundWork(file), 0);
});

test('a task stopped with TaskStop, which writes no notification, no longer keeps the session', async () => {
  const main = transcript([shellLaunch('bmain'), ...stopOf('bmain')]);
  assert.equal(await tasks.pendingBackgroundWork(main), 0);
  assert.equal(tasks.canStopSafely(idleRow, 0).ok, true);
  const refused = transcript([shellLaunch('bmain'), ...stopOf('bmain', { is_error: true })]);
  assert.equal(await tasks.pendingBackgroundWork(refused), 1, 'a refused TaskStop ends nothing');
  const bySide = transcript([h.user('go')]);
  sideWrite(bySide, 'a1', [...sideLaunch('bsub'), ...stopOf('bsub').map((r) => ({ ...r, isSidechain: true }))]);
  assert.equal(await tasks.pendingBackgroundWork(bySide), 0, 'stopped by the agent that started it');
  const byMain = transcript([...stopOf('bsub2'), ...stopOf('agentAsync'), agentLaunch('agentAsync')]);
  sideWrite(byMain, 'a2', sideLaunch('bsub2'));
  assert.equal(await tasks.pendingBackgroundWork(byMain), 0, 'stopped from the main conversation, an agent too');
});

test('the commands of a stopped or failed sub-agent died with it; a Monitor counts like a shell', async () => {
  const file = transcript([agentLaunch('agentK'), delivered('agentK', 'killed'), agentLaunch('agentF'), delivered('agentF', 'failed'), use('toolu_mon', 'Monitor', { command: 'tail -f x' }), reply('toolu_mon', { taskId: 'bmon' })]);
  sideWrite(file, 'agentK', sideLaunch('bk'));
  sideWrite(file, 'agentF', sideLaunch('bf'));
  assert.equal(await tasks.pendingBackgroundWork(file), 1, 'the Monitor only');
  assert.equal(await tasks.pendingBackgroundWork(transcript([use('toolu_mon', 'Monitor', {}), reply('toolu_mon', { taskId: 'bmon' }), queued('bmon', 'completed')])), 0);
});

// A Monitor's notices carry no <status>: it ends by its expiry notice (CLI 2.1.3xx, seen 2026-12-25 on three Monitors of finished sub-agents).
const MON_START = Date.parse('2026-12-23T17:33:52.000Z');
const MON_MS = 25 * 60 * 1000;
const isoAt = (ms) => new Date(MON_START + ms).toISOString();
const monitorLaunch = (taskId, { at = 0, timeoutMs = MON_MS, persistent = false, name = 'Monitor', stamp = true } = {}) => [
  { ...use(`toolu_${taskId}`, name, { command: 'tail -f build.log', description: 'watch the build' }), isSidechain: true, ...(stamp ? { timestamp: isoAt(at) } : {}) },
  { ...reply(`toolu_${taskId}`, { taskId, timeoutMs, persistent }), isSidechain: true, ...(stamp ? { timestamp: isoAt(at + 20) } : {}) },
];
const expiryText = (taskId) => `<task-notification>\n<task-id>${taskId}</task-id>\n<summary>Monitor event: "watch the build"</summary>\n<event>[Monitor expired after 25m with 8 events delivered. Re-arm it if you still need the watch.]</event>\n</task-notification>`;
const expiryQueued = (taskId, at) => ({ type: 'queue-operation', operation: 'enqueue', timestamp: isoAt(at), content: expiryText(taskId) });
const expiryAttached = (taskId, at) => ({ type: 'attachment', isSidechain: true, timestamp: isoAt(at), attachment: { type: 'queued_command', prompt: expiryText(taskId) } });

test('a Monitor of a finished sub-agent ends with its expiry notice at its deadline, in either file; before it, it still counts', async () => {
  const file = transcript([agentLaunch('agentM'), delivered('agentM', 'completed')]);
  sideWrite(file, 'agentM', monitorLaunch('bmon1'));
  assert.equal(await tasks.pendingBackgroundWork(file), 1, 'no notice yet: the Monitor may run');
  fs.appendFileSync(sideFile(file, 'agentM'), `${JSON.stringify(expiryAttached('bmon1', MON_MS - 50))}\n`);
  assert.equal(await tasks.pendingBackgroundWork(file), 0, 'expired 50 ms before start + timeoutMs, as logged by the CLI');
  const mainOnly = transcript([agentLaunch('agentM'), delivered('agentM', 'completed'), expiryQueued('bmon2', MON_MS + 60000)]);
  sideWrite(mainOnly, 'agentM', monitorLaunch('bmon2'));
  assert.equal(await tasks.pendingBackgroundWork(mainOnly), 0, 'the notice queued in the main transcript ends it too');
  assert.equal(tasks.canStopSafely(idleRow, 0).ok, true);
});

test('an expiry notice proves no end for a Monitor that may still run: too early, persistent, no deadline or time, or not a Monitor', async () => {
  const file = transcript([h.user('go'), expiryQueued('bearly', MON_MS / 2), expiryQueued('bpersist', MON_MS + 1000), expiryQueued('bnodeadline', MON_MS + 1000),
    expiryQueued('bnotime', MON_MS + 1000), expiryQueued('bshell', MON_MS + 1000), expiryQueued('bslack', MON_MS - 3000)]);
  sideWrite(file, 'agentL', [
    ...monitorLaunch('bearly'), ...monitorLaunch('bpersist', { persistent: true }), ...monitorLaunch('bnodeadline', { timeoutMs: null }),
    ...monitorLaunch('bnotime', { stamp: false }), ...monitorLaunch('bslack'),
    { ...use('toolu_bshell', 'Bash', { command: 'tail -f build.log', run_in_background: true }), isSidechain: true, timestamp: isoAt(0) },
    { ...reply('toolu_bshell', { backgroundTaskId: 'bshell', timeoutMs: MON_MS, persistent: false }), isSidechain: true, timestamp: isoAt(20) },
  ]);
  const pending = await tasks.pendingBackgroundWork(file);
  assert.equal(pending, 6, 'every one of them is still counted');
  assert.equal(tasks.canStopSafely(idleRow, pending).ok, false);
});

test('sub-agent work of an earlier process is history, and a sub-agent launch that cannot be read makes the count unknown', async () => {
  const file = transcript([h.user('go')]);
  sideWrite(file, 'a1', sideLaunch('bold', '2026-12-21T00:00:00.000Z'));
  assert.equal(await tasks.pendingBackgroundWork(file, { since: Date.parse('2026-12-22T00:00:00.000Z') }), 0, 'launched before the process started');
  assert.equal(await tasks.pendingBackgroundWork(file, { since: Date.now() + 60000 }), 0, 'a file not written since the start is not read');
  assert.equal(await tasks.pendingBackgroundWork(file), 1, 'an unknown start counts it');
  sideWrite(file, 'a2', [{ ...use('toolu_x', 'Bash', { command: 'x', run_in_background: true }) }, reply('toolu_x', { stdout: '' })]);
  assert.equal(await tasks.pendingBackgroundWork(file), undefined);
});

test('a sub-agent file that cannot be read leaves the count unknown, never 0', async () => {
  const file = transcript([h.user('go')]);
  fs.mkdirSync(sideFile(file, 'folder'), { recursive: true });
  assert.equal(await tasks.pendingBackgroundWork(file), undefined);
});

test('a sub-agent stopped long ago, its record far back, does not keep the session', async () => {
  const filler = Array.from({ length: 200 }, (_, i) => chat(`line ${i} ${'x'.repeat(100)}`));
  const file = transcript([agentLaunch('agentOld'), delivered('agentOld', 'killed'), ...filler]);
  sideWrite(file, 'agentOld', sideLaunch('bold'));
  assert.equal(await tasks.pendingBackgroundWork(file), 0);
});

test('a transcript replaced by one that begins the same is read again: its running task is not missed', async () => {
  const opening = h.user('x'.repeat(400));
  const file = transcript([opening, chat('first life of this file')]);
  assert.equal(await tasks.pendingBackgroundWork(file), 0);
  h.writeJsonl(file, [opening, chat('second'), shellLaunch('bq7x3k9ab'), chat('a later line that makes the new file longer than the old one was')]);
  assert.equal(await tasks.pendingBackgroundWork(file), 1);
});

test('canStopSafely: an idle job the CLI still lists working stays kept (a /loop between iterations)', () => {
  const job = { kind: 'background', id: 'ee000002', state: 'working', status: 'idle', pid: 5 };
  assert.equal(tasks.canStopSafely(job, 0).ok, false);
  assert.equal(tasks.canStopSafely({ ...job, state: 'done' }, 0).ok, true);
});
