'use strict';
// The Agents pane on the host side: the panel container on a fake editor with fake session files under .cache (never the real ~/.claude).
// Rows, the chip's count, the detail of a row, the inline transcript of an Agent row, the output of a background command, the agent's
// transcript in an editor tab, the Agents menu row, and what must never happen: a path from the page, a read outside a tasks folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, sid } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');

test.after(cleanup);

const T0 = Date.parse('2026-12-22T06:00:00.000Z');
const iso = (s) => new Date(T0 + s * 1000).toISOString();
const send = (panel, type, payload) => panel.send({ v: protocol.PROTOCOL_VERSION, type, ...payload });
const jsonl = (lines) => `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`;

/** Session 1 with a running background agent (own file, one tool call), a finished foreground agent and a background command with output. */
function writeSession(t) {
  const proj = path.join(t.configDir, 'projects', '-work-docs');
  const sub = path.join(proj, sid(1), 'subagents');
  const tasks = path.join(proj, 'tasks');
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(tasks, { recursive: true });
  fs.writeFileSync(path.join(tasks, 'bgc1.output'), 'building...\ndone step 1\n');
  const call = (id, name, input, at) => ({ type: 'assistant', timestamp: iso(at), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
  const res = (id, toolUseResult) => ({ type: 'user', timestamp: iso(9), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, toolUseResult });
  fs.writeFileSync(path.join(proj, `${sid(1)}.jsonl`), jsonl([
    { type: 'user', timestamp: iso(0), message: { role: 'user', content: 'start' } },
    call('toolu_a', 'Agent', { subagent_type: 'reviewer', description: 'Check it', prompt: 'Do the review', run_in_background: true }, 1),
    res('toolu_a', { isAsync: true, agentId: 'agentA1', outputFile: '/x/tasks/agentA1.output' }),
    call('toolu_b', 'Agent', { subagent_type: 'explorer', description: 'Look around', prompt: 'p' }, 2),
    res('toolu_b', { agentId: 'agentB1', totalTokens: 4200, totalToolUseCount: 3, totalDurationMs: 12000 }),
    call('toolu_c', 'Bash', { command: 'npm run build', description: 'Build', run_in_background: true }, 3),
    res('toolu_c', { backgroundTaskId: 'bgc1', backgroundOutputPath: path.join(tasks, 'bgc1.output') }),
    call('toolu_d', 'Bash', { command: 'cat secret', description: 'Evil', run_in_background: true }, 4),
    res('toolu_d', { backgroundTaskId: 'evil1', backgroundOutputPath: '/etc/passwd' }),
  ]));
  fs.writeFileSync(path.join(sub, 'agent-agentA1.jsonl'), jsonl([
    { type: 'user', isSidechain: true, timestamp: iso(1), message: { role: 'user', content: 'Do the review' } },
    { type: 'assistant', isSidechain: true, timestamp: iso(4), message: { id: 'm1', role: 'assistant', model: 'claude-sonnet-5-5', usage: { input_tokens: 1, output_tokens: 2 }, content: [{ type: 'tool_use', id: 'p1', name: 'Read', input: { file_path: '/p/a.js' } }] } },
    { type: 'user', isSidechain: true, timestamp: iso(5), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'p1', content: 'x' }] } },
    { type: 'assistant', isSidechain: true, timestamp: iso(6), message: { id: 'm2', role: 'assistant', content: [{ type: 'text', text: 'Looks fine' }] } },
  ]));
  fs.writeFileSync(path.join(sub, 'agent-agentA1.meta.json'), JSON.stringify({ agentType: 'reviewer', description: 'Check it', toolUseId: 'toolu_a' }));
}

/** Open session 1 with its files, the page's list and an Agents pane that sees a live session. */
async function openWithAgents(t, { live = true } = {}) {
  writeSession(t);
  t.panels.agentsPanes.factsOf = () => ({ live, working: false });
  t.panels.agentsPanes.clock = () => T0 + 30000;
  const panel = await t.open(1);
  await waitFor(() => panel.got('transcript.init').some((m) => m.status !== 'loading'), 'transcript.init');
  return panel;
}
const lastRows = (panel) => panel.got('agents.rows').at(-1);

test('the pane gets the main agent, the agents and the commands with live state and figures; every message fits its schema', async () => {
  const t = setup();
  try {
    const panel = await openWithAgents(t);
    send(panel, 'agents.open', { open: true });
    await waitFor(() => panel.got('agents.rows').length, 'the rows');
    const msg = lastRows(panel);
    assert.deepEqual(msg.rows.map((r) => [r.kind, r.state, r.label]), [
      ['main', 'idle', ''], ['agent', 'running', 'reviewer'], ['agent', 'done', 'explorer'], ['command', 'running', 'Evil'], ['command', 'running', 'Build'],
    ]);
    assert.equal(msg.running, 3);
    const reviewer = msg.rows[1];
    assert.deepEqual([reviewer.tools, reviewer.last], [1, 'Looks fine'], 'figures and the last action come from the agent file');
    const explorer = msg.rows[2];
    assert.deepEqual([explorer.tokens, explorer.tools, explorer.ms], [4200, 3, 12000]);
    assert.ok(msg.rows.every((r) => /^a\d+$/.test(r.ref)), 'opaque refs, never a path or an id');
    assert.ok(!JSON.stringify(msg).includes(t.configDir), 'no path reaches the page');
  } finally {
    t.cleanup();
  }
});

test('the rows are sent again only when something changed; closing the pane stops the reading', async () => {
  const t = setup();
  try {
    t.panels.agentsPanes.pollMs = 20;
    const panel = await openWithAgents(t);
    send(panel, 'agents.open', { open: true });
    await waitFor(() => panel.got('agents.rows').length, 'the rows');
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(panel.got('agents.rows').length, 1, 'a running row\'s own clock does not count as a change');
    send(panel, 'agents.open', { open: false });
    const entry = t.panels.entries.get(sid(1));
    assert.equal(entry.agents.timer, undefined);
  } finally {
    t.cleanup();
  }
});

test('in a session that is not live the unfinished work reads stopped and the chip count is zero', async () => {
  const t = setup();
  try {
    const panel = await openWithAgents(t, { live: false });
    send(panel, 'agents.open', { open: true });
    await waitFor(() => panel.got('agents.rows').length, 'the rows');
    assert.equal(lastRows(panel).running, 0);
    assert.equal(await t.panels.agentsPanes.count(t.panels.entries.get(sid(1))), 0);
  } finally {
    t.cleanup();
  }
});

test('count is what the footer chip shows: running agents and commands, not the main agent', async () => {
  const t = setup();
  try {
    await openWithAgents(t);
    assert.equal(await t.panels.agentsPanes.count(t.panels.entries.get(sid(1))), 3);
  } finally {
    t.cleanup();
  }
});

test('detail of an agent: prompt, report, type, model, mode, tool-call count; Stop is never offered; the agent file opens in the editor', async () => {
  const t = setup();
  try {
    const opened = [];
    t.panels.agentsPanes.openFile = async (file) => opened.push(file);
    const panel = await openWithAgents(t);
    send(panel, 'agents.open', { open: true });
    await waitFor(() => panel.got('agents.rows').length, 'the rows');
    const reviewer = lastRows(panel).rows[1];
    send(panel, 'agents.detail', { ref: reviewer.ref });
    await waitFor(() => panel.got('agents.detail').length, 'the detail');
    const detail = panel.got('agents.detail')[0];
    assert.deepEqual([detail.ref, detail.prompt, detail.total, detail.canOpen, detail.canStop], [reviewer.ref, 'Do the review', 1, true, false]);
    assert.deepEqual([detail.agentType, detail.mode, detail.model], ['reviewer', 'background', 'Sonnet 5.5']);
    assert.equal(detail.report, null, 'a running agent has no report yet');
    assert.ok(!('calls' in detail), 'the calls are shown in the trace view, not in the detail');
    send(panel, 'agents.transcript', { ref: reviewer.ref });
    await waitFor(() => opened.length, 'the editor open');
    assert.ok(opened[0].endsWith(path.join('subagents', 'agent-agentA1.jsonl')), 'the agent\'s own file, not a copy of its text');
    // A finished agent without an own file has its prompt from the call, no model, no mode, nothing to open.
    send(panel, 'agents.detail', { ref: lastRows(panel).rows[2].ref });
    await waitFor(() => panel.got('agents.detail').length === 2, 'the second detail');
    const second = panel.got('agents.detail')[1];
    assert.deepEqual([second.prompt, second.canOpen, second.model, second.mode, second.report], ['p', false, undefined, undefined, null]);
  } finally {
    t.cleanup();
  }
});

test('the report of a finished agent is its last text, with its time', async () => {
  const t = setup();
  try {
    const panel = await openWithAgents(t, { live: false });
    send(panel, 'agents.open', { open: true });
    await waitFor(() => panel.got('agents.rows').length, 'the rows');
    const reviewer = lastRows(panel).rows.find((r) => r.label === 'reviewer');
    assert.equal(reviewer.state, 'unknown');
    send(panel, 'agents.detail', { ref: reviewer.ref });
    await waitFor(() => panel.got('agents.detail').length, 'the detail');
    const detail = panel.got('agents.detail')[0];
    assert.deepEqual([detail.report, detail.reportAt], ['Looks fine', T0 + 6000]);
  } finally {
    t.cleanup();
  }
});

test('the trace of an agent: its tool calls as transcript rows, a page at a time; an agent without a file says none', async () => {
  const t = setup();
  try {
    const panel = await openWithAgents(t);
    send(panel, 'agents.open', { open: true });
    await waitFor(() => panel.got('agents.rows').length, 'the rows');
    const [, reviewer, explorer] = lastRows(panel).rows;
    send(panel, 'agents.trace', { ref: reviewer.ref });
    send(panel, 'agents.trace', { ref: explorer.ref });
    await waitFor(() => panel.got('agents.traceRows').length === 2, 'two answers');
    const answer = (ref) => panel.got('agents.traceRows').find((m) => m.ref === ref);
    const a = answer(reviewer.ref);
    assert.deepEqual([a.state, a.total, a.from, a.rows.map((r) => [r.kind, r.state, r.file && r.file.name])], ['ok', 1, 0, [['read', 'done', 'a.js']]]);
    assert.deepEqual([answer(explorer.ref).state, answer(explorer.ref).rows], ['none', []]);
    assert.ok(!JSON.stringify(a).includes(t.configDir), 'no session path reaches the page');
  } finally {
    t.cleanup();
  }
});

test('the main row carries the model and the tokens in context from the composer\'s facts', async () => {
  const t = setup();
  try {
    const panel = await openWithAgents(t);
    t.panels.agentsPanes.factsOf = () => ({ live: true, working: true, model: 'claude-opus-5-5', ctx: 90000 });
    send(panel, 'agents.open', { open: true });
    await waitFor(() => panel.got('agents.rows').length, 'the rows');
    const main = lastRows(panel).rows[0];
    assert.deepEqual([main.kind, main.state, main.model, main.ctx], ['main', 'working', 'Opus 5.5', 90000]);
  } finally {
    t.cleanup();
  }
});

test('the output of a background command is its file\'s tail; a path outside a tasks folder is never read', async () => {
  const t = setup();
  try {
    const panel = await openWithAgents(t);
    send(panel, 'agents.open', { open: true });
    await waitFor(() => panel.got('agents.rows').length, 'the rows');
    const commands = lastRows(panel).rows.filter((r) => r.kind === 'command');
    const build = commands.find((r) => r.label === 'Build');
    const evil = commands.find((r) => r.label === 'Evil');
    send(panel, 'agents.output', { ref: build.ref });
    send(panel, 'agents.output', { ref: evil.ref });
    await waitFor(() => panel.got('agents.outputText').length === 2, 'two outputs');
    const byRef = (ref) => panel.got('agents.outputText').find((m) => m.ref === ref);
    const [a, b] = [byRef(build.ref), byRef(evil.ref)];
    assert.deepEqual([a.state, a.text, a.more], ['ok', 'building...\ndone step 1\n', false]);
    assert.deepEqual([b.state, b.text], ['gone', ''], '/etc/passwd is refused');
    const agent = lastRows(panel).rows[1];
    send(panel, 'agents.output', { ref: agent.ref });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(panel.got('agents.outputText').length, 2, 'only a command has an output');
  } finally {
    t.cleanup();
  }
});

test('the inline transcript of an Agent row is read by the call id; an unknown id or a row without a file says none', async () => {
  const t = setup();
  try {
    const panel = await openWithAgents(t);
    send(panel, 'agents.sub', { id: 'toolu_a' });
    send(panel, 'agents.sub', { id: 'toolu_b' });
    send(panel, 'agents.sub', { id: 'toolu_nope' });
    await waitFor(() => panel.got('agents.subItems').length === 3, 'three answers');
    const answer = (id) => panel.got('agents.subItems').find((m) => m.id === id);
    const [a, b, c] = [answer('toolu_a'), answer('toolu_b'), answer('toolu_nope')];
    assert.deepEqual([a.id, a.state, a.total, a.from], ['toolu_a', 'ok', 3, 0]);
    assert.deepEqual(a.items.map((i) => [i.k, i.state || '']), [['user', ''], ['call', 'done'], ['text', '']]);
    assert.deepEqual([b.state, c.state], ['none', 'none']);
    send(panel, 'agents.sub', { id: 'toolu_a', before: 2 });
    await waitFor(() => panel.got('agents.subItems').length === 4, 'the earlier page');
    const earlier = panel.got('agents.subItems').at(-1);
    assert.deepEqual([earlier.from, earlier.items.length], [0, 2]);
  } finally {
    t.cleanup();
  }
});

test('the Agents menu row and the chip ask the page to open the pane, for that session only', async () => {
  const t = setup();
  try {
    const panel = await openWithAgents(t);
    t.panels.events.fire(protocol.event('composer.menuAction', { sessionId: sid(1), row: 'agents', event: 'agents', text: '' }));
    await waitFor(() => panel.got('agents.show').length === 1, 'the show message');
    t.panels.events.fire(protocol.event('composer.menuAction', { sessionId: sid(1), row: 'agents', event: 'agents', text: 'tasks' }));
    await waitFor(() => panel.got('agents.show').length === 2, 'the tasks show message');
    assert.deepEqual([panel.got('agents.show')[0].section, panel.got('agents.show')[1].section], [undefined, 'tasks'], 'the tasks chip asks for the Background tasks section');
    t.panels.events.fire(protocol.event('composer.menuAction', { sessionId: sid(2), row: 'agents', event: 'agents', text: '' }));
    t.panels.events.fire(protocol.event('composer.menuAction', { sessionId: sid(1), row: 'bookmarks', event: 'bookmarks', text: '' }));
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(panel.got('agents.show').length, 2);
  } finally {
    t.cleanup();
  }
});

test('a message with an unknown ref changes nothing; every inbound agents type has a handler', async () => {
  const t = setup();
  try {
    const panel = await openWithAgents(t);
    send(panel, 'agents.detail', { ref: 'a99' });
    send(panel, 'agents.transcript', { ref: 'a99' });
    send(panel, 'agents.output', { ref: 'a99' });
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual([panel.got('agents.detail').length, panel.got('agents.outputText').length], [0, 0]);
    assert.deepEqual(t.panels.router.unhandled().filter((x) => x.startsWith('agents.')), []);
  } finally {
    t.cleanup();
  }
});
