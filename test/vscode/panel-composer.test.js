'use strict';
// The host side of the composer against the fake editor and a fake input channel: what the footer is told, what each `composer.*` message
// does (send, stop, mode, model, attach, paste, mention, menu rows), the refusals, and teardown. No terminal, no CLI, no real ~/.claude.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { waitFor } = require('./harness');
const { cleanup } = require('../core/helpers');
const { setup, sid, DOCS } = require('./panel-fixture');

test.after(cleanup);

const flush = () => new Promise((resolve) => setImmediate(resolve));
const NOW = Date.now();
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);

/** An input channel on fakes: records every call, answers from `state`. */
function makeInput() {
  const calls = { send: [], stop: [], retry: [], press: [], reveal: [], addDir: [], poll: 0 };
  const state = {
    row: { jobId: 'aa000001', cwd: DOCS, state: 'done', waitingFor: undefined, row: { id: 'aa000001', kind: 'background', pid: 7, state: 'done', sessionId: sid(1), cwd: DOCS } },
    records: [], commands: new Set(['compact', 'mcp', 'model', 'effort', 'context']), sendResult: { status: 'sent' }, stopResult: 'stopped', pressResult: 'sent', pressDelay: 0, tracking: false, retryResult: { status: 'sent' },
  };
  const input = {
    available: true, calls, state,
    get tracking() { return state.tracking; },
    agentRow: async () => state.row,
    records: async () => state.records,
    commands: async () => (state.commands ? { names: state.commands, terminal: new Set() } : undefined),
    send: async (sessionId, text, options) => { calls.send.push([sessionId, text, options && options.clientId]); return state.sendResult; },
    stop: async (sessionId) => { calls.stop.push(sessionId); return state.stopResult; },
    retry: async (clientId) => { calls.retry.push(clientId); return state.retryResult; },
    pressMode: async (sessionId) => { calls.press.push(sessionId); if (state.pressDelay) await new Promise((r) => setTimeout(r, state.pressDelay)); return state.pressResult; },
    reveal: async (sessionId) => { calls.reveal.push(sessionId); return 'shown'; },
    addDir: async (sessionId, folder) => { calls.addDir.push([sessionId, folder]); return state.addDirResult || { status: 'sent' }; },
    poll: async () => { calls.poll += 1; },
  };
  return input;
}

const reply = (extra = {}) => ({ type: 'assistant', timestamp: new Date(NOW - 60000).toISOString(), effort: 'high', message: { model: 'claude-haiku-5-5', usage: { input_tokens: 5, cache_read_input_tokens: 120000, cache_creation: { ephemeral_1h_input_tokens: 10 } } }, ...extra });
const notices = (panel) => panel.got('composer.notice').map((m) => m.text);

async function open(options = {}) {
  const input = options.input || makeInput();
  const t = setup({ input, ...options.setup });
  const panel = await t.open(1);
  await waitFor(() => panel.got('composer.session').length > 0, 'the footer facts');
  return { t, input, panel, entry: t.panels.entries.get(sid(1)) };
}

// ---------- the footer ----------

test('ready: the page gets its chips, the footer facts and the menu; the session list follows without blocking', async () => {
  const { t, panel, input } = await open();
  try {
    assert.equal(panel.got('composer.attachments').length, 1);
    const facts = panel.got('composer.session')[0];
    assert.deepEqual([facts.live, facts.working], [true, false]);
    assert.equal(panel.got('composer.menu')[0].sections.length, 7);
    await waitFor(() => panel.got('composer.commands').length > 0, 'the command list');
    assert.deepEqual([...panel.got('composer.commands')[0].names].sort(), [...input.state.commands].sort());
  } finally {
    t.cleanup();
  }
});

test('footer facts come from the transcript tail: mode, model, effort, context and the cache clock; an unchanged read posts nothing more', async () => {
  const input = makeInput();
  input.state.records = [{ type: 'permission-mode', permissionMode: 'acceptEdits' }, reply()];
  const { t, panel, entry } = await open({ input });
  try {
    const facts = panel.got('composer.session')[0];
    assert.deepEqual([facts.mode, facts.model, facts.effort, facts.tokens], ['acceptEdits', 'haiku-5-5', 'high', { used: 120015, limit: 200000 }]);
    assert.deepEqual([facts.clock.visible, facts.clock.state], [true, 'warm']);
    const before = panel.got('composer.session').length;
    await t.panels.composer.refresh(entry);
    assert.equal(panel.got('composer.session').length, before);
    input.state.records.push({ type: 'permission-mode', permissionMode: 'plan' });
    await t.panels.composer.refresh(entry);
    assert.equal(panel.got('composer.session').at(-1).mode, 'plan');
  } finally {
    t.cleanup();
  }
});

test('a working session hides the clock and the menu disables Compact with its reason', async () => {
  const input = makeInput();
  input.state.records = [reply()];
  input.state.row.row.state = 'working';
  input.state.row.state = 'working';
  const { t, panel } = await open({ input });
  try {
    const facts = panel.got('composer.session')[0];
    assert.deepEqual([facts.working, facts.clock.visible], [true, false]);
    await waitFor(() => panel.got('composer.commands').length > 0, 'the command list');
    const compact = panel.got('composer.menu').at(-1).sections.flatMap((s) => s.rows).find((r) => r.id === 'compact');
    assert.deepEqual([compact.state, compact.hint], ['disabled', 'Wait for the turn to end']);
  } finally {
    t.cleanup();
  }
});

test('a session with no live job shows not live and the composer asks nothing of the channel; the stub input shows not live too', async () => {
  const input = makeInput();
  input.state.row = undefined;
  const { t, panel } = await open({ input });
  try {
    assert.equal(panel.got('composer.session')[0].live, false);
    assert.equal(input.calls.send.length, 0);
  } finally {
    t.cleanup();
  }
  const stub = setup({ stubs: true });
  try {
    const p = await stub.open(1);
    await waitFor(() => p.got('composer.session').length > 0, 'facts');
    assert.equal(p.got('composer.session')[0].live, false);
    p.send({ v: 1, type: 'composer.send', text: 'hi', clientId: 'c1', attachments: [] });
    await waitFor(() => notices(p).length > 0, 'a note');
    assert.deepEqual(p.got('input.delivery').at(-1), { v: 1, type: 'input.delivery', clientId: 'c1', state: 'failed' });
  } finally {
    stub.cleanup();
  }
});

test('version drift reaches the footer facts and the menu gets a Support row', async () => {
  const { t, panel } = await open({ setup: { cli: () => ({ ok: true, version: '9.0.0' }) } });
  try {
    assert.equal(panel.got('composer.session')[0].drift, true);
    const support = panel.got('composer.menu')[0].sections.find((s) => s.id === 'support');
    assert.equal(support.rows[0].id, 'drift');
    assert.match(panel.got('composer.menu')[0].version, /agent 9\.0\.0/);
  } finally {
    t.cleanup();
  }
});

// ---------- sending ----------

test('send: the text goes through the channel as one message with its client id; attachments are named below it by host-owned paths', async () => {
  const { t, panel, input } = await open();
  try {
    const file = path.join(DOCS, 'notes.md');
    t.fake.state.openDialog = () => [t.fake.vscode.Uri.file(file)];
    fs.mkdirSync(DOCS, { recursive: true });
    fs.writeFileSync(file, 'x');
    panel.send({ v: 1, type: 'composer.attach' });
    await waitFor(() => panel.got('composer.attached').length > 0, 'the chip');
    const chip = panel.got('composer.attached')[0];
    assert.deepEqual([chip.kind, chip.name], ['file', 'notes.md']);
    assert.equal(chip.path, undefined, 'the page never gets the path');
    panel.send({ v: 1, type: 'composer.send', text: 'read this\u0003', clientId: 'c1', attachments: [chip.id, 'unknown-id', chip.id] });
    await waitFor(() => input.calls.send.length > 0, 'the send');
    assert.deepEqual(input.calls.send[0], [sid(1), `read this\n@${file}`, 'c1']);
    await flush();
    assert.deepEqual(panel.got('composer.attachments').at(-1).items, [], 'sent chips are gone');
  } finally {
    fs.rmSync(path.join(DOCS, 'notes.md'), { force: true });
    t.cleanup();
  }
});

test('send: a refusal shows its note and turns the bubble into Not sent; a command that is not allowed is never written', async () => {
  const { t, panel, input } = await open();
  try {
    input.state.sendResult = { status: 'refused', reason: 'blocked' };
    panel.send({ v: 1, type: 'composer.send', text: '/exit', clientId: 'c1', attachments: [] });
    await waitFor(() => notices(panel).length > 0, 'a note');
    assert.deepEqual(notices(panel), ['That command is not sent from the panel']);
    assert.equal(panel.got('input.delivery').at(-1).state, 'failed');
    input.state.sendResult = { status: 'refused', reason: 'unknown' };
    panel.send({ v: 1, type: 'composer.send', text: '/access', clientId: 'c2', attachments: [] });
    await waitFor(() => notices(panel).length > 1, 'a second note');
    assert.equal(notices(panel)[1], 'That command is not in this session’s list');
    input.state.sendResult = { status: 'failed' };
    panel.send({ v: 1, type: 'composer.send', text: 'hi', clientId: 'c3', attachments: [] });
    await waitFor(() => notices(panel).length > 2, 'a third note');
    assert.equal(notices(panel)[2], 'The message could not be sent');
    assert.ok(!panel.got('input.delivery').some((m) => m.clientId === 'c3'), 'a failed write is reported by the channel, not twice');
  } finally {
    t.cleanup();
  }
});

test('send: /btw never reaches the session; it raises the side-question event and says it is coming', async () => {
  const { t, panel, input } = await open();
  try {
    panel.send({ v: 1, type: 'composer.send', text: '/btw why that file?', clientId: 'c1', attachments: [] });
    await waitFor(() => t.events.some((e) => e.type === 'composer.sideQuestion'), 'the event');
    assert.deepEqual(t.events.find((e) => e.type === 'composer.sideQuestion'), { type: 'composer.sideQuestion', sessionId: sid(1), text: 'why that file?' });
    assert.equal(input.calls.send.length, 0);
    assert.deepEqual(notices(panel), ['Side questions are coming soon']);
  } finally {
    t.cleanup();
  }
});

test('a message over 204,800 characters, an unknown mode and a path in a payload are dropped by the protocol before any handler', async () => {
  const { t, panel, input } = await open();
  try {
    panel.send({ v: 1, type: 'composer.send', text: 'x'.repeat(204801), clientId: 'c1', attachments: [] });
    panel.send({ v: 1, type: 'composer.mode', mode: 'yolo' });
    panel.send({ v: 1, type: 'composer.send', text: 'hi', clientId: 'c1', attachments: [{ path: '/etc/passwd' }] });
    await flush();
    await flush();
    assert.equal(input.calls.send.length, 0);
    assert.equal(input.calls.press.length, 0);
  } finally {
    t.cleanup();
  }
});

test('retry: asks the channel; an unknown message says so', async () => {
  const { t, panel, input } = await open();
  try {
    panel.send({ v: 1, type: 'composer.retry', clientId: 'c1' });
    await waitFor(() => input.calls.retry.length > 0, 'the retry');
    assert.deepEqual(input.calls.retry, ['c1']);
    input.state.retryResult = { status: 'unknown' };
    panel.send({ v: 1, type: 'composer.retry', clientId: 'c9' });
    await waitFor(() => notices(panel).length > 0, 'a note');
  } finally {
    t.cleanup();
  }
});

test('delivery states from the channel reach the page of their session only', async () => {
  const { t, panel } = await open();
  try {
    t.panels.composer.onDelivery(sid(1), 'c1', 'queued');
    t.panels.composer.onDelivery(sid(2), 'c2', 'sent');
    await flush();
    assert.deepEqual(panel.got('input.delivery').map((m) => [m.clientId, m.state]), [['c1', 'queued']]);
  } finally {
    t.cleanup();
  }
});

test('while a message waits the host polls once a second, and stops by itself when none waits', async () => {
  const { t, input } = await open();
  try {
    input.state.tracking = true;
    t.panels.composer.onDelivery(sid(1), 'c1', 'queued');
    await waitFor(() => input.calls.poll > 0, 'a poll', 3000);
    input.state.tracking = false;
    const polls = input.calls.poll;
    await waitFor(() => t.panels.composer.tracker === undefined, 'the timer to end', 3000);
    assert.ok(input.calls.poll <= polls + 1);
  } finally {
    t.cleanup();
  }
});

// ---------- stop, modes, model, commands ----------

test('stop asks the channel; an unconfirmed stop says so', async () => {
  const { t, panel, input } = await open();
  try {
    panel.send({ v: 1, type: 'composer.stop' });
    await waitFor(() => input.calls.stop.length > 0, 'the stop');
    assert.deepEqual(input.calls.stop, [sid(1)]);
    assert.deepEqual(notices(panel), []);
    input.state.stopResult = 'unconfirmed';
    panel.send({ v: 1, type: 'composer.stop' });
    await waitFor(() => notices(panel).length > 0, 'a note');
    assert.equal(notices(panel)[0], 'Stop was not confirmed. Try again');
  } finally {
    t.cleanup();
  }
});

const prompt = (mode, at) => ({ type: 'user', timestamp: new Date(at).toISOString(), permissionMode: mode, message: { content: 'hi' } });
const modeOf = (panel) => panel.got('composer.session').at(-1);
const mode = (panel, target, extra = {}) => panel.send({ v: 1, type: 'composer.mode', mode: target, ...extra });

test('mode: one step to the next mode, once; afterwards the mode is unknown and nothing more is pressed until a prompt shows it', async () => {
  const input = makeInput();
  input.state.records = [{ type: 'permission-mode', permissionMode: 'default' }];
  const { t, panel } = await open({ input });
  try {
    assert.deepEqual([modeOf(panel).mode, modeOf(panel).modeNext, modeOf(panel).modeNeedsConfirm], ['default', 'acceptEdits', false]);
    mode(panel, 'acceptEdits');
    await waitFor(() => input.calls.press.length === 1, 'the press');
    await waitFor(() => modeOf(panel).modePending, 'the unknown mode');
    assert.deepEqual([modeOf(panel).mode, modeOf(panel).modeNext], [null, null]);
    assert.deepEqual(notices(panel), ['Mode change sent. It shows here after your next message']);
    mode(panel, 'plan');
    mode(panel, 'acceptEdits');
    await waitFor(() => notices(panel).length === 3, 'two refusals');
    assert.equal(notices(panel)[1], 'The mode is not known yet. Send a message and it shows here');
    assert.equal(input.calls.press.length, 1, 'no second press from a stale reading');
    input.state.records.push(prompt('acceptEdits', Date.now() + 1000));
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)));
    assert.deepEqual([modeOf(panel).mode, modeOf(panel).modePending, modeOf(panel).modeNext], ['acceptEdits', false, 'plan']);
  } finally {
    t.cleanup();
  }
});

test('mode: an unknown mode presses nothing, and neither does a target that is not the next step or the current mode', async () => {
  const input = makeInput();
  const { t, panel } = await open({ input });
  try {
    mode(panel, 'acceptEdits');
    await waitFor(() => notices(panel).length === 1, 'a note');
    assert.equal(notices(panel)[0], 'The mode is not known yet, so it is not changed');
    input.state.records = [{ type: 'permission-mode', permissionMode: 'default' }];
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)));
    mode(panel, 'auto');
    mode(panel, 'plan');
    mode(panel, 'default');
    await waitFor(() => notices(panel).length === 4, 'three notes');
    assert.deepEqual(notices(panel).slice(1), ['The mode changes one step at a time', 'The mode changes one step at a time', 'That is the current mode']);
    assert.equal(input.calls.press.length, 0);
  } finally {
    t.cleanup();
  }
});

test('mode: two clicks that arrive together press once (the lock is taken before the press is sent)', async () => {
  const input = makeInput();
  input.state.records = [{ type: 'permission-mode', permissionMode: 'default' }];
  input.state.pressDelay = 50;
  const { t, panel } = await open({ input });
  try {
    mode(panel, 'acceptEdits');
    mode(panel, 'acceptEdits');
    mode(panel, 'acceptEdits');
    await waitFor(() => notices(panel).length === 3, 'one sent and two refused');
    assert.equal(input.calls.press.length, 1);
  } finally {
    t.cleanup();
  }
});

test('mode: leaving Plan may land on Bypass, so it needs the confirmation; Bypass is never offered unless the session already runs in it', async () => {
  const input = makeInput();
  input.state.records = [{ type: 'permission-mode', permissionMode: 'plan' }];
  const { t, panel } = await open({ input });
  try {
    assert.deepEqual([modeOf(panel).modeNext, modeOf(panel).modeNeedsConfirm, modeOf(panel).modes.includes('bypassPermissions')], ['auto', true, false]);
    mode(panel, 'auto');
    await waitFor(() => notices(panel).length === 1, 'a note');
    assert.equal(notices(panel)[0], 'This step needs your confirmation');
    assert.equal(input.calls.press.length, 0);
    mode(panel, 'bypassPermissions', { confirmed: true });
    await waitFor(() => notices(panel).length === 2, 'a second note');
    assert.equal(notices(panel)[1], 'The mode changes one step at a time', 'a confirmation never makes a far target reachable');
    mode(panel, 'auto', { confirmed: true });
    await waitFor(() => input.calls.press.length === 1, 'the confirmed press');
  } finally {
    t.cleanup();
  }
});

test('mode: from Bypass the next step is Auto and needs no confirmation; a failed press releases the lock; no live session presses nothing', async () => {
  const input = makeInput();
  input.state.records = [{ type: 'permission-mode', permissionMode: 'bypassPermissions' }];
  const { t, panel } = await open({ input });
  try {
    assert.deepEqual([modeOf(panel).modeNext, modeOf(panel).modeNeedsConfirm, modeOf(panel).modes], ['auto', false, ['default', 'acceptEdits', 'plan', 'bypassPermissions', 'auto']]);
    input.state.pressResult = 'noLive';
    mode(panel, 'auto');
    await waitFor(() => notices(panel).length === 1, 'a note');
    assert.equal(notices(panel)[0], 'No live session to send to');
    input.state.pressResult = 'sent';
    mode(panel, 'auto');
    await waitFor(() => input.calls.press.length === 2, 'a second press after the lock was released');
  } finally {
    t.cleanup();
  }
  const dead = makeInput();
  dead.state.row = undefined;
  const second = await open({ input: dead });
  try {
    mode(second.panel, 'acceptEdits');
    await waitFor(() => notices(second.panel).length === 1, 'a note');
    assert.equal(dead.calls.press.length, 0);
  } finally {
    second.t.cleanup();
  }
});

test('model and effort are the CLI\'s own commands sent through the channel; a refusal says so', async () => {
  const { t, panel, input } = await open();
  try {
    panel.send({ v: 1, type: 'composer.model', model: 'sonnet' });
    panel.send({ v: 1, type: 'composer.effort', effort: 'high' });
    await waitFor(() => input.calls.send.length === 2, 'both commands');
    assert.deepEqual(input.calls.send.map((c) => c[1]), ['/model sonnet', '/effort high']);
    input.state.sendResult = { status: 'refused', reason: 'unknown' };
    panel.send({ v: 1, type: 'composer.model', model: 'opus' });
    await waitFor(() => notices(panel).length > 0, 'a note');
  } finally {
    t.cleanup();
  }
});

test('compact: sent when the footer allows it; ignored while working or for a session that is not live', async () => {
  const { t, panel, input } = await open();
  try {
    panel.send({ v: 1, type: 'composer.compact' });
    await waitFor(() => input.calls.send.length === 1, 'compact');
    assert.equal(input.calls.send[0][1], '/compact');
    input.state.row.row.state = 'working';
    input.state.row.state = 'working';
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)));
    panel.send({ v: 1, type: 'composer.compact' });
    await flush();
    await flush();
    assert.equal(input.calls.send.length, 1);
  } finally {
    t.cleanup();
  }
});

test('menu rows: a command row sends its command; an unhandled event row says soon; a handled one raises its event; host rows act; an unknown id does nothing', async () => {
  const { t, panel, input } = await open();
  try {
    panel.send({ v: 1, type: 'composer.command', id: 'mcp' });
    await waitFor(() => input.calls.send.length === 1, 'the command');
    assert.equal(input.calls.send[0][1], '/mcp');
    panel.send({ v: 1, type: 'composer.command', id: 'export' });
    await waitFor(() => notices(panel).length > 0, 'a note');
    assert.equal(notices(panel)[0], 'This is coming soon');
    t.panels.composer.handle('export');
    panel.send({ v: 1, type: 'composer.command', id: 'export' });
    await waitFor(() => t.events.some((e) => e.type === 'composer.menuAction'), 'the event');
    assert.deepEqual(t.events.find((e) => e.type === 'composer.menuAction'), { type: 'composer.menuAction', sessionId: sid(1), row: 'export', event: 'export', text: '' });
    panel.send({ v: 1, type: 'composer.command', id: 'extSettings' });
    await waitFor(() => t.fake.state.executed.some((c) => c[0] === 'workbench.action.openSettings'), 'the settings');
    panel.send({ v: 1, type: 'composer.command', id: 'terminal' });
    await waitFor(() => input.calls.reveal.length === 1, 'the terminal');
    panel.send({ v: 1, type: 'composer.command', id: 'help' });
    await waitFor(() => t.fake.state.opened.length === 1, 'the help page');
    assert.match(t.fake.state.opened[0], /^https:\/\/code\.claude\.com\//);
    const sent = input.calls.send.length;
    panel.send({ v: 1, type: 'composer.command', id: 'constructor' });
    await flush();
    assert.equal(input.calls.send.length, sent);
  } finally {
    t.cleanup();
  }
});

test('add folder: the note says queued while the agent works, and added when it was sent', async () => {
  const { t, panel, input } = await open({ setup: { rows: { sessions: [{ sessionId: sid(1), pid: 7, cwd: DOCS, name: 'Session 1' }] } } });
  try {
    t.fake.state.openDialog = () => [t.fake.vscode.Uri.file(path.resolve('work-other'))];
    input.state.addDirResult = { status: 'queued' };
    panel.send({ v: 1, type: 'addDir.pick' });
    await waitFor(() => notices(panel).length > 0, 'a note');
    assert.equal(notices(panel)[0], 'The folder will be added when the current turn ends');
    input.state.addDirResult = { status: 'sent' };
    panel.send({ v: 1, type: 'addDir.pick' });
    await waitFor(() => notices(panel).length > 1, 'a second note');
    assert.match(notices(panel)[1], /^Folder added: /);
    assert.equal(input.calls.addDir.length, 2);
  } finally {
    t.cleanup();
  }
});

test('a terminal step shows a note, and coming back reveals the panel again', async () => {
  const { t, panel } = await open();
  try {
    t.panels.composer.onStep(sid(1), 'shown');
    await flush();
    assert.equal(notices(panel).at(-1), 'This step needs the terminal. Come back here when it is done');
    const before = panel.revealed.length;
    t.panels.composer.onStep(sid(1), 'returned');
    assert.equal(panel.revealed.length, before + 1);
    t.panels.composer.onStep(sid(2), 'returned');
  } finally {
    t.cleanup();
  }
});

// ---------- attachments ----------

test('attach: only regular files within the limit, up to ten; a folder, a missing file and a big file say why', async () => {
  const { t, panel } = await open();
  try {
    const dir = path.join(DOCS, 'attach');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'ok.png'), 'x');
    fs.writeFileSync(path.join(dir, 'big.bin'), Buffer.alloc(10 * 1024 * 1024 + 1));
    t.fake.state.openDialog = () => [t.fake.vscode.Uri.file(dir), t.fake.vscode.Uri.file(path.join(dir, 'missing')), t.fake.vscode.Uri.file(path.join(dir, 'big.bin')), t.fake.vscode.Uri.file(path.join(dir, 'ok.png'))];
    panel.send({ v: 1, type: 'composer.attach' });
    await waitFor(() => panel.got('composer.attached').length === 1, 'one chip');
    assert.deepEqual([panel.got('composer.attached')[0].kind, panel.got('composer.attached')[0].name], ['image', 'ok.png']);
    assert.deepEqual(notices(panel), ['That file cannot be attached', 'That file cannot be attached', 'That file is too large to attach']);
    t.fake.state.openDialog = () => Array.from({ length: 12 }, () => t.fake.vscode.Uri.file(path.join(dir, 'ok.png')));
    panel.send({ v: 1, type: 'composer.attach' });
    await waitFor(() => panel.got('composer.attached').length === 10, 'ten chips');
    await flush();
    assert.equal(notices(panel).at(-1), 'You can attach up to 10 files');
  } finally {
    fs.rmSync(path.join(DOCS, 'attach'), { recursive: true, force: true });
    t.cleanup();
  }
});

test('paste image: a real PNG is stored with mode 0600 under the extension storage and removed with its chip; a mismatch, a fake type or an empty paste is refused', async () => {
  const { t, panel, entry } = await open();
  try {
    panel.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: PNG.toString('base64') });
    await waitFor(() => panel.got('composer.attached').length === 1, 'the chip');
    const chip = panel.got('composer.attached')[0];
    assert.equal(chip.name, 'Image 1');
    const stored = entry.composer.attachments.paths([chip.id])[0];
    assert.ok(stored.startsWith(path.join(t.context.globalStorageUri.fsPath, 'attachments')));
    assert.match(path.basename(stored), /^paste-[0-9a-f]{16}\.png$/);
    if (process.platform !== 'win32') assert.equal(fs.statSync(stored).mode & 0o777, 0o600);
    panel.send({ v: 1, type: 'composer.pasteImage', mime: 'image/jpeg', data: PNG.toString('base64') });
    panel.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: Buffer.from('<svg/>').toString('base64') });
    panel.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: '' });
    await waitFor(() => notices(panel).length === 3, 'three refusals');
    assert.equal(panel.got('composer.attached').length, 1);
    panel.send({ v: 1, type: 'composer.unattach', id: chip.id });
    await waitFor(() => !fs.existsSync(stored), 'the file to go');
  } finally {
    t.cleanup();
  }
});

test('closing the panel deletes the images the host wrote for it', async () => {
  const { t, panel, entry } = await open();
  try {
    panel.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: PNG.toString('base64') });
    await waitFor(() => panel.got('composer.attached').length === 1, 'the chip');
    const stored = entry.composer.attachments.paths([panel.got('composer.attached')[0].id])[0];
    panel.dispose();
    await waitFor(() => !fs.existsSync(stored), 'the file to go');
  } finally {
    t.cleanup();
  }
});

// ---------- mentions ----------

test('mention: the workspace files ranked for the query, as paths relative to the session folder; the answer carries the request number', async () => {
  const { t, panel } = await open();
  try {
    const files = ['src/parser.js', 'docs/notes.md', 'README.md'].map((f) => t.fake.vscode.Uri.file(path.join(DOCS, f)));
    t.fake.vscode.workspace.findFiles = async () => files;
    panel.send({ v: 1, type: 'composer.mention', seq: 7, query: 'pars' });
    await waitFor(() => panel.got('composer.mentions').length > 0, 'the answer');
    assert.deepEqual(panel.got('composer.mentions')[0], { v: 1, type: 'composer.mentions', seq: 7, items: [{ path: 'src/parser.js', dir: false }] });
    panel.send({ v: 1, type: 'composer.mention', seq: 8, query: 'docs' });
    await waitFor(() => panel.got('composer.mentions').length > 1, 'the second answer');
    assert.deepEqual(panel.got('composer.mentions')[1].items.map((i) => i.path), ['docs', 'docs/notes.md']);
  } finally {
    t.cleanup();
  }
});

test('mention: no workspace search or a failing one gives an empty list, never an error', async () => {
  const { t, panel } = await open();
  try {
    panel.send({ v: 1, type: 'composer.mention', seq: 1, query: 'a' });
    await waitFor(() => panel.got('composer.mentions').length > 0, 'the answer');
    assert.deepEqual(panel.got('composer.mentions')[0].items, []);
    t.fake.vscode.workspace.findFiles = async () => { throw new Error('boom'); };
    t.panels.composer.indexes.clear();
    panel.send({ v: 1, type: 'composer.mention', seq: 2, query: 'a' });
    await waitFor(() => panel.got('composer.mentions').length > 1, 'the second answer');
  } finally {
    t.cleanup();
  }
});

// ---------- teardown ----------

test('dispose: every timer of the composer ends', async () => {
  const { t, panel, entry } = await open();
  try {
    assert.ok(entry.composer.timer, 'the clock timer runs while the tab is visible');
    panel.hide();
    assert.equal(entry.composer.timer, undefined, 'a hidden tab stops it');
    panel.show();
    assert.ok(entry.composer.timer);
  } finally {
    t.cleanup();
  }
  assert.equal(t.panels.composer.tracker, undefined);
  assert.equal(entry.composer.timer, undefined);
});
