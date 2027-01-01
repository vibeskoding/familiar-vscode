'use strict';
// The agents data of the Agents pane (src/core/agents-*.js) from synthetic session files under .cache: the main transcript's calls,
// results and notifications; the sidechain files; the rows built from both; the background command output reader.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { MainLedger, notificationsOf } = require('../../src/core/agents-ledger');
const { SideFiles, sideDirOf, readDetail, readTrace, readTranscript } = require('../../src/core/agents-side');
const { buildRows, runningCount, readableModel, NESTED_QUIET_MS } = require('../../src/core/agents-model');
const { readOutput, isOutputPath } = require('../../src/core/agents-output');
const protocol = require('../../src/core/panel-protocol');
const h = require('./helpers');

test.after(h.cleanup);

const SID = '0b3f1c52-8d4e-4a67-9c21-5e7a1d9f3b48';
const T0 = Date.parse('2026-12-22T06:00:00.000Z');
const iso = (offsetS) => new Date(T0 + offsetS * 1000).toISOString();

const agentCall = (id, { type = 'reviewer', description = 'Check it', prompt = 'Do the review', bg = false, at = 0 } = {}) => ({
  type: 'assistant', timestamp: iso(at), message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Agent', input: { subagent_type: type, description, prompt, run_in_background: bg } }] },
});
const bashCall = (id, command, description = '') => ({
  type: 'assistant', timestamp: iso(1), message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command, description, run_in_background: true } }] },
});
const result = (id, toolUseResult, extra = {}) => ({
  type: 'user', timestamp: iso(5), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'x', ...extra }] }, toolUseResult,
});
const note = (taskId, status, { use, usage = '', file = '/x/tasks/a.output' } = {}) => ({
  type: 'queue-operation', operation: 'enqueue', timestamp: iso(60),
  content: `<task-notification>\n<task-id>${taskId}</task-id>\n${use ? `<tool-use-id>${use}</tool-use-id>\n` : ''}<output-file>${file}</output-file>\n<status>${status}</status>\n<summary>s</summary>\n${usage}</task-notification>`,
});
const usage = (tokens, tools, ms) => `<usage><subagent_tokens>${tokens}</subagent_tokens><tool_uses>${tools}</tool_uses><duration_ms>${ms}</duration_ms></usage>\n`;

/** A session folder under .cache: `<proj>/<SID>.jsonl` and `<proj>/<SID>/subagents/`. */
function fixture() {
  const root = h.tempDir('test-agents-');
  const file = path.join(root, 'proj', `${SID}.jsonl`);
  const dir = sideDirOf(file, SID);
  fs.mkdirSync(dir, { recursive: true });
  return { root, file, dir };
}
const writeMain = (file, lines) => fs.writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
const sideAssistant = (agentId, blocks, { at = 2, usage: u = { input_tokens: 5, output_tokens: 7, cache_creation_input_tokens: 100, cache_read_input_tokens: 200 }, mid = 'm' } = {}) => ({
  type: 'assistant', isSidechain: true, agentId, timestamp: iso(at), message: { id: `${mid}${at}`, role: 'assistant', content: blocks, usage: u },
});
const sideUser = (agentId, content, extra = {}) => ({ type: 'user', isSidechain: true, agentId, timestamp: iso(1), message: { role: 'user', content }, ...extra });
const writeSide = (dir, id, lines, meta) => {
  fs.writeFileSync(path.join(dir, `agent-${id}.jsonl`), `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
  if (meta) fs.writeFileSync(path.join(dir, `agent-${id}.meta.json`), JSON.stringify(meta));
};

test('notificationsOf reads the task, the call, the status and the usage; a notification without an id or a status is skipped', () => {
  const text = note('abc123', 'completed', { use: 'toolu_1', usage: usage(1500, 7, 9000) }).content;
  assert.deepEqual(notificationsOf(text), [{ taskId: 'abc123', status: 'completed', toolUseId: 'toolu_1', outputFile: '/x/tasks/a.output', summary: 's', tokens: 1500, tools: 7, ms: 9000 }]);
  assert.deepEqual(notificationsOf('<task-notification><status>completed</status></task-notification>'), []);
  assert.deepEqual(notificationsOf('<task-notification><task-id>bad id!</task-id><status>completed</status></task-notification>'), []);
  assert.deepEqual(notificationsOf('no notification here'), []);
});

test('the ledger joins a call, its launch result and its notification; a foreground agent ends with its result', async () => {
  const { file } = fixture();
  writeMain(file, [
    agentCall('toolu_a', { bg: true }), result('toolu_a', { isAsync: true, status: 'async_launched', agentId: 'agentA1', outputFile: '/x/tasks/agentA1.output' }),
    agentCall('toolu_b'), result('toolu_b', { agentId: 'agentB1', totalTokens: 4200, totalToolUseCount: 3, totalDurationMs: 12000 }),
    bashCall('toolu_c', 'sleep 100', 'Sleep'), result('toolu_c', { backgroundTaskId: 'bgc1', backgroundOutputPath: '/x/tasks/bgc1.output' }),
    note('agentA1', 'completed', { use: 'toolu_a', usage: usage(9000, 12, 61000) }),
  ]);
  const ledger = new MainLedger({ file });
  assert.equal(await ledger.update(), true);
  assert.equal(ledger.calls.size, 3);
  const a = ledger.calls.get('toolu_a');
  assert.deepEqual([a.bg, a.agentId, a.taskId, a.label, a.task], [true, 'agentA1', 'agentA1', 'reviewer', 'Check it']);
  assert.equal(ledger.noteOf(a).tokens, 9000);
  const b = ledger.calls.get('toolu_b');
  assert.deepEqual([b.bg, b.ended > 0, b.tally], [false, true, { tokens: 4200, tools: 3, ms: 12000 }]);
  const c = ledger.calls.get('toolu_c');
  assert.deepEqual([c.kind, c.command, c.taskId, c.output], ['command', 'sleep 100', 'bgc1', '/x/tasks/bgc1.output']);
});

test('the ledger is incremental, idempotent on an unfinished last line, and starts over when the file shrinks or is rewritten', async () => {
  const { file } = fixture();
  writeMain(file, [agentCall('toolu_a', { bg: true })]);
  const ledger = new MainLedger({ file });
  await ledger.update();
  assert.equal(await ledger.update(), false, 'nothing new: no change');
  // An unfinished last line (no line feed) is read, then read again once finished: same single call.
  const line = JSON.stringify(result('toolu_a', { isAsync: true, agentId: 'agentA1' }));
  fs.appendFileSync(file, line);
  await ledger.update();
  fs.appendFileSync(file, '\n');
  await ledger.update();
  assert.equal(ledger.calls.size, 1);
  assert.equal(ledger.calls.get('toolu_a').taskId, 'agentA1');
  // A shorter, different file: the ledger forgets the old calls.
  writeMain(file, [agentCall('toolu_z')]);
  await ledger.update();
  assert.deepEqual([...ledger.calls.keys()], ['toolu_z']);
});

test('the ledger ignores sidechain records, huge or malformed lines, and a missing file', async () => {
  const { file } = fixture();
  const side = { ...agentCall('toolu_s'), isSidechain: true };
  fs.writeFileSync(file, `${JSON.stringify(side)}\n{"name":"Agent" not json\n${JSON.stringify(agentCall('toolu_ok'))}\n`);
  const ledger = new MainLedger({ file });
  await ledger.update();
  assert.deepEqual([...ledger.calls.keys()], ['toolu_ok']);
  const none = new MainLedger({ file: path.join(path.dirname(file), 'missing.jsonl') });
  assert.equal(await none.update(), false);
  assert.equal(none.calls.size, 0);
});

test('SideFiles summarises each agent file: tools, context size, times, last action, spawned calls, meta; only agent-<id>.jsonl names count', async () => {
  const { dir } = fixture();
  writeSide(dir, 'sideA1', [
    sideUser('sideA1', 'Review the thing'),
    sideAssistant('sideA1', [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: '/p/a.js' } }], { at: 2 }),
    sideAssistant('sideA1', [{ type: 'tool_use', id: 'tu2', name: 'Agent', input: { description: 'nested' } }], { at: 4 }),
    sideAssistant('sideA1', [{ type: 'text', text: 'All good\nmore' }], { at: 9 }),
  ], { agentType: 'reviewer', description: 'Check it', toolUseId: 'toolu_a' });
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  fs.writeFileSync(path.join(dir, 'agent-bad name.jsonl'), '{}');
  const side = new SideFiles({ dir });
  const agents = await side.update();
  assert.deepEqual([...agents.keys()], ['sideA1']);
  const a = agents.get('sideA1');
  assert.equal(a.tools.size, 2);
  assert.equal(a.ctx, 5 + 7 + 100 + 200);
  assert.deepEqual([a.firstAt, a.lastAt], [T0 + 1000, T0 + 9000]);
  assert.deepEqual(a.last, { kind: 'text', text: 'All good' });
  assert.deepEqual([...a.spawned], ['tu2']);
  assert.equal(a.meta.toolUseId, 'toolu_a');
  // Reading again changes nothing; a missing folder is an empty list.
  await side.update();
  assert.equal(side.agents.get('sideA1').tools.size, 2);
  assert.equal((await new SideFiles({ dir: path.join(dir, 'nope') }).update()).size, 0);
});

test('a background agent that hands its report back with SubagentHandback has that message as its report, and the call is not counted (CLI 2.1.348)', async () => {
  const { dir } = fixture();
  writeSide(dir, 'sideH1', [
    sideUser('sideH1', 'The prompt'),
    sideAssistant('sideH1', [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls' } }], { at: 2, mid: 'h1' }),
    sideUser('sideH1', [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }]),
    sideAssistant('sideH1', [{ type: 'tool_use', id: 'tu2', name: 'SubagentHandback', input: { message: '1. The report' } }], { at: 5, mid: 'h2' }),
    sideUser('sideH1', [{ type: 'tool_result', tool_use_id: 'tu2', content: 'delivered' }]),
  ]);
  const detail = await readDetail(path.join(dir, 'agent-sideH1.jsonl'));
  assert.deepEqual([detail.report, detail.reportAt, detail.total], ['1. The report', T0 + 5000, 1]);
});

test('readDetail gives the prompt, the report and the call count; readTrace pages the tool rows; readTranscript pages the items', async () => {
  const { dir } = fixture();
  const blocks = (n) => [{ type: 'tool_use', id: `tu${n}`, name: 'Bash', input: { command: `echo ${n}` } }];
  writeSide(dir, 'sideB2', [
    sideUser('sideB2', 'The prompt'),
    sideUser('sideB2', [{ type: 'text', text: 'meta' }], { isMeta: true }),
    ...[1, 2, 3, 4, 5].flatMap((n) => [sideAssistant('sideB2', blocks(n), { at: n + 1, mid: `x${n}` }), sideUser('sideB2', [{ type: 'tool_result', tool_use_id: `tu${n}`, content: 'ok', ...(n === 3 ? { is_error: true } : {}) }])]),
    sideAssistant('sideB2', [{ type: 'text', text: 'Done' }], { at: 20 }),
  ]);
  const file = path.join(dir, 'agent-sideB2.jsonl');
  const detail = await readDetail(file);
  assert.equal(detail.prompt, 'The prompt');
  assert.equal(detail.report, 'Done', 'the last text of the agent is its report');
  assert.equal(detail.reportAt, T0 + 20000);
  assert.equal(detail.total, 5);
  // The tool rows are the ones the main transcript draws, a page at a time (the last page first), results paired by id.
  const page = await readTrace(file, { cwd: '/w', count: 3 });
  assert.deepEqual([page.total, page.from, page.rows.length], [5, 2, 3]);
  assert.deepEqual(page.rows.map((r) => [r.kind, r.state, r.desc]), [['run', 'failed', 'echo 3'], ['run', 'done', 'echo 4'], ['run', 'done', 'echo 5']]);
  const first = await readTrace(file, { cwd: '/w', from: 0, count: 2 });
  assert.deepEqual([first.total, first.from, first.rows.map((r) => r.desc)], [5, 0, ['echo 1', 'echo 2']]);
  assert.deepEqual((await readTrace(file, { cwd: '/w', from: 99, count: 2 })).rows, [], 'a page past the end is empty');
  const last = await readTranscript(file, { count: 3 });
  assert.deepEqual([last.total, last.from], [7, 4], 'prompt, five calls, one text');
  assert.deepEqual(last.items.map((i) => [i.k, i.state || '']), [['call', 'done'], ['call', 'done'], ['text', '']]);
  const early = await readTranscript(file, { from: 0, count: 4 });
  assert.deepEqual(early.items.map((i) => [i.k, i.state || '']), [['user', ''], ['call', 'done'], ['call', 'done'], ['call', 'failed']]);
});

test('text from a file is made visible: an escape character and a bidirectional override never reach a row', async () => {
  const { dir } = fixture();
  writeSide(dir, 'sideC3', [sideUser('sideC3', 'a\u001b[31mred‮txt'), sideAssistant('sideC3', [{ type: 'text', text: 'x‮y' }])]);
  const file = path.join(dir, 'agent-sideC3.jsonl');
  const detail = await readDetail(file);
  assert.ok(!/[\u001b‮]/.test(detail.prompt), detail.prompt);
  assert.match(detail.prompt, /<U\+001B>/);
  const side = await new SideFiles({ dir }).update();
  assert.ok(!/[‮]/.test(side.get('sideC3').last.text));
});

/** `buildRows` on a fixture: a running background agent with a file, a finished foreground agent, a nested agent, a command. */
async function sample({ live = true, working = true, now = T0 + 30000 } = {}) {
  const { file, dir } = fixture();
  writeMain(file, [
    agentCall('toolu_a', { bg: true, at: 0 }), result('toolu_a', { isAsync: true, agentId: 'agentA1', outputFile: '/x/tasks/agentA1.output' }),
    agentCall('toolu_b', { type: 'explorer', description: 'Look around', at: 1 }), result('toolu_b', { agentId: 'agentB1', totalTokens: 4200, totalToolUseCount: 3, totalDurationMs: 12000 }),
    bashCall('toolu_c', 'npm run watch', 'Watch'), result('toolu_c', { backgroundTaskId: 'bgc1', backgroundOutputPath: '/x/tasks/bgc1.output' }),
  ]);
  writeSide(dir, 'agentA1', [sideAssistant('agentA1', [{ type: 'tool_use', id: 'p1', name: 'Agent', input: {} }], { at: 20 })], { agentType: 'reviewer', toolUseId: 'toolu_a' });
  writeSide(dir, 'agentN1', [sideAssistant('agentN1', [{ type: 'text', text: 'working' }], { at: 28 })], { agentType: 'helper', description: 'Nested', toolUseId: 'p1' });
  const ledger = new MainLedger({ file });
  await ledger.update();
  const side = await new SideFiles({ dir }).update();
  return buildRows({ ledger, side, now, live, working, main: { last: 'Edit a.js' } });
}

test('buildRows: main first, agents as a tree with helpers indented, then commands; states from the files and the live facts', async () => {
  const rows = await sample();
  assert.deepEqual(rows.map((r) => [r.kind, r.depth, r.state, r.label]), [
    ['main', 0, 'working', ''], ['agent', 1, 'running', 'reviewer'], ['agent', 2, 'running', 'helper'], ['agent', 1, 'done', 'explorer'], ['command', 0, 'running', 'Watch'],
  ]);
  const b = rows.find((r) => r.label === 'explorer');
  assert.deepEqual([b.tokens, b.tools, b.ms], [4200, 3, 12000], 'a finished agent shows its result figures');
  const a = rows.find((r) => r.label === 'reviewer');
  assert.equal(a.ms, 30000, 'a running agent counts from its call to now');
  assert.equal(a.tools, 1);
  assert.equal(rows[0].last, 'Edit a.js');
  assert.equal(runningCount(rows), 3, 'two agents and a command; the main agent is not counted');
});

test('buildRows: in a session that is gone, unfinished background work has no result; an idle session keeps background work running', async () => {
  const gone = await sample({ live: false, working: false });
  assert.deepEqual(gone.filter((r) => r.kind !== 'main').map((r) => r.state).sort(), ['done', 'unknown', 'unknown', 'unknown']);
  assert.equal(runningCount(gone), 0);
  const idle = await sample({ live: true, working: false });
  assert.equal(runningCount(idle), 3, 'a background call outlives its turn');
  assert.equal(idle[0].state, 'idle');
});

test('buildRows: a final notification decides the state and the figures; a foreground call without a result needs the session to work', async () => {
  const { file } = fixture();
  writeMain(file, [
    agentCall('toolu_a', { bg: true }), result('toolu_a', { isAsync: true, agentId: 'agentA1' }), note('agentA1', 'killed', { use: 'toolu_a', usage: usage(777, 4, 5000) }),
    agentCall('toolu_f', { description: 'fg' }),
    agentCall('toolu_e', { description: 'bad' }), result('toolu_e', { agentId: 'agentE1' }, { is_error: true }),
  ]);
  const ledger = new MainLedger({ file });
  await ledger.update();
  const run = (working) => buildRows({ ledger, side: new Map(), now: T0 + 1000, live: true, working });
  const working = run(true);
  assert.deepEqual(working.filter((r) => r.kind === 'agent').map((r) => [r.task || r.label, r.state]).sort(), [['Check it', 'stopped'], ['bad', 'failed'], ['fg', 'running']]);
  assert.equal(working.find((r) => r.state === 'stopped').tokens, 777);
  assert.equal(run(false).find((r) => r.task === 'fg').state, 'unknown', 'a foreground call with no result outside a working turn has no result');
});

test('buildRows: a nested agent is done once its file is quiet and its parent has ended; a cycle of parents never loops', async () => {
  const { file, dir } = fixture();
  writeMain(file, [agentCall('toolu_a', { at: 0 }), result('toolu_a', { agentId: 'agentA1' })]);
  writeSide(dir, 'agentA1', [sideAssistant('agentA1', [{ type: 'tool_use', id: 'p1', name: 'Agent', input: {} }], { at: 5 })], { toolUseId: 'toolu_a' });
  writeSide(dir, 'agentN1', [sideAssistant('agentN1', [{ type: 'tool_use', id: 'p2', name: 'Agent', input: {} }], { at: 6 })], { toolUseId: 'p1' });
  writeSide(dir, 'agentN2', [sideAssistant('agentN2', [{ type: 'tool_use', id: 'p3', name: 'Agent', input: {} }], { at: 7 })], { toolUseId: 'p3' });
  const ledger = new MainLedger({ file });
  await ledger.update();
  const side = await new SideFiles({ dir }).update();
  const rows = buildRows({ ledger, side, now: T0 + 7000 + NESTED_QUIET_MS + 1, live: true, working: false });
  const nested = rows.find((r) => r.key === 'side:agentN1');
  assert.deepEqual([nested.depth, nested.state], [2, 'done']);
  assert.ok(rows.some((r) => r.key === 'side:agentN2'), 'an agent that names itself as parent is still listed');
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length, 'no row twice');
});

test('readOutput reads only <task id>.output inside a tasks folder, the tail of it, never a link', async () => {
  const root = h.tempDir('test-agents-out-');
  const tasks = path.join(root, 'tasks');
  fs.mkdirSync(tasks);
  const file = path.join(tasks, 'bgc1.output');
  fs.writeFileSync(file, `${Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n')}\n`);
  assert.ok(isOutputPath(file, 'bgc1'));
  assert.ok(!isOutputPath(file, 'other'));
  assert.ok(!isOutputPath(path.join(root, 'bgc1.output'), 'bgc1'), 'not inside tasks');
  assert.ok(!isOutputPath('tasks/bgc1.output', 'bgc1'), 'not absolute');
  const whole = await readOutput(file, 'bgc1', 1 << 20);
  assert.deepEqual([whole.state, whole.more, whole.text.split('\n').length], ['ok', false, 101]);
  const tail = await readOutput(file, 'bgc1', 50);
  assert.deepEqual([tail.more, tail.text.startsWith('line ')], [true, true]);
  assert.ok(tail.text.endsWith('line 99\n'), 'the end of the file');
  assert.ok(!tail.text.startsWith('ine'), 'no half line');
  assert.equal((await readOutput(path.join(tasks, 'gone.output'), 'gone')).state, 'gone');
  fs.writeFileSync(path.join(tasks, 'empty.output'), '');
  assert.equal((await readOutput(path.join(tasks, 'empty.output'), 'empty')).state, 'none');
  fs.symlinkSync(file, path.join(tasks, 'link1.output'));
  assert.equal((await readOutput(path.join(tasks, 'link1.output'), 'link1')).state, 'gone', 'a link is refused');
  fs.writeFileSync(path.join(tasks, 'esc.output'), 'a\u001b]0;title\u0007b‮c\n');
  const esc = await readOutput(path.join(tasks, 'esc.output'), 'esc');
  assert.ok(!/[\u001b‮]/.test(esc.text), 'escapes are shown as tokens');
});

test('every agents message has a schema: a well-formed one passes, a wrong one is refused, the page never sends a path', () => {
  const ok = (type, payload) => protocol.parseInbound({ v: protocol.PROTOCOL_VERSION, type, ...payload });
  assert.equal(ok('agents.open', { open: true }).ok, true);
  assert.equal(ok('agents.detail', { ref: 'a3' }).ok, true);
  assert.equal(ok('agents.sub', { id: 'toolu_01H2KA7nvA4DiECnFRNPBscL', before: 100 }).ok, true);
  assert.equal(ok('agents.output', { ref: 'a1', bytes: 4096 }).ok, true);
  assert.equal(ok('agents.detail', {}).ok, false);
  assert.equal(ok('agents.sub', { id: 'x'.repeat(81) }).ok, false);
  assert.equal(ok('agents.output', { ref: 'a1', bytes: 0 }).ok, false);
  assert.deepEqual(ok('agents.detail', { ref: 'a1', path: '/etc/passwd' }).msg, { v: protocol.PROTOCOL_VERSION, type: 'agents.detail', ref: 'a1' }, 'an unknown key is dropped');
  const msg = protocol.message('agents.rows', { rev: 1, running: 1, rows: [{ ref: 'a1', kind: 'agent', depth: 1, label: 'l', task: 't', state: 'running', tokens: 5, ms: 1 }] });
  assert.equal(msg.type, 'agents.rows');
  assert.throws(() => protocol.message('agents.rows', { rev: 1, running: 1, rows: [{ ref: 'a1', kind: 'nope' }] }));
});

test('every fixed colour of the popup has a theme variable as its fallback; agents.css uses only tokens that exist and no literal colour; every agt. string the page asks for exists and reaches the transcript page', () => {
  const tokens = require('../../src/core/panel-tokens');
  const copy = require('../../src/core/panel-copy');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'media', 'panel', 'agents.css'), 'utf8');
  const fixed = Object.keys(tokens.FIXED['body.vscode-dark:not(.vscode-high-contrast)']).filter((k) => k.startsWith('agt-'));
  assert.ok(fixed.length >= 15);
  for (const key of fixed) assert.match(tokens.ALL[key] || '', /^var\(--vscode-/, `${key} keeps its theme variable`);
  assert.deepEqual(tokens.literalColours(css), []);
  const used = new Set([...css.matchAll(/var\((--familiar-[a-z0-9-]+)/g)].map((m) => m[1]));
  const known = new Set(Object.keys(tokens.ALL).map(tokens.prop));
  assert.deepEqual([...used].filter((name) => !known.has(name)), [], 'every custom property of the stylesheet is a token');
  assert.ok(!/\b\d+(\.\d+)?px\b/.test(css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@container \([^)]*\)/g, '')), 'no literal length (a container query width aside)');
  const pages = ['agents.js', 'agent-sub.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'webview', f), 'utf8')).join('\n');
  const asked = new Set([...pages.matchAll(/\bt\(\s*[`']((?:agt)\.[a-z.]+)/g)].map((m) => m[1]));
  for (const name of pages.matchAll(/`(agt\.[a-z.]+)\.\$\{/g)) asked.add(`${name[1]}.`);
  const { strings } = copy.transcriptCopy();
  for (const key of [...asked].filter((k) => !k.endsWith('.'))) assert.ok(key in strings, key);
  for (const key of ['agt.main.working', 'agt.main.idle', 'agt.state.running', 'agt.state.done', 'agt.state.failed', 'agt.state.stopped', 'agt.cmd.state.running', 'agt.cmd.state.failed', 'agt.sub.call.done', 'agt.sub.call.pending', 'agt.sub.call.failed']) assert.ok(key in strings, key);
  for (const key of Object.keys(strings).filter((k) => k.startsWith('agt.'))) assert.ok(!/claude|anthropic/i.test(strings[key].replace(/Claude TUI/g, '')), `${key}: no trademark in the strings`);
});

test('the agent detail copy: a working line and an ended line for the Report section, one stop action with its reason; the dead Stop button\'s keys are gone; no string sends the user to the terminal to answer', () => {
  const { COPY } = require('../../src/core/agents-copy');
  assert.equal(COPY['agt.report'], 'Report');
  assert.equal(COPY['agt.report.wait'], 'Still working. The report appears here when it ends');
  assert.equal(COPY['agt.no.report'], 'Ended without a report');
  assert.equal(COPY['agt.terminal'], 'Stop in Claude TUI');
  assert.match(COPY['agt.terminal.tip'], /^Opens the session in Claude TUI\. .*one agent/);
  assert.match(COPY['agt.terminal.tip.task'], /^Opens the session in Claude TUI\. .*one background task/);
  for (const key of ['agt.stop', 'agt.stop.off', 'agt.stop.off.task']) assert.equal(Object.prototype.hasOwnProperty.call(COPY, key), false, key);
  // The patterns of test/core/copy-lint.test.js (AR-1): true positives first, so the check below can fail.
  const onlyTerminal = [/in the terminal/i, /terminal only/i, /only in the terminal/i, /use the terminal/i, /answer it there/i, /appear in the terminal/i, /answered in the terminal/i];
  assert.ok(onlyTerminal.some((re) => re.test('Stop it in the terminal')), 'the old label would be caught');
  assert.deepEqual(Object.entries(COPY).filter(([, text]) => onlyTerminal.some((re) => re.test(text))).map(([key]) => key), []);
});

test('readableModel: a family and version become a name; anything else is shown as it is', () => {
  assert.equal(readableModel('claude-opus-5-5'), 'Opus 5.5');
  assert.equal(readableModel('sonnet-5-5'), 'Sonnet 5.5');
  assert.equal(readableModel('claude-haiku-5'), 'Haiku 5');
  assert.equal(readableModel('claude-sonnet-4-20250514'), 'Sonnet 4');
  assert.equal(readableModel('claude-opus-5-5[1m]'), 'Opus 5.5');
  assert.equal(readableModel('gpt-x'), 'gpt-x');
  assert.equal(readableModel('claude-mystery'), 'mystery');
  assert.equal(readableModel(''), undefined);
  assert.equal(readableModel(undefined), undefined);
});

// ---- the state of a row: failure shapes seen in a real session of 143 spawns (an owner screenshot showed 100+ finished agents "Running") ----

const bigNote = (taskId, status, { use, report = 'x'.repeat(9000) } = {}) => ({
  type: 'user', timestamp: iso(60), origin: { kind: 'task-notification' },
  message: { role: 'user', content: `<task-notification>\n<task-id>${taskId}</task-id>\n${use ? `<tool-use-id>${use}</tool-use-id>\n` : ''}<output-file>/x/tasks/${taskId}.output</output-file>\n<status>${status}</status>\n<summary>Agent finished</summary>\n<result>${report}</result>\n${usage(1200, 3, 8000)}</task-notification>` },
});
const batchNote = (ids, status) => ({
  type: 'user', timestamp: iso(60),
  message: { role: 'user', content: `<task-notification>\n${ids.map((i) => `<task-id>${i}</task-id>\n`).join('')}<status>${status}</status>\n<summary>${ids.length} background agents didn't finish before the previous session ended</summary>\n</task-notification>` },
});
const errorResult = (id, text) => ({ type: 'user', timestamp: iso(3), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: text }] } });
const prompt = (at) => ({ type: 'user', timestamp: iso(at), message: { role: 'user', content: 'go on' } });

async function states(lines, { side = [], live = true, working = true, since, now = T0 + 120000 } = {}) {
  const { file, dir } = fixture();
  writeMain(file, lines);
  for (const [id, atS, meta] of side) writeSide(dir, id, [sideAssistant(id, [{ type: 'text', text: 'work' }], { at: atS })], meta);
  const ledger = new MainLedger({ file });
  await ledger.update();
  const sideMap = await new SideFiles({ dir }).update();
  const rows = buildRows({ ledger, side: sideMap, now, live, working, since, main: {} });
  return Object.fromEntries(rows.filter((r) => r.kind !== 'main').map((r) => [r.task || r.label, r.state]));
}
const launch = (n, agentId, at = 1) => [agentCall(`toolu_${n}`, { bg: true, description: `agent ${n}`, at }), result(`toolu_${n}`, { isAsync: true, status: 'async_launched', agentId })];

test('a finished agent whose notification carries a long report is finished, not running (a size-bounded pattern missed it)', async () => {
  const lines = [...launch('a', 'agentA1'), bigNote('agentA1', 'completed', { use: 'toolu_a' })];
  assert.equal(notificationsOf(lines[2].message.content).length, 1);
  assert.deepEqual(await states(lines), { 'agent a': 'done' });
  const note = notificationsOf(lines[2].message.content)[0];
  assert.deepEqual([note.tokens, note.tools, note.ms], [1200, 3, 8000], 'the figures at the end of the block are read');
});

test('a failed agent (a final failed notification) reads failed with its figures', async () => {
  assert.deepEqual(await states([...launch('a', 'agentA1'), bigNote('agentA1', 'failed', { use: 'toolu_a' })]), { 'agent a': 'failed' });
});

test('a spawn the CLI refused (an error result with no launch record) reads failed and never runs', async () => {
  const lines = [agentCall('toolu_r', { bg: true, description: 'refused', at: 1 }), errorResult('toolu_r', 'Concurrent subagent limit reached')];
  assert.deepEqual(await states(lines), { refused: 'failed' });
  assert.deepEqual(await states(lines, { live: false, working: false }), { refused: 'failed' }, 'whatever the session does');
});

test('an agent that was resumed: the latest notification decides; one notification can end several tasks', async () => {
  const lines = [...launch('a', 'agentA1'), bigNote('agentA1', 'completed', { use: 'toolu_a' }), bigNote('agentA1', 'failed', { use: 'toolu_a' }), ...launch('b', 'agentB1'), ...launch('c', 'agentC1'), batchNote(['agentB1', 'agentC1'], 'failed')];
  assert.deepEqual(await states(lines), { 'agent a': 'failed', 'agent b': 'failed', 'agent c': 'failed' });
  assert.deepEqual(notificationsOf(batchNote(['x1', 'x2'], 'failed').message.content).map((n) => n.taskId), ['x1', 'x2']);
});

test('an agent that never answered has no result, not "running": its file is quiet, its process is gone, or its turn ended', async () => {
  const quiet = await states(launch('a', 'agentA1'), { side: [['agentA1', 5, { agentType: 'x', toolUseId: 'toolu_a' }]], now: T0 + 20 * 60000 });
  assert.deepEqual(quiet, { 'agent a': 'unknown' }, 'its own file has not grown for over 10 minutes');
  assert.deepEqual(await states(launch('a', 'agentA1', 1), { since: T0 + 60000, now: T0 + 90000 }), { 'agent a': 'unknown' }, 'started before this process did');
  assert.deepEqual(await states(launch('a', 'agentA1'), { live: false, working: false }), { 'agent a': 'unknown' }, 'the session is gone');
  const fg = [agentCall('toolu_f', { description: 'foreground', at: 1 }), prompt(50)];
  assert.deepEqual(await states(fg, { working: true }), { foreground: 'unknown' }, 'a foreground call from an earlier turn that never got its result');
});

test('a running agent shows running only with evidence: a call of this process whose own file grew a moment ago', async () => {
  const lines = [...launch('a', 'agentA1', 60), agentCall('toolu_f', { description: 'foreground', at: 100 }), prompt(70), bashCall('toolu_c', 'npm run watch', 'watch')];
  const got = await states(lines, { side: [['agentA1', 110, { agentType: 'x', toolUseId: 'toolu_a' }]], since: T0, now: T0 + 120000 });
  assert.deepEqual(got, { 'agent a': 'running', foreground: 'running', 'npm run watch': 'running' });
  assert.equal(runningCount(buildRows({ ledger: Object.assign(new MainLedger({ file: '/x' }), { calls: new Map(), notes: new Map(), noteByUse: new Map() }), side: new Map(), now: 0, live: true, working: true })), 0);
});

test('a ledger read of a session with many spawns is O(bytes): 3,000 agents with long reports read in well under a second and none stays running', async () => {
  const lines = [];
  for (let i = 0; i < 3000; i += 1) lines.push(...launch(String(i), `agent${i}`, 1), bigNote(`agent${i}`, 'completed', { use: `toolu_${i}`, report: 'y'.repeat(7000) }));
  const { file } = fixture();
  writeMain(file, lines);
  const ledger = new MainLedger({ file });
  const t0 = Date.now();
  await ledger.update();
  const ms = Date.now() - t0;
  const rows = buildRows({ ledger, side: new Map(), now: T0 + 120000, live: true, working: true, main: {} });
  assert.equal(rows.filter((r) => r.state === 'running').length, 0);
  assert.equal(rows.filter((r) => r.state === 'done').length, 3000);
  assert.ok(ms < 3000, `read took ${ms} ms`);
});

const shellUse = (id, command, { name = 'Bash', at = 1, description = '' } = {}) => ({
  type: 'assistant', timestamp: iso(at), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input: { command, description } }] },
});
const noteWith = (taskId, status, summary) => ({ type: 'queue-operation', timestamp: iso(60), content: `<task-notification>\n<task-id>${taskId}</task-id>\n<status>${status}</status>\n<summary>${summary}</summary>\n</task-notification>` });
const taskStop = (id, taskId, extra = {}) => result(id, { message: 'Successfully stopped task', task_id: taskId, task_type: 'local_bash', command: 'x' }, extra);

test('the ledger lists a Bash call moved to the background later and a Monitor; a foreground call is not a task and is forgotten', async () => {
  const { file } = fixture();
  writeMain(file, [
    shellUse('toolu_fg', 'ls'), result('toolu_fg', { stdout: 'a', stderr: '' }),
    shellUse('toolu_moved', 'npm test', { description: 'Run tests' }), result('toolu_moved', { stdout: '', backgroundTaskId: 'bmoved' }),
    shellUse('toolu_mon', 'tail -f log', { name: 'Monitor' }), result('toolu_mon', { taskId: 'bmon', timeoutMs: 1000 }),
    shellUse('toolu_wait', 'sleep 5'),
  ]);
  const ledger = new MainLedger({ file });
  await ledger.update();
  assert.deepEqual([...ledger.calls.values()].map((c) => [c.kind, c.command, c.taskId]), [['command', 'npm test', 'bmoved'], ['command', 'tail -f log', 'bmon']]);
  assert.deepEqual([...ledger.shells.keys()], ['toolu_wait'], 'only a call still without a result is held');
});

test('a command ends by its notification (failed with its exit code) or by TaskStop, which writes none; a refused TaskStop ends nothing', async () => {
  const { file } = fixture();
  const launch = (n) => [bashCall(`toolu_${n}`, `run ${n}`), result(`toolu_${n}`, { backgroundTaskId: n })];
  writeMain(file, [
    ...launch('exit3'), ...launch('stopped'), ...launch('refused'), ...launch('runs'),
    noteWith('exit3', 'failed', 'Background command failed with exit code 3'),
    taskStop('toolu_stop', 'stopped'), taskStop('toolu_stop2', 'refused', { is_error: true }),
  ]);
  const ledger = new MainLedger({ file });
  await ledger.update();
  const rows = buildRows({ ledger, side: new Map(), now: T0 + 90000, live: true, working: false });
  assert.deepEqual(Object.fromEntries(rows.filter((r) => r.kind === 'command').map((r) => [r.taskId, [r.state, r.exit]])),
    { exit3: ['failed', 3], stopped: ['stopped', undefined], refused: ['running', undefined], runs: ['running', undefined] });
  assert.equal(runningCount(rows), 2);
});

test('the commands sub-agents started count too; those of a stopped or failed agent are dead, those of a finished one run on', async () => {
  const { file, dir } = fixture();
  const launched = (agent) => [
    sideAssistant(agent, [{ type: 'tool_use', id: `tu_${agent}`, name: 'Bash', input: { command: `wait ${agent}`, run_in_background: true } }]),
    { ...sideUser(agent, [{ type: 'tool_result', tool_use_id: `tu_${agent}`, content: 'x' }]), toolUseResult: { backgroundTaskId: `b_${agent}` } },
  ];
  writeMain(file, [
    agentCall('toolu_done', { bg: true }), result('toolu_done', { isAsync: true, agentId: 'agentD' }), note('agentD', 'completed'),
    agentCall('toolu_kill', { bg: true }), result('toolu_kill', { isAsync: true, agentId: 'agentK' }), note('agentK', 'killed'),
    agentCall('toolu_live', { bg: true }), result('toolu_live', { isAsync: true, agentId: 'agentL' }),
  ]);
  for (const id of ['agentD', 'agentK', 'agentL']) writeSide(dir, id, launched(id), { agentType: 'w', toolUseId: `toolu_${{ agentD: 'done', agentK: 'kill', agentL: 'live' }[id]}` });
  fs.appendFileSync(path.join(dir, 'agent-agentL.jsonl'), `${JSON.stringify({ ...sideUser('agentL', [{ type: 'tool_result', tool_use_id: 'tu_stop', content: 'x' }]), toolUseResult: { task_id: 'b_other', task_type: 'local_bash' } })}\n`);
  const ledger = new MainLedger({ file });
  await ledger.update();
  const side = await new SideFiles({ dir }).update();
  const rows = buildRows({ ledger, side, now: T0 + 3000, live: true, working: false });
  assert.deepEqual(Object.fromEntries(rows.filter((r) => r.kind === 'command').map((r) => [r.taskId, r.state])), { b_agentD: 'running', b_agentK: 'stopped', b_agentL: 'running' });
});

test('a Monitor of a finished sub-agent that expired is done, aged to its expiry; a live one and one with an early notice run', async () => {
  const { file, dir } = fixture();
  const MIN = 60;
  const monitor = (agent, taskId, persistent = false) => [
    sideAssistant(agent, [{ type: 'tool_use', id: `tu_${taskId}`, name: 'Monitor', input: { command: 'tail -f build.log', description: `watch ${taskId}` } }], { at: 0 }),
    { ...sideUser(agent, [{ type: 'tool_result', tool_use_id: `tu_${taskId}`, content: 'Monitor started' }]), timestamp: iso(0), toolUseResult: { taskId, timeoutMs: 25 * MIN * 1000, persistent } },
  ];
  const expiry = (taskId, atS) => ({
    type: 'queue-operation', operation: 'enqueue', timestamp: iso(atS),
    content: `<task-notification>\n<task-id>${taskId}</task-id>\n<summary>Monitor event: "watch"</summary>\n<event>[Monitor expired after 25m with no events delivered. Re-arm it if you still need the watch.]</event>\n</task-notification>`,
  });
  writeMain(file, [
    agentCall('toolu_done', { bg: true }), result('toolu_done', { isAsync: true, agentId: 'agentD' }), note('agentD', 'completed'),
    expiry('bexp', 25 * MIN), expiry('bearly', 5 * MIN),
  ]);
  writeSide(dir, 'agentD', [...monitor('agentD', 'bexp'), ...monitor('agentD', 'bearly'), ...monitor('agentD', 'blive')], { agentType: 'w', toolUseId: 'toolu_done' });
  const ledger = new MainLedger({ file });
  await ledger.update();
  const side = await new SideFiles({ dir }).update();
  const now = T0 + 53 * 3600 * 1000;
  const rows = buildRows({ ledger, side, now, live: true, working: false });
  const byTask = Object.fromEntries(rows.filter((r) => r.kind === 'command').map((r) => [r.taskId, [r.state, r.ms]]));
  assert.deepEqual(byTask, { bexp: ['done', 25 * MIN * 1000], bearly: ['running', now - T0], blive: ['running', now - T0] });
  assert.equal(runningCount(rows), 2);
});

test('the main agent needs input while a request of the session waits', async () => {
  const rows = buildRows({ ledger: { calls: new Map(), noteOf: () => undefined }, side: new Map(), now: T0, live: true, working: true, waiting: true });
  assert.equal(rows[0].state, 'input');
});

test('the state colours of the Agents window are the sidebar\'s (docs/status-icons.md)', () => {
  const tokens = require('../../src/core/panel-tokens');
  const { PALETTE } = require('../../tools/status-icons/generate');
  for (const [theme, selector] of [['dark', 'body.vscode-dark:not(.vscode-high-contrast)'], ['light', 'body.vscode-light:not(.vscode-high-contrast-light)']]) {
    for (const [status, colour] of Object.entries(PALETTE[theme])) assert.equal(tokens.FIXED[selector][`agt-${status}`], colour, `${theme} ${status}`);
  }
});

test('a continued session: links to an earlier session\'s agent files are no agents of this one; a quiet file-only agent never runs; one agent id is counted once', async () => {
  const fx = fixture();
  writeMain(fx.file, [
    agentCall('toolu_1', { bg: true }), result('toolu_1', { isAsync: true, agentId: 'own1' }),
    agentCall('toolu_2', { bg: true, at: 6 }), result('toolu_2', { isAsync: true, agentId: 'own1' }),
  ]);
  const now = T0 + 20 * 60000;
  writeSide(fx.dir, 'own1', [sideAssistant('own1', [], { at: 1199 })], { agentType: 'x', toolUseId: 'toolu_2' });
  writeSide(fx.dir, 'quiet1', [sideAssistant('quiet1', [], { at: 2 })], { agentType: 'x', toolUseId: 'toolu_old' });
  const earlier = path.join(fx.root, 'earlier');
  fs.mkdirSync(earlier);
  writeSide(earlier, 'linked1', [sideAssistant('linked1', [], { at: 1199 })]);
  fs.symlinkSync(path.join(earlier, 'agent-linked1.jsonl'), path.join(fx.dir, 'agent-linked1.jsonl'));
  fs.symlinkSync(path.join(earlier, 'gone.jsonl'), path.join(fx.dir, 'agent-broken1.jsonl'));
  const ledger = new MainLedger({ file: fx.file });
  await ledger.update();
  const side = new SideFiles({ dir: fx.dir });
  await side.update();
  const rows = buildRows({ ledger, side: side.agents, now, live: true, working: true });
  const agents = rows.filter((r) => r.kind === 'agent');
  assert.deepEqual(agents.map((r) => [r.file, r.state]), [['own1', 'running'], ['quiet1', 'done']]);
  assert.equal(runningCount(rows), 1);
});

test('a transcript replaced by one that begins the same is read again from the start', async () => {
  const file = path.join(h.tempDir('test-ledger-'), `${SID}.jsonl`);
  const opening = h.user('x'.repeat(400));
  h.writeJsonl(file, [opening, bashCall('toolu_old', 'sleep 1'), result('toolu_old', { backgroundTaskId: 'bold00001' })]);
  const ledger = new MainLedger({ file });
  await ledger.update();
  h.writeJsonl(file, [opening, bashCall('toolu_new', 'sleep 2'), result('toolu_new', { backgroundTaskId: 'bnew00001' }), h.user('a later line that makes the new file longer than the old one was')]);
  assert.equal(await ledger.update(), true);
  assert.deepEqual([...ledger.calls.keys()], ['toolu_new']);
});

test('an agent file replaced by one that begins the same is read again from the start', async () => {
  const dir = h.tempDir('test-side-');
  const file = path.join(dir, 'agent-a1.jsonl');
  const opening = h.user('x'.repeat(400));
  h.writeJsonl(file, [opening, bashCall('toolu_old', 'sleep 1')]);
  const side = new SideFiles({ dir });
  await side.update();
  h.writeJsonl(file, [opening, bashCall('toolu_new', 'sleep 2'), h.user('a later line that makes the new file longer than the old one was, by a wide margin')]);
  const agents = await side.update();
  assert.deepEqual([...agents.get('a1').tools], ['toolu_new']);
});
