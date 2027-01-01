'use strict';
// The host side of the composer against the fake editor and a fake input channel: what the footer is told, what each `composer.*` message
// does (send, stop, mode, model, attach, paste, mention, menu rows), the refusals, and teardown. No terminal, no CLI, no real ~/.claude.
const test = require('node:test');
const assert = require('node:assert/strict');
const { NOTES: BOX_NOTE } = require('../../src/core/prompt-box');
const { MODES } = require('../../src/core/composer-protocol');
const { InputChannel } = require('../../src/core/input-channel');
const inputFrames = require('../../src/core/input-frames');
const fs = require('fs');
const path = require('path');

const { waitFor } = require('./harness');
const { cleanup, tempDir } = require('../core/helpers');
const { Transcript } = require('../core/transcript-fixture');
const { setup, sid, DOCS } = require('./panel-fixture');

test.after(cleanup);

const flush = () => new Promise((resolve) => setImmediate(resolve));
const NOW = Date.now();
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);

/** An input channel on fakes: records every call, answers from `state`. */
function makeInput() {
  const calls = { send: [], stop: [], retry: [], press: [], reveal: [], addDir: [], sendNow: [], takeBack: [], poll: 0 };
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
    send: async (sessionId, text, options) => { calls.send.push([sessionId, text, options && options.clientId]); if (state.sendDelay) await new Promise((r) => setTimeout(r, state.sendDelay)); return state.sendResult; },
    stop: async (sessionId) => { calls.stop.push(sessionId); return state.stopResult; },
    retry: async (clientId) => { calls.retry.push(clientId); return state.retryResult; },
    pressMode: async (sessionId) => { calls.press.push(sessionId); if (state.pressDelay) await new Promise((r) => setTimeout(r, state.pressDelay)); return state.pressResult; },
    reveal: async (sessionId) => { calls.reveal.push(sessionId); return 'shown'; },
    sendNow: async (sessionId) => { calls.sendNow.push(sessionId); return state.sendNowResult || { status: 'sent' }; },
    takeBack: async (sessionId) => { calls.takeBack.push(sessionId); return state.takeBackResult || { status: 'nothing' }; },
    addDir: async (sessionId, folder) => { calls.addDir.push([sessionId, folder]); return state.addDirResult || { status: 'sent' }; },
    poll: async () => { calls.poll += 1; },
    // The channel's walk and hold (input-channel.js), reduced to what the composer asks; `onChannel` below has the real one.
    exclusive: async (sessionId, task) => task({ cancelled: false }),
    holdBack: (sessionId) => { state.heldBack = sessionId; },
    letGo: (sessionId) => { if (state.heldBack === sessionId) state.heldBack = undefined; },
    isHeldBack: (sessionId) => state.heldBack === sessionId,
  };
  return input;
}

const reply = (extra = {}) => ({ type: 'assistant', timestamp: new Date(NOW - 60000).toISOString(), effort: 'high', message: { model: 'claude-haiku-5-5', usage: { input_tokens: 5, cache_read_input_tokens: 120000, cache_creation: { ephemeral_1h_input_tokens: 10 } } }, ...extra });
const notices = (panel) => panel.got('composer.notice').map((m) => m.text);

async function open(options = {}) {
  const input = options.input || makeInput();
  const t = setup({ input, ...options.setup });
  const panel = await t.open(1);
  const entry = t.panels.entries.get(sid(1));
  // A read slower than 100 ms posts a state without the facts first (audit N1): the facts are there once the composer holds them.
  await waitFor(() => panel.got('composer.session').length > 0 && entry.composer.facts, 'the footer facts');
  return { t, input, panel, entry };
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

test('a mode picked on a footer the page kept, before the first reading has answered, waits for it: it is not "no live session"', async () => {
  const input = makeInput();
  input.state.records = [{ type: 'permission-mode', permissionMode: 'default' }, reply()];
  let answer;
  const row = new Promise((resolve) => { answer = () => resolve(input.state.row); });
  input.agentRow = () => row;
  const t = setup({ input });
  try {
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'composer.mode', mode: 'acceptEdits' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual([input.calls.press.length, notices(panel)], [0, []], 'nothing is decided yet');
    answer();
    await waitFor(() => input.calls.press.length === 1, 'the press');
    assert.deepEqual(notices(panel), ['Mode change sent. It shows here after your next message']);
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
    assert.deepEqual([facts.mode, facts.model, facts.effort, facts.tokens], ['acceptEdits', 'Haiku 5.5', 'high', { used: 120015, limit: 200000 }]);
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

test('a working session keeps the clock and the menu offers Compact as queued', async () => {
  const input = makeInput();
  input.state.records = [reply()];
  input.state.row.row.state = 'working';
  input.state.row.state = 'working';
  const { t, panel } = await open({ input });
  try {
    const facts = panel.got('composer.session')[0];
    assert.deepEqual([facts.working, facts.clock.visible], [true, true]);
    await waitFor(() => panel.got('composer.commands').length > 0, 'the command list');
    const compact = panel.got('composer.menu').at(-1).sections.flatMap((s) => s.rows).find((r) => r.id === 'compact');
    assert.deepEqual([compact.state, compact.hint], ['enabled', 'Queued: runs when the turn ends']);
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
    assert.deepEqual(p.got('input.refused').at(-1), { v: 1, type: 'input.refused', clientId: 'c1', reason: 'noLive' });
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
    assert.equal(panel.got('composer.menu')[0].version, 'v9.0.0', 'the version line is the CLI version of the session');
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

test('send: over a draft in the CLI\'s box the text comes back with the reason; a box that could not be read is said once the message is out', async () => {
  const { t, panel, input } = await open();
  try {
    input.state.sendResult = { status: 'refused', reason: 'draft' };
    panel.send({ v: 1, type: 'composer.send', text: 'continue', clientId: 'c1', attachments: [] });
    await waitFor(() => panel.got('input.refused').length > 0, 'the refusal');
    assert.deepEqual(panel.got('input.refused').map((m) => [m.clientId, m.reason]), [['c1', 'draft']]);
    assert.deepEqual(notices(panel).filter(Boolean), [BOX_NOTE.draft]);
    input.state.sendResult = { status: 'sent', boxUnread: true };
    panel.send({ v: 1, type: 'composer.send', text: 'hi', clientId: 'c2', attachments: [] });
    await waitFor(() => notices(panel).includes(BOX_NOTE.unread), 'the note');
    assert.equal(panel.got('input.refused').length, 1);
  } finally {
    t.cleanup();
  }
});

test('send: a refusal (waiting) gives the text back to the box with no Not sent bubble; a channel failure keeps its bubble and its Retry', async () => {
  const { t, panel, input } = await open();
  try {
    input.state.sendResult = { status: 'refused', reason: 'waiting' };
    panel.send({ v: 1, type: 'composer.send', text: 'continue', clientId: 'c1', attachments: [] });
    await waitFor(() => panel.got('input.refused').length > 0, 'the refusal');
    assert.deepEqual(panel.got('input.refused').map((m) => [m.clientId, m.reason]), [['c1', 'waiting']]);
    assert.equal(panel.got('input.delivery').length, 0);
    input.state.sendResult = { status: 'failed' };
    panel.send({ v: 1, type: 'composer.send', text: 'hi', clientId: 'c3', attachments: [] });
    await waitFor(() => notices(panel).some((n) => n === 'The message could not be sent'), 'a note');
    assert.ok(!panel.got('input.delivery').some((m) => m.clientId === 'c3'), 'a failed write is reported by the channel, not twice');
    assert.ok(!panel.got('input.refused').some((m) => m.clientId === 'c3'), 'a channel failure keeps its bubble and its Retry');
  } finally {
    t.cleanup();
  }
});

test('send: /btw never reaches the session; it raises the side-question event, which the popup handles (test/vscode/panel-sq.test.js)', async () => {
  const { t, panel, input } = await open();
  try {
    t.panels.sideQuestions.runner = async () => JSON.stringify({ result: 'ok', is_error: false });
    panel.send({ v: 1, type: 'composer.send', text: '/btw why that file?', clientId: 'c1', attachments: [] });
    await waitFor(() => t.events.some((e) => e.type === 'composer.sideQuestion'), 'the event');
    assert.deepEqual(t.events.find((e) => e.type === 'composer.sideQuestion'), { type: 'composer.sideQuestion', sessionId: sid(1), text: 'why that file?' });
    assert.equal(input.calls.send.length, 0);
    assert.deepEqual(notices(panel), [], 'the popup handles it: no "coming soon" note');
    await waitFor(() => panel.got('sq.state').some((m) => m.items.length === 1), 'the answer');
  } finally {
    t.cleanup();
  }
});

test('an unknown mode and a path in a payload are dropped by the protocol before any handler', async () => {
  const { t, panel, input } = await open();
  try {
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

test('a rebuilt page gets only the messages that are still waiting: the channel matches them with the transcript first', async () => {
  const { t, panel, input, entry } = await open();
  try {
    input.state.sendResult = { status: 'queued' };
    panel.send({ v: 1, type: 'composer.send', text: 'delivered meanwhile', clientId: 'old1', attachments: [] });
    panel.send({ v: 1, type: 'composer.send', text: 'still queued', clientId: 'new1', attachments: [] });
    await waitFor(() => input.calls.send.length === 2, 'both sends');
    input.state.tracking = true;
    input.poll = async () => { input.calls.poll += 1; t.panels.composer.onDelivery(sid(1), 'old1', 'sent'); };
    await t.panels.composer.onReady(entry);
    const last = panel.got('input.pending').at(-1);
    assert.deepEqual(last.items.map((i) => i.clientId), ['new1']);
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

test('an Unrecorded command reaches its page and leaves the waiting list like a Sent one: a rebuilt page does not draw it again', async () => {
  const { t, panel, input, entry } = await open();
  try {
    input.state.sendResult = { status: 'queued' };
    panel.send({ v: 1, type: 'composer.send', text: '/rename familiar-vscode-paste', clientId: 'r1', attachments: [] });
    await waitFor(() => input.calls.send.length === 1, 'the send');
    await waitFor(() => entry.composer.pending.has('r1'), 'the waiting bubble');
    t.panels.composer.onDelivery(sid(1), 'r1', 'unrecorded');
    await flush();
    assert.deepEqual(panel.got('input.delivery').map((m) => [m.clientId, m.state]).at(-1), ['r1', 'unrecorded']);
    assert.equal(entry.composer.pending.has('r1'), false);
    await t.panels.composer.onReady(entry);
    assert.deepEqual(panel.got('input.pending').at(-1).items, []);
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

test('a second stop while one is under way joins it: one call to the channel, one note', async () => {
  const { t, panel, input } = await open();
  try {
    let release;
    input.stop = (sessionId) => {
      input.calls.stop.push(sessionId);
      return new Promise((resolve) => { release = () => resolve('unconfirmed'); });
    };
    panel.send({ v: 1, type: 'composer.stop' });
    await waitFor(() => input.calls.stop.length > 0, 'the stop');
    panel.send({ v: 1, type: 'composer.stop' });
    panel.send({ v: 1, type: 'composer.stop' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(input.calls.stop.length, 1, 'the presses joined the stop under way');
    release();
    await waitFor(() => notices(panel).length > 0, 'a note');
    assert.deepEqual(notices(panel), ['Stop was not confirmed. Try again']);
    panel.send({ v: 1, type: 'composer.stop' });
    await waitFor(() => input.calls.stop.length === 2, 'a later press stops again');
  } finally {
    t.cleanup();
  }
});

test('a stop without an input channel says so instead of doing nothing', async () => {
  const { t, panel, input } = await open();
  try {
    delete input.send;
    panel.send({ v: 1, type: 'composer.stop' });
    await waitFor(() => notices(panel).length > 0, 'a note');
    assert.deepEqual(notices(panel), ['No live session to send to']);
    assert.equal(input.calls.stop.length, 0);
  } finally {
    t.cleanup();
  }
});

const prompt = (mode, at) => ({ type: 'user', timestamp: new Date(at).toISOString(), permissionMode: mode, message: { content: 'hi' } });
const modeOf = (panel) => panel.got('composer.session').at(-1);
const BYPASS = 'bypassPermissions';
/** A mode click from the page; `answer` is what the user does if the host asks (the label of its button, or nothing). */
const mode = (t, panel, target, { answer, extra = {} } = {}) => {
  if (answer) t.fake.state.answers.push(answer);
  panel.send({ v: 1, type: 'composer.mode', mode: target, ...extra });
};
const PRESS = 'familiar.panel.modePress';
const questions = (t) => t.fake.state.messages.filter((m) => /Switch this session/.test(m.message));

/** A session whose records name `current` last, after a turn that ran in each of `before` (Bypass among them offers Bypass again). */
const inMode = (current, ...before) => {
  const input = makeInput();
  input.state.records = [...before, current].map((permissionMode) => ({ type: 'permission-mode', permissionMode }));
  return input;
};

/** A session whose screen can be read (Linux, macOS): it shows `start`, and each press cycles it in the CLI's order. */
const onScreen = (start) => {
  const input = inMode(start);
  input.state.screen = start;
  input.modeScreenSupported = () => true;
  input.screenMode = async () => input.state.screen;
  input.pressMode = async (sessionId) => {
    input.calls.press.push(sessionId);
    if (input.state.pressResult === 'sent') input.state.screen = MODES[(MODES.indexOf(input.state.screen) + 1) % MODES.length];
    return input.state.pressResult;
  };
  return input;
};

/** Sets the fake job working, as the next reading of `claude agents` sees it. */
const working = (input) => {
  input.state.row.row.state = 'working';
  input.state.row.state = 'working';
};

test('mode: a step that cannot end in Bypass is pressed at once with no question; one press, then the mode is unknown until a prompt shows it', async () => {
  const input = inMode('default');
  const { t, panel } = await open({ input });
  try {
    assert.deepEqual([modeOf(panel).mode, modeOf(panel).modeNext], ['default', 'acceptEdits']);
    mode(t, panel, 'acceptEdits');
    await waitFor(() => input.calls.press.length === 1, 'the press');
    await waitFor(() => modeOf(panel).modePending, 'the unknown mode');
    assert.deepEqual([modeOf(panel).mode, modeOf(panel).modeNext], [null, null]);
    mode(t, panel, 'plan');
    mode(t, panel, 'acceptEdits');
    await waitFor(() => notices(panel).length === 3, 'two refusals');
    assert.equal(notices(panel)[1], 'The mode is not known yet. Send a message and it shows here');
    assert.equal(input.calls.press.length, 1, 'no second press from a stale reading');
    assert.equal(questions(t).length, 0);
    input.state.records.push(prompt('acceptEdits', Date.now() + 1000));
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)));
    assert.deepEqual([modeOf(panel).mode, modeOf(panel).modePending, modeOf(panel).modeNext], ['acceptEdits', false, 'plan']);
    assert.equal(t.context.globalState.get(PRESS)[sid(1)], undefined, 'a prompt that shows the mode ends the lock');
  } finally {
    t.cleanup();
  }
});

for (const [from, before, target] of [['acceptEdits', [], 'plan'], ['auto', [], 'default'], [BYPASS, [], 'auto'], ['default', [BYPASS], 'acceptEdits']]) {
  test(`mode: the blind step from ${from} to ${target} asks nothing${before.length ? ', also in a session that ran in Bypass' : ''}`, async () => {
    const input = inMode(from, ...before);
    const { t, panel } = await open({ input });
    try {
      mode(t, panel, target);
      await waitFor(() => input.calls.press.length === 1, 'the press');
      assert.equal(questions(t).length, 0);
    } finally {
      t.cleanup();
    }
  });
}

for (const from of MODES) {
  for (const target of MODES.filter((m) => m !== from && m !== BYPASS)) {
    test(`mode: where the screen is read, ${from} to ${target} is walked at once with no question`, async () => {
      const input = onScreen(from);
      const { t, panel } = await open({ input });
      try {
        mode(t, panel, target);
        await waitFor(() => input.state.screen === target, 'the walk');
        await waitFor(() => modeOf(panel).mode === target, 'the footer');
        assert.equal(input.calls.press.length, (MODES.indexOf(target) - MODES.indexOf(from) + MODES.length) % MODES.length);
        assert.equal(questions(t).length, 0);
      } finally {
        t.cleanup();
      }
    });
  }
}

/** The two ways a switch reaches Bypass: a walk the screen confirms, and one blind step out of Plan. */
const onScreenWithBypass = () => {
  const input = onScreen('default');
  input.state.records.unshift({ type: 'permission-mode', permissionMode: BYPASS });
  return input;
};
const TO_BYPASS = [['where the screen is read', onScreenWithBypass, 3], ['as the one blind step out of Plan', () => inMode('plan', BYPASS), 1]];

for (const [what, session, presses] of TO_BYPASS) {
  test(`mode: Bypass ${what} is asked by the host in a notification; yes presses`, async () => {
    const input = session();
    const { t, panel } = await open({ input });
    try {
      mode(t, panel, BYPASS, { answer: 'Switch' });
      await waitFor(() => input.calls.press.length === presses, 'the presses');
      const [asked, ...more] = questions(t);
      assert.equal(more.length, 0);
      assert.equal(asked.message, 'Switch this session to Bypass? Runs every tool without asking. No approval cards appear.');
      assert.deepEqual([asked.modal, asked.level, asked.items], [false, 'warning', ['Switch']]);
    } finally {
      t.cleanup();
    }
  });

  test(`mode: Bypass ${what} presses nothing on a closed question or a forged confirmed:true`, async () => {
    const input = session();
    const { t, panel } = await open({ input });
    try {
      mode(t, panel, BYPASS, { extra: { confirmed: true } });
      await waitFor(() => questions(t).length === 1, 'the question: the flag from the page is not an answer');
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(input.calls.press.length, 0);
      assert.equal(t.context.globalState.get(PRESS), undefined, 'no lock is left behind');
      mode(t, panel, BYPASS, { answer: 'Switch' });
      await waitFor(() => input.calls.press.length === presses, 'the real answer is still taken');
    } finally {
      t.cleanup();
    }
  });

  test(`mode: Bypass ${what} presses nothing when nobody answers in time; a second click while it stands asks nothing more`, async () => {
    const input = session();
    const { t, panel } = await open({ input });
    const window = require('vscode').window;
    const show = window.showWarningMessage;
    const armed = t.life.setTimeout.bind(t.life);
    const { CONFIRM_TIMEOUT_MS } = require('../../src/vscode/notify');
    let asked = 0;
    let expire;
    window.showWarningMessage = () => { asked += 1; return new Promise(() => {}); };
    // The 60 s of the question are ended by hand: its timer is kept, not awaited.
    t.life.setTimeout = (fn, ms) => {
      if (ms === CONFIRM_TIMEOUT_MS) expire = fn;
      return armed(fn, ms);
    };
    try {
      mode(t, panel, BYPASS);
      await waitFor(() => asked === 1 && expire, 'the question');
      mode(t, panel, BYPASS);
      await waitFor(() => notices(panel).includes('A mode change is in progress'), 'the second click is refused');
      assert.equal(asked, 1);
      expire();
      // The claim is free again: the same click asks anew.
      await waitFor(async () => {
        mode(t, panel, BYPASS);
        await flush();
        return asked === 2;
      }, 'a later click asks again');
      assert.equal(input.calls.press.length, 0, 'no answer is no');
    } finally {
      window.showWarningMessage = show;
      t.cleanup();
    }
  });
}

test('mode: the blind step out of Plan asks even where it does not aim at Bypass, and says the next mode may be Bypass', async () => {
  const input = inMode('plan');
  const { t, panel } = await open({ input });
  try {
    assert.deepEqual([modeOf(panel).modeNext, modeOf(panel).modes.includes(BYPASS)], ['auto', false]);
    mode(t, panel, 'auto');
    await waitFor(() => questions(t).length === 1, 'the question');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(input.calls.press.length, 0);
    assert.equal(questions(t)[0].message, 'Switch this session to Auto? The next mode may be Bypass, which runs every tool without asking. No approval cards appear.');
    mode(t, panel, 'auto', { answer: 'Switch' });
    await waitFor(() => input.calls.press.length === 1, 'the press');
  } finally {
    t.cleanup();
  }
});

for (const [what, session] of [['where the screen is read', () => onScreen('default')], ['as a blind step', () => inMode('default')]]) {
  test(`mode: three clicks that arrive together press once ${what}`, async () => {
    const input = session();
    const { t, panel } = await open({ input });
    try {
      for (let i = 0; i < 3; i += 1) panel.send({ v: 1, type: 'composer.mode', mode: 'acceptEdits' });
      await waitFor(() => notices(panel).filter((n) => n === 'A mode change is in progress').length === 2, 'two refused');
      await waitFor(() => input.calls.press.length === 1 && modeOf(panel).mode !== 'default', 'the one press');
      assert.equal(input.calls.press.length, 1);
      assert.equal(questions(t).length, 0);
    } finally {
      t.cleanup();
    }
  });
}

/** A readable session whose tab looks for the end of a turn every 20 ms. */
async function openWalking(start) {
  const input = onScreen(start);
  const opened = await open({ input });
  return { input, ...opened };
}
const idle = (input) => {
  input.state.row.row.state = 'done';
  input.state.row.state = 'done';
};
/** The turn ends, and the listing that says so reaches the panels (panel.js `sync`). */
const turnEnds = (t, input) => {
  idle(input);
  t.panels.composer.onListing();
};
const afterTurn = (panel) => modeOf(panel).modeAfterTurn;
const pause = () => new Promise((resolve) => setTimeout(resolve, 150));
const STRAY = 'The session may now be in Bypass. Pick a mode again; messages wait until you do';
const warnings = (t) => t.fake.state.messages.filter((m) => m.level === 'warning').map((m) => m.message);

test('mode: while a turn runs a switch that passes a looser mode waits for its end: nothing is pressed, the button names it, then it is made', async () => {
  const { input, t, panel } = await openWalking('acceptEdits');
  try {
    assert.equal(modeOf(panel).working, false, 'the footer has not read that the turn started');
    working(input);
    mode(t, panel, 'default');
    await waitFor(() => afterTurn(panel) === 'default', 'the held switch on the button');
    await pause();
    assert.equal(input.calls.press.length, 0);
    assert.deepEqual(notices(panel), []);
    turnEnds(t, input);
    await waitFor(() => input.state.screen === 'default', 'the walk after the turn');
    await waitFor(() => modeOf(panel).mode === 'default' && !afterTurn(panel), 'the footer');
    assert.equal(input.calls.press.length, 4);
    assert.deepEqual(warnings(t), []);
  } finally {
    t.cleanup();
  }
});

test('mode: a switch that passes nothing looser is made while the turn runs', async () => {
  const { input, t, panel } = await openWalking('acceptEdits');
  try {
    working(input);
    mode(t, panel, 'plan');
    await waitFor(() => input.state.screen === 'plan', 'the walk');
    assert.equal(input.calls.press.length, 1);
    assert.ok(!afterTurn(panel));
  } finally {
    t.cleanup();
  }
});

test('mode: a second pick replaces the switch that waits, and the current mode takes it back so that the turn\'s end presses nothing', async () => {
  const { input, t, panel } = await openWalking('acceptEdits');
  try {
    working(input);
    mode(t, panel, 'default');
    await waitFor(() => afterTurn(panel) === 'default', 'the first pick');
    mode(t, panel, 'auto');
    await waitFor(() => afterTurn(panel) === 'auto', 'the second pick');
    mode(t, panel, 'acceptEdits');
    await waitFor(() => !afterTurn(panel), 'taken back');
    turnEnds(t, input);
    await pause();
    assert.equal(input.calls.press.length, 0);
    assert.equal(input.state.screen, 'acceptEdits');
  } finally {
    t.cleanup();
  }
});

/**
 * `onScreen` with the real input channel behind everything that writes, on a fake terminal. `log` holds what reached the session, in order:
 * `press`, or `"<text>" in <mode>`. `deaf` presses change nothing, as a lost key does.
 */
function onChannel(start) {
  const input = onScreen(start);
  const log = [];
  const deaf = { on: false };
  let paste = '';
  const write = (bytes) => {
    if (bytes === inputFrames.KEYS.cycleMode) {
      log.push('press');
      if (!deaf.on) input.state.screen = MODES[(MODES.indexOf(input.state.screen) + 1) % MODES.length];
      return;
    }
    paste += bytes;
    const done = /\[200~([\s\S]*)\u001b\[201~\r$/.exec(paste);
    if (!done) return;
    paste = '';
    log.push(`"${done[1]}" in ${input.state.screen}`);
    input.state.records.push({ type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: done[1] } }, reply({ timestamp: new Date().toISOString() }));
  };
  const channel = new InputChannel({
    openTerminal: async () => ({ write, show: () => {}, hide: () => {}, dispose: () => {}, isClosed: () => false, ready: Promise.resolve() }),
    probe: async () => input.state.records,
    agentRow: async () => input.state.row,
  });
  Object.assign(input, {
    send: (sessionId, text, options) => channel.send(sessionId, text, options),
    retry: (clientId) => channel.retry(clientId),
    pressMode: (sessionId, wanted) => channel.pressMode(sessionId, wanted),
    exclusive: (sessionId, task, maxMs) => channel.exclusive(sessionId, task, maxMs),
    holdBack: (sessionId) => channel.holdBack(sessionId),
    letGo: (sessionId) => channel.letGo(sessionId),
    isHeldBack: (sessionId) => channel.isHeldBack(sessionId),
    turnStarting: (sessionId) => channel.turnStarting(sessionId),
    beforeSend: (run) => { channel.beforeSend = run; },
  });
  return { input, channel, log, deaf };
}

async function openOnChannel(start) {
  const on = onChannel(start);
  return { ...on, ...(await open({ input: on.input })) };
}

const say = (panel, text, extra = {}) => panel.send({ v: 1, type: 'composer.send', text, clientId: `c-${text}`, attachments: [], ...extra });
const queuedItems = (panel) => (panel.got('queue.items').at(-1) || { items: [] }).items.map((item) => item.text);

test('mode: at the end of a turn the waiting switch is made first, then the queued message is sent, and nothing in between', async () => {
  const { input, channel, log, t, panel } = await openOnChannel('acceptEdits');
  try {
    working(input);
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)));
    say(panel, 'next', { queue: true });
    await waitFor(() => queuedItems(panel).length === 1, 'the queued message');
    mode(t, panel, 'default');
    await waitFor(() => afterTurn(panel) === 'default', 'the held switch');
    // The queue's own poll sees the turn end; no listing reaches the panels here.
    idle(input);
    await waitFor(() => log.length === 5, 'the walk and the message');
    assert.deepEqual(log, ['press', 'press', 'press', 'press', '"next" in default']);
  } finally {
    t.cleanup();
    channel.dispose();
  }
});

test('mode: a message sent while the walk runs is written after its last press', async () => {
  const { channel, log, t, panel } = await openOnChannel('acceptEdits');
  try {
    mode(t, panel, 'default');
    await waitFor(() => log.length === 1, 'the first press');
    say(panel, 'now');
    await waitFor(() => log.length === 5, 'the walk and the message');
    assert.deepEqual(log, ['press', 'press', 'press', 'press', '"now" in default']);
  } finally {
    t.cleanup();
    channel.dispose();
  }
});

test('mode: a message sent with a switch waiting and the turn over goes after the switch', async () => {
  const { input, channel, log, t, panel } = await openOnChannel('acceptEdits');
  try {
    working(input);
    mode(t, panel, 'default');
    await waitFor(() => afterTurn(panel) === 'default', 'the held switch');
    idle(input);
    say(panel, 'then');
    await waitFor(() => log.length === 5, 'the walk and the message');
    assert.deepEqual(log, ['press', 'press', 'press', 'press', '"then" in default']);
  } finally {
    t.cleanup();
    channel.dispose();
  }
});

test('mode: a walk that fails in a looser mode holds what is queued and sent until a pick reaches its mode', async () => {
  const { input, channel, log, deaf, t, panel } = await openOnChannel('plan');
  try {
    // The first press enters Bypass, and no later one does anything.
    const write = input.pressMode;
    input.pressMode = async (...args) => {
      const result = await write(...args);
      deaf.on = true;
      return result;
    };
    mode(t, panel, 'default');
    await waitFor(() => warnings(t).includes(STRAY), 'the warning');
    input.pressMode = write;
    const pressed = log.length;
    say(panel, 'held');
    await waitFor(() => queuedItems(panel).includes('held'), 'the held message');
    say(panel, 'forced', { now: true });
    await waitFor(() => notices(panel).includes('The mode of the session is not known. Pick a mode again; messages wait until you do'), 'the refusal');
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal(log.length, pressed, 'nothing was written into the session');
    assert.equal(modeOf(panel).messagesHeld, true);
    deaf.on = false;
    mode(t, panel, 'default');
    await waitFor(() => log.includes('"held" in default'), 'the message after the pick');
    assert.equal(modeOf(panel).messagesHeld, false);
  } finally {
    t.cleanup();
    channel.dispose();
  }
});

test('mode: picking Bypass in a session that may stand in it asks first, and only then are messages sent again', async () => {
  const { input, t, panel } = await openWalking('plan');
  const press = input.pressMode;
  input.pressMode = async (sessionId) => (input.state.screen === BYPASS ? 'waiting' : press(sessionId));
  try {
    mode(t, panel, 'default');
    await waitFor(() => warnings(t).includes(STRAY), 'the warning');
    mode(t, panel, BYPASS);
    await waitFor(() => questions(t).length === 1, 'the question');
    await pause();
    assert.equal(input.state.heldBack, sid(1), 'no answer, still held');
    mode(t, panel, BYPASS, { answer: 'Switch' });
    await waitFor(() => input.state.heldBack === undefined, 'released');
  } finally {
    t.cleanup();
  }
});

for (const [what, end] of [
  ['a listing shows that the session has ended', (t) => t.panels.composer.onListing()],
  ['the current mode is picked', async (t, panel) => {
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)));
    assert.equal(modeOf(panel).live, false);
    mode(t, panel, 'acceptEdits');
  }],
]) {
  test(`mode: a waiting switch is dropped when ${what}, and the session that comes back is not switched`, async () => {
    const { input, t, panel } = await openWalking('acceptEdits');
    const listed = input.agentRow;
    try {
      working(input);
      mode(t, panel, 'default');
      await waitFor(() => afterTurn(panel) === 'default', 'the held switch');
      input.agentRow = async () => undefined;
      await end(t, panel);
      await waitFor(() => !afterTurn(panel), 'dropped');
      input.agentRow = listed;
      turnEnds(t, input);
      await pause();
      assert.equal(input.calls.press.length, 0);
    } finally {
      t.cleanup();
    }
  });
}

test('mode: an ended session is said, once, and no listing asks again; a listing that failed drops nothing', async () => {
  const { input, t, panel } = await openWalking('acceptEdits');
  try {
    working(input);
    mode(t, panel, 'default');
    await waitFor(() => afterTurn(panel) === 'default', 'the held switch');
    input.agentRow = async () => { throw new Error('agents failed'); };
    t.panels.composer.onListing();
    await pause();
    assert.equal(afterTurn(panel), 'default', 'a failed listing says nothing');
    let asked = 0;
    input.agentRow = async () => { asked += 1; return undefined; };
    t.panels.composer.onListing();
    await waitFor(() => !afterTurn(panel), 'dropped');
    assert.deepEqual(warnings(t), ['The switch to Ask first was not made: the session has ended']);
    await pause();
    const after = asked;
    t.panels.composer.onListing();
    await pause();
    assert.equal(asked, after);
  } finally {
    t.cleanup();
  }
});

/** A session held elsewhere once the turn is over: `answer()` ends the question `applyWaiting` asks about it. */
const holderAsked = (input) => {
  const asked = {};
  input.holder = (sessionId, options) => (options ? Promise.resolve(null) : new Promise((resolve) => { asked.answer = resolve; }));
  return asked;
};

test('mode: a waiting switch dropped because the session is open elsewhere is said, also for a hidden tab', async () => {
  const { input, t, panel } = await openWalking('acceptEdits');
  try {
    working(input);
    mode(t, panel, 'default');
    await waitFor(() => afterTurn(panel) === 'default', 'the held switch');
    const asked = holderAsked(input);
    t.panels.entries.get(sid(1)).ready = false;
    turnEnds(t, input);
    await waitFor(() => asked.answer, 'the question');
    asked.answer('a terminal');
    await waitFor(() => warnings(t).includes('The switch to Ask first was not made: the session is open elsewhere'), 'the warning');
    assert.equal(input.calls.press.length, 0);
  } finally {
    t.cleanup();
  }
});

test('mode: a newer pick made while the session is asked about its holder is not overridden', async () => {
  const { input, t, panel } = await openWalking('acceptEdits');
  try {
    working(input);
    mode(t, panel, 'default');
    await waitFor(() => afterTurn(panel) === 'default', 'the held switch');
    const asked = holderAsked(input);
    turnEnds(t, input);
    await waitFor(() => asked.answer, 'the question');
    mode(t, panel, 'plan');
    await waitFor(() => input.state.screen === 'plan', 'the newer pick');
    asked.answer(null);
    await pause();
    assert.deepEqual([input.state.screen, input.calls.press.length], ['plan', 1]);
  } finally {
    t.cleanup();
  }
});

test('mode: agents that run on after the turn keep the switch waiting, and the footer and the queue say so', async () => {
  const { input, channel, log, t, panel } = await openOnChannel('acceptEdits');
  try {
    working(input);
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)));
    say(panel, 'later', { queue: true });
    mode(t, panel, 'default');
    await waitFor(() => afterTurn(panel) === 'default', 'the held switch');
    // The turn ends; agents go on.
    input.state.row.row.state = 'done';
    input.state.row.row.status = 'busy';
    t.panels.composer.onListing();
    await waitFor(() => modeOf(panel).modeAfterBackground === true, 'what it waits for');
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.deepEqual(log, [], 'neither the switch nor the queued message');
    input.state.row.row.status = 'idle';
    t.panels.composer.onListing();
    await waitFor(() => log.length === 5, 'the walk and the message');
    assert.equal(log[4], '"later" in default');
  } finally {
    t.cleanup();
    channel.dispose();
  }
});

for (const [what, spoil] of [
  ['the listing fails', (input) => { input.agentRow = async () => { throw new Error('agents failed'); }; }],
  ['the job is not listed', (input) => { input.agentRow = async () => undefined; }],
  ['the state is not one it knows', (input) => { input.state.row.state = 'stopped'; }],
  ['a permission prompt is open', (input) => { input.state.row.state = 'waiting'; input.state.row.waitingFor = 'permission prompt'; }],
]) {
  test(`mode: ${what} counts as a turn running: the switch waits and nothing is pressed`, async () => {
    const { input, t, panel } = await openWalking('acceptEdits');
    const listed = input.agentRow;
    try {
      // The footer read the session as idle and live; only the fresh look before the walk sees this.
      spoil(input);
      mode(t, panel, 'default');
      await waitFor(() => afterTurn(panel) === 'default', 'the held switch');
      await pause();
      assert.equal(input.calls.press.length, 0, 'and its end is not seen, so nothing is pressed later');
    } finally {
      input.agentRow = listed;
      t.cleanup();
    }
  });
}

test('mode: a session idle at its first message (listed blocked, status idle) is walked', async () => {
  const { input, t, panel } = await openWalking('acceptEdits');
  try {
    input.state.row.state = 'waiting';
    input.state.row.row.state = 'blocked';
    input.state.row.row.status = 'idle';
    mode(t, panel, 'default');
    await waitFor(() => input.state.screen === 'default', 'the walk');
  } finally {
    t.cleanup();
  }
});

test('mode: a turn that starts between two presses stops the walk before it enters a looser mode, and the switch waits', async () => {
  const { input, t, panel } = await openWalking('acceptEdits');
  const press = input.pressMode;
  input.pressMode = async (sessionId) => {
    const result = await press(sessionId);
    if (input.calls.press.length === 1) working(input);
    return result;
  };
  try {
    mode(t, panel, 'default');
    await waitFor(() => afterTurn(panel) === 'default', 'the held switch');
    assert.deepEqual([input.state.screen, input.calls.press.length], ['plan', 1], 'Bypass was not entered');
    turnEnds(t, input);
    await waitFor(() => input.state.screen === 'default', 'the rest of the walk after the turn');
  } finally {
    t.cleanup();
  }
});

test('mode: a closed tab takes the waiting switch with it', async () => {
  const { input, t, panel } = await openWalking('acceptEdits');
  try {
    working(input);
    mode(t, panel, 'default');
    await waitFor(() => afterTurn(panel) === 'default', 'the held switch');
    panel.dispose();
    turnEnds(t, input);
    await pause();
    assert.equal(input.calls.press.length, 0);
  } finally {
    t.cleanup();
  }
});

test('mode: a tab closed in the middle of a walk does not stop it in a looser mode', async () => {
  const { input, t, panel } = await openWalking('plan');
  const press = input.pressMode;
  input.pressMode = async (sessionId) => {
    const result = await press(sessionId);
    if (input.calls.press.length === 1) panel.dispose();
    return result;
  };
  try {
    mode(t, panel, 'default');
    await waitFor(() => input.state.screen === 'default', 'the whole walk');
    assert.equal(input.calls.press.length, 3);
    assert.deepEqual(warnings(t), []);
  } finally {
    t.cleanup();
  }
});

test('mode: a walk that a dialog stops in Bypass says that the session may be in it', async () => {
  const { input, t, panel } = await openWalking('plan');
  const press = input.pressMode;
  input.pressMode = async (sessionId) => (input.state.screen === BYPASS ? 'waiting' : press(sessionId));
  try {
    mode(t, panel, 'default');
    await waitFor(() => warnings(t).includes(STRAY), 'the warning');
    assert.equal(input.state.screen, BYPASS);
  } finally {
    t.cleanup();
  }
});

for (const [what, reads] of [['at once', 0], ['after the question about Bypass', 1]]) {
  test(`mode: a screen that says nothing ${what} gets no key, and no blind step is taken`, async () => {
    const { input, t, panel } = await openWalking('default');
    let left = reads;
    input.screenMode = async () => (left-- > 0 ? 'default' : undefined);
    try {
      mode(t, panel, reads ? BYPASS : 'acceptEdits', reads ? { answer: 'Switch' } : {});
      await waitFor(() => notices(panel).length === 1, 'a note');
      assert.equal(notices(panel)[0], 'The mode could not be read from the session. Try again');
      assert.equal(input.calls.press.length, 0);
      assert.equal(t.context.globalState.get(PRESS), undefined, 'no lock is left behind');
    } finally {
      t.cleanup();
    }
  });
}

test('mode: opening the menu reads the screen once and corrects the button and the check; nothing is pressed', async () => {
  const { input, t, panel } = await openWalking('default');
  let reads = 0;
  input.screenMode = async () => { reads += 1; return input.state.screen; };
  try {
    // Changed in the terminal, or by the CLI itself after a plan approval: no record says so yet.
    input.state.screen = 'plan';
    panel.send({ v: 1, type: 'composer.modeOpen' });
    await waitFor(() => modeOf(panel).mode === 'plan', 'the footer');
    assert.deepEqual([reads, input.calls.press.length, questions(t).length], [1, 0, 0]);
    input.state.screen = BYPASS;
    panel.send({ v: 1, type: 'composer.modeOpen' });
    await waitFor(() => modeOf(panel).mode === BYPASS && modeOf(panel).modes.includes(BYPASS), 'Bypass, offered from now on');
  } finally {
    t.cleanup();
  }
});

for (const [what, spoil] of [
  ['the screen says nothing', (input) => { input.screenMode = async () => undefined; }],
  ['the screen cannot be read here', (input) => { input.modeScreenSupported = () => false; input.screenMode = async () => 'plan'; }],
]) {
  test(`mode: opening the menu changes nothing when ${what}`, async () => {
    const { input, t, panel } = await openWalking('default');
    try {
      spoil(input);
      panel.send({ v: 1, type: 'composer.modeOpen' });
      await pause();
      assert.equal(modeOf(panel).mode, 'default');
      assert.equal(t.context.globalState.get(PRESS), undefined);
    } finally {
      t.cleanup();
    }
  });
}

test('mode: a hook of the user\'s that allowed a request in this mode is told; Familiar\'s own answer, a refusal and an older mode are not', async () => {
  const at = (ms) => new Date(Date.now() - ms).toISOString();
  const decision = (ms, over = {}) => ({ type: 'attachment', timestamp: at(ms), attachment: { type: 'hook_permission_decision', hookEvent: 'PermissionRequest', decision: 'allow', toolUseID: 'toolu_1', ...over } });
  const inDefault = { type: 'permission-mode', permissionMode: 'default', timestamp: at(60000) };
  const input = inMode('default');
  const { t, panel, entry } = await open({ input });
  const told = async (records, own = []) => {
    input.state.records = records;
    t.panels.composer.answerTimes = () => own;
    await t.panels.composer.refresh(entry);
    return modeOf(panel).hookAnswers;
  };
  try {
    assert.equal(await told([inDefault]), false);
    assert.equal(await told([inDefault, decision(5000)]), true);
    assert.equal(await told([inDefault, decision(5000, { decision: 'deny' })]), false);
    assert.equal(await told([inDefault, decision(5000, { hookEvent: 'PreToolUse' })]), false);
    assert.equal(await told([decision(90000), { ...inDefault, permissionMode: 'plan' }, inDefault]), false, 'written under another mode');
    assert.equal(await told([{ ...inDefault, permissionMode: 'plan' }, decision(5000)]), false, 'plan mode does not promise a question');
    assert.equal(await told([inDefault, decision(30000)], [Date.now() - 30200]), false, 'Familiar answered it');
    assert.equal(await told([inDefault, decision(30000)]), false, 'and it is remembered after a reload');
  } finally {
    t.cleanup();
  }
});

for (const [what, after, presses] of [['still the same mode: the step is pressed', 'plan', 1], ['another mode by then: nothing is pressed', 'default', 0]]) {
  test(`mode: the footer is read again while the question stands, ${what}`, async () => {
    const input = inMode('plan');
    const { t, panel, entry } = await open({ input });
    try {
      t.panels.composer.confirmMode = async () => {
        input.state.records = [{ type: 'permission-mode', permissionMode: after }];
        await t.panels.composer.refresh(entry);
        return true;
      };
      mode(t, panel, 'auto');
      await waitFor(() => input.calls.press.length === 1 || notices(panel).length === 1, 'the step or its refusal');
      assert.equal(input.calls.press.length, presses);
    } finally {
      t.cleanup();
    }
  });
}

test('mode: the lock is kept in the editor state, so a closed and reopened tab, a reload or another window cannot press a second time', async () => {
  const input = inMode('default');
  const { t, panel } = await open({ input });
  try {
    mode(t, panel, 'acceptEdits');
    await waitFor(() => input.calls.press.length === 1, 'the press');
    assert.ok(Number.isFinite(t.context.globalState.get(PRESS)[sid(1)]));
    panel.dispose();
    const again = await t.open(1);
    // Waited for by value: a state without the facts may come first.
    await waitFor(() => again.got('composer.session').at(-1)?.modePending === true, 'the new tab reads the lock: the mode is unknown');
    mode(t, again, 'acceptEdits');
    await waitFor(() => notices(again).length === 1, 'a refusal');
    assert.equal(input.calls.press.length, 1);
    t.context.globalState.update(PRESS, { [sid(1)]: Date.now() - 25 * 60 * 60 * 1000 });
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)));
    assert.equal(again.got('composer.session').at(-1).modePending, false, 'a press nobody answered for a day is forgotten');
  } finally {
    t.cleanup();
  }
});

test('mode: while the press is being written the page is already told a mode change is in progress (modePending), so the picker is held with its reason', async () => {
  const input = inMode('default');
  input.state.pressDelay = 300;
  const { t, panel } = await open({ input });
  try {
    mode(t, panel, 'acceptEdits');
    await waitFor(() => input.calls.press.length === 1, 'the press to start');
    await waitFor(() => modeOf(panel).modePending, 'the lock to reach the page before the press ended');
    assert.equal(modeOf(panel).modeNext, null, 'no second step can start');
  } finally {
    t.cleanup();
  }
});

test('mode: a prompt from before the press does not end the lock; the transcript reading older than the press leaves the mode unknown', async () => {
  const input = makeInput();
  input.state.records = [prompt('default', Date.now() - 60000)];
  const { t, panel } = await open({ input });
  try {
    mode(t, panel, 'acceptEdits');
    await waitFor(() => modeOf(panel).modePending, 'the unknown mode');
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)));
    assert.deepEqual([modeOf(panel).mode, modeOf(panel).modePending], [null, true]);
  } finally {
    t.cleanup();
  }
});

test('mode: an unknown mode presses nothing, and neither does a target that is not the next step or the current mode; no question is asked for them', async () => {
  const input = makeInput();
  const { t, panel } = await open({ input });
  try {
    mode(t, panel, 'acceptEdits');
    await waitFor(() => notices(panel).length === 1, 'a note');
    assert.equal(notices(panel)[0], 'The mode is not known yet, so it is not changed');
    input.state.records = [{ type: 'permission-mode', permissionMode: 'default' }];
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)));
    mode(t, panel, 'auto');
    mode(t, panel, BYPASS);
    mode(t, panel, 'default');
    await waitFor(() => notices(panel).length === 4, 'three notes');
    assert.deepEqual(notices(panel).slice(1), ['The mode changes one step at a time', 'The mode changes one step at a time', 'That is the current mode']);
    assert.equal(input.calls.press.length, 0);
    assert.equal(questions(t).length, 0);
  } finally {
    t.cleanup();
  }
});

test('mode: a failed press releases the lock, and a waiting session is not pressed', async () => {
  const input = inMode('default');
  const { t, panel } = await open({ input });
  try {
    input.state.pressResult = 'noLive';
    mode(t, panel, 'acceptEdits');
    await waitFor(() => notices(panel).length === 1, 'a note');
    assert.equal(t.context.globalState.get(PRESS)[sid(1)], undefined, 'the failed press released the lock');
    input.state.pressResult = 'waiting';
    mode(t, panel, 'acceptEdits');
    await waitFor(() => notices(panel).length === 2, 'the waiting note');
    assert.equal(notices(panel)[1], 'Answer the request first');
    assert.equal(t.context.globalState.get(PRESS)[sid(1)], undefined);
  } finally {
    t.cleanup();
  }
});

test('mode: a session that does not run is not pressed', async () => {
  const input = makeInput();
  input.state.row = undefined;
  const { t, panel } = await open({ input });
  try {
    mode(t, panel, 'acceptEdits');
    await waitFor(() => notices(panel).length === 1, 'a note');
    assert.equal(notices(panel)[0], 'No live session to send to');
    assert.equal(input.calls.press.length, 0);
  } finally {
    t.cleanup();
  }
});

test('mode: a session open elsewhere is not pressed, whatever the page sends', async () => {
  const input = onScreen('default');
  const { t, panel, entry } = await open({ input });
  try {
    const composer = entry.composer;
    composer.facts = { ...composer.facts, readOnly: true, holder: 'a terminal' };
    mode(t, panel, 'acceptEdits');
    await waitFor(() => notices(panel).length === 1, 'a note');
    assert.equal(notices(panel)[0], 'Open in a terminal. You can read it here.');
    assert.equal(input.calls.press.length, 0);
  } finally {
    t.cleanup();
  }
});

test('model, effort and ultracode are the CLI\'s own commands, typed visibly through the channel; a catalogue id or default only; a refusal says so', async () => {
  const { t, panel, input } = await open();
  try {
    panel.send({ v: 1, type: 'composer.model', model: 'claude-sonnet-5-6' });
    panel.send({ v: 1, type: 'composer.model', model: 'default' });
    panel.send({ v: 1, type: 'composer.effort', effort: 'high' });
    panel.send({ v: 1, type: 'composer.ultracode', on: true });
    panel.send({ v: 1, type: 'composer.ultracode', on: false });
    await waitFor(() => input.calls.send.length === 5, 'all commands');
    assert.deepEqual(input.calls.send.map((c) => c[1]), ['/model claude-sonnet-5-6', '/model default', '/effort high', '/effort ultracode on', '/effort ultracode off']);
    // What the page names must be in the catalogue: an alias, a free argument or a flag-like text is refused with a note and nothing is typed.
    for (const bad of ['sonnet', 'claude-opus-9', 'claude-opus-5-6 --dangerously-skip-permissions', '../x', '']) panel.send({ v: 1, type: 'composer.model', model: bad });
    await waitFor(() => notices(panel).length === 5, 'a note for each');
    assert.equal(input.calls.send.length, 5);
    input.state.sendResult = { status: 'refused', reason: 'unknown' };
    panel.send({ v: 1, type: 'composer.model', model: 'claude-opus-5-6' });
    await waitFor(() => notices(panel).length === 6, 'a note');
  } finally {
    t.cleanup();
  }
});

test('compact: sent when the footer allows it; while a turn works it is queued as a visible item, never silently dropped', async () => {
  const { t, panel, input } = await open();
  try {
    panel.send({ v: 1, type: 'composer.compact' });
    await waitFor(() => input.calls.send.length === 1, 'compact');
    assert.equal(input.calls.send[0][1], '/compact');
    input.state.row.row.state = 'working';
    input.state.row.state = 'working';
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)));
    panel.send({ v: 1, type: 'composer.compact' });
    await waitFor(() => input.calls.send.length === 2, 'the queued compact');
    assert.equal(input.calls.send[1][1], '/compact');
    const pending = panel.got('input.pending').flatMap((m) => m.items).filter((i) => i.text === '/compact' && i.state === 'queued');
    assert.equal(pending.length, 1, 'the page was told to draw one queued item');
    assert.ok(input.calls.send[1][2] === pending[0].clientId, 'sent under the same client id, so its delivery follows the bubble');
  } finally {
    t.cleanup();
  }
});

test('menu rows: a command row sends its command; a handled event raises its event; host rows act; an unknown id does nothing', async () => {
  const { t, panel, input } = await open();
  try {
    panel.send({ v: 1, type: 'composer.command', id: 'styles' });
    await waitFor(() => input.calls.send.length === 1, 'the command');
    assert.equal(input.calls.send[0][1], '/output-style');
    panel.send({ v: 1, type: 'composer.command', id: 'agents' });
    await waitFor(() => t.events.some((e) => e.type === 'composer.menuAction'), 'the event');
    assert.deepEqual(t.events.find((e) => e.type === 'composer.menuAction'), { type: 'composer.menuAction', sessionId: sid(1), row: 'agents', event: 'agents', text: '' });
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

test('closing the panel keeps the files the host wrote: a sent message names them with @path and the session may read them again', async () => {
  const { t, panel, entry } = await open();
  try {
    panel.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: PNG.toString('base64') });
    await waitFor(() => panel.got('composer.attached').length === 1, 'the chip');
    const stored = entry.composer.attachments.paths([panel.got('composer.attached')[0].id])[0];
    panel.dispose();
    await flush();
    await flush();
    assert.ok(fs.existsSync(stored), 'the file is still there');
  } finally {
    t.cleanup();
  }
});

// ---------- mentions ----------

/** A session folder with `files`, and a composer of a session in it. The window's own folder is another one. */
async function mentionSetup(files, extra = {}) {
  const folder = tempDir('test-mention-');
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), '');
  }
  const input = makeInput();
  const t = setup({ input, ...extra });
  const panel = await t.open(1, { cwd: folder });
  const entry = t.panels.entries.get(sid(1));
  let seq = 0;
  const ask = async (query) => {
    const before = panel.got('composer.mentions').length;
    seq += 1;
    panel.send({ v: 1, type: 'composer.mention', seq, query });
    await waitFor(() => panel.got('composer.mentions').length > before, 'the answer');
    return panel.got('composer.mentions').at(-1);
  };
  return { t, panel, entry, folder, ask };
}

test('mention: only the session folder, as relative paths with a name and a folder; dot files are not first, nothing is empty', async () => {
  const { t, ask } = await mentionSetup(['.env', 'src/parser.js', 'docs/notes.md', 'README.md', 'node_modules/p/i.js']);
  try {
    t.fake.vscode.workspace.findFiles = async () => [t.fake.vscode.Uri.file('/home/someone/other/a.js')];
    const all = await ask('');
    assert.deepEqual(all.items.map((i) => i.path), ['docs', 'src', 'README.md', 'docs/notes.md', 'src/parser.js', '.env']);
    assert.deepEqual(all.items.at(-2), { path: 'src/parser.js', dir: false, name: 'parser.js', hint: 'src' });
    assert.equal(all.pending, false);
    assert.deepEqual((await ask('pars')).items.map((i) => i.path), ['src/parser.js']);
    assert.deepEqual((await ask('nothing-like-this')).items, []);
  } finally {
    t.cleanup();
  }
});

test('mention: the folders added to the session are searched too, written as absolute paths and shown from the folder name', async () => {
  const added = path.join(tempDir('test-mention-added-'), 'shared');
  fs.mkdirSync(path.join(added, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(added, 'lib', 'util.js'), '');
  const { t, ask } = await mentionSetup(['a.js']);
  try {
    fs.mkdirSync(t.configDir, { recursive: true });
    fs.writeFileSync(path.join(t.configDir, 'settings.json'), JSON.stringify({ permissions: { additionalDirectories: [added] } }));
    const items = (await ask('util')).items;
    assert.deepEqual(items, [{ path: path.join(added, 'lib', 'util.js'), dir: false, name: 'util.js', hint: 'shared/lib' }]);
  } finally {
    t.cleanup();
  }
});

test('mention: the folders a project\'s settings add are searched only in a trusted workspace that holds the session folder', async () => {
  const added = path.join(tempDir('test-mention-project-'), 'shared');
  fs.mkdirSync(added, { recursive: true });
  fs.writeFileSync(path.join(added, 'util.js'), '');
  const { t, ask, folder } = await mentionSetup(['a.js']);
  try {
    fs.mkdirSync(path.join(folder, '.claude'));
    fs.writeFileSync(path.join(folder, '.claude', 'settings.json'), JSON.stringify({ permissions: { additionalDirectories: [added] } }));
    const found = async () => (await ask('util')).items.map((i) => i.path);
    assert.deepEqual(await found(), [], 'the session folder is not open here');
    t.fake.state.folders = [folder];
    t.fake.state.trusted = false;
    assert.deepEqual(await found(), [], 'an untrusted workspace');
    t.fake.state.trusted = true;
    assert.deepEqual(await found(), [path.join(added, 'util.js')]);
  } finally {
    t.cleanup();
  }
});

test('mention: files open in the editor and used last come first', async () => {
  const { t, ask, folder } = await mentionSetup(['a.js', 'm.js', 'z.js']);
  try {
    t.fake.state.tabGroups.push({ tabs: [{ input: { uri: t.fake.vscode.Uri.file(path.join(folder, 'z.js')) } }] });
    assert.deepEqual((await ask('')).items.map((i) => i.path), ['z.js', 'a.js', 'm.js']);
    t.panels.composer.editor.seen({ document: { uri: t.fake.vscode.Uri.file(path.join(folder, 'm.js')) } }, false);
    assert.deepEqual((await ask('')).items.map((i) => i.path), ['m.js', 'z.js', 'a.js']);
  } finally {
    t.cleanup();
  }
});

test('mention: a folder that is slow to read answers at once with what it has, says so, and again when it is read', async () => {
  const { t, panel } = await mentionSetup(['a.js', 'sub/b.js']);
  try {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    t.panels.composer.readdir = async (dir, options) => {
      if (dir.endsWith('sub')) await gate;
      return fs.promises.readdir(dir, options);
    };
    panel.send({ v: 1, type: 'composer.mention', seq: 1, query: 'js' });
    await waitFor(() => panel.got('composer.mentions').length === 1, 'the first answer');
    assert.deepEqual([panel.got('composer.mentions')[0].pending, panel.got('composer.mentions')[0].items.map((i) => i.path)], [true, ['a.js']]);
    release();
    await waitFor(() => panel.got('composer.mentions').length === 2, 'the whole folder');
    assert.deepEqual([panel.got('composer.mentions')[1].pending, panel.got('composer.mentions')[1].items.map((i) => i.path)], [false, ['a.js', 'sub/b.js']]);
  } finally {
    t.cleanup();
  }
});

test('mention: a session folder that cannot be read gives an empty list, never an error', async () => {
  const { t, ask } = await mentionSetup([]);
  try {
    t.panels.composer.readdir = async () => { throw new Error('boom'); };
    assert.deepEqual((await ask('a')).items, []);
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

// ---------- a session that waits, refusals, pending messages, pasted images ----------

test('a send into a waiting session: the panel shows the waiting strip with the terminal step and raises no host notification; hidden, one notification per wait', async () => {
  const { t, panel, input } = await open();
  try {
    input.state.sendResult = { status: 'refused', reason: 'waiting' };
    t.fake.state.answers.push('Open terminal');
    panel.send({ v: 1, type: 'composer.send', text: 'looks fine', clientId: 'w1', attachments: [] });
    await waitFor(() => notices(panel).length > 0, 'the note');
    const strip = panel.got('composer.notice')[0];
    assert.deepEqual([strip.text, strip.tone, strip.action], ['Answer the request first', 'wait', undefined]);
    assert.deepEqual(panel.got('input.refused').map((m) => [m.clientId, m.reason]), [['w1', 'waiting']]);
    assert.equal(t.fake.state.messages.length, 0, 'visible panel: no host notification');
    assert.equal(input.calls.reveal.length, 0);
    panel.hide();
    panel.send({ v: 1, type: 'composer.send', text: 'again', clientId: 'w2', attachments: [] });
    await waitFor(() => input.calls.reveal.length === 1, 'the terminal from the notification');
    panel.send({ v: 1, type: 'composer.send', text: 'and again', clientId: 'w3', attachments: [] });
    await waitFor(() => input.calls.send.length === 3, 'the third send');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(t.fake.state.messages.length, 1, 'hidden panel: once per wait');
    panel.show();
    panel.hide();
    panel.send({ v: 1, type: 'composer.send', text: 'next wait', clientId: 'w4', attachments: [] });
    await waitFor(() => t.fake.state.messages.length === 2, 'a new wait is announced again');
  } finally {
    t.cleanup();
  }
});

test('a rebuilt page (tab switch) gets back what is not Sent: a Queued one as its bubble, a Not sent one as a held item marked not confirmed; a Sent one not at all', async () => {
  const { t, panel, input } = await open();
  try {
    input.state.sendResult = { status: 'queued' };
    panel.send({ v: 1, type: 'composer.send', text: 'later please', clientId: 'q1', attachments: [] });
    panel.send({ v: 1, type: 'composer.send', text: 'also this', clientId: 'q2', attachments: [] });
    await waitFor(() => input.calls.send.length === 2, 'both sends');
    t.panels.composer.onDelivery(sid(1), 'q1', 'queued');
    t.panels.composer.onDelivery(sid(1), 'q2', 'failed');
    t.panels.composer.onDelivery(sid(1), 'q3', 'sent');
    panel.hide();
    panel.show();
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('input.pending').length >= 2, 'the replay');
    assert.deepEqual(panel.got('input.pending').at(-1).items, [{ clientId: 'q1', state: 'queued', text: 'later please' }]);
    assert.deepEqual(panel.got('queue.items').at(-1).items.map((i) => [i.id, i.text, i.unconfirmed]), [['q2', 'also this', true]]);
    t.panels.composer.onDelivery(sid(1), 'q1', 'sent');
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('input.pending').length >= 3, 'the second replay');
    assert.deepEqual(panel.got('input.pending').at(-1).items, []);
    assert.deepEqual(panel.got('queue.items').at(-1).items.map((i) => i.id), ['q2'], 'it stays until the user acts or the transcript shows it');
  } finally {
    t.cleanup();
  }
});

test('a pasted image stays on disk after its message is Sent (it is named by @path and read again later); only the cross of its chip deletes it', async () => {
  const { t, panel, entry, input } = await open();
  try {
    panel.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: PNG.toString('base64') });
    panel.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: PNG.toString('base64') });
    await waitFor(() => panel.got('composer.attached').length === 2, 'two chips');
    const [a, b] = panel.got('composer.attached').map((m) => m.id);
    const [stored, removed] = entry.composer.attachments.paths([a, b]);
    panel.send({ v: 1, type: 'composer.unattach', id: b });
    await waitFor(() => !fs.existsSync(removed), 'the removed chip to take its file');
    input.state.sendResult = { status: 'queued' };
    panel.send({ v: 1, type: 'composer.send', text: 'look [Image #1]', clientId: 'p1', attachments: [a] });
    await waitFor(() => input.calls.send.length === 1, 'the send');
    await flush();
    assert.match(input.calls.send[0][1], new RegExp(`\\[Image #1\\]\\n@${stored.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), 'the text keeps its token, the file follows as @path');
    t.panels.composer.onDelivery(sid(1), 'p1', 'failed');
    t.panels.composer.onDelivery(sid(1), 'p1', 'sent');
    await flush();
    await flush();
    assert.ok(fs.existsSync(stored), 'still there after Sent');
    panel.dispose();
    await flush();
    assert.ok(fs.existsSync(stored), 'and after the panel closed');
  } finally {
    t.cleanup();
  }
});

test('a refused send does not delete the pasted image: the chip is still there for the next try', async () => {
  const { t, panel, entry, input } = await open();
  try {
    panel.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: PNG.toString('base64') });
    await waitFor(() => panel.got('composer.attached').length === 1, 'the chip');
    const id = panel.got('composer.attached')[0].id;
    const stored = entry.composer.attachments.paths([id])[0];
    input.state.sendResult = { status: 'refused', reason: 'waiting' };
    panel.send({ v: 1, type: 'composer.send', text: 'look', clientId: 'p2', attachments: [id] });
    await waitFor(() => panel.got('input.refused').length === 1, 'the refusal');
    assert.ok(fs.existsSync(stored));
    assert.deepEqual(panel.got('composer.attachments').at(-1).items.map((i) => i.id), [id]);
  } finally {
    t.cleanup();
  }
});

test('the sweep deletes only old files of sessions that are gone: young files, files of an existing session and other files stay', async () => {
  const t = setup({ input: makeInput() });
  try {
    const { sweepAttachments, ATTACHMENT_KEEP_DAYS } = require('../../src/vscode/panel-composer');
    // The panels run their own sweep when they register, without waiting: let it end before the files of this test exist.
    await flush();
    await flush();
    const storage = path.join(t.context.globalStorageUri.fsPath, 'attachments');
    fs.mkdirSync(path.join(storage, 'drop-0123456789abcdef'), { recursive: true });
    const old = (name, daysAgo) => {
      const full = path.join(storage, name);
      if (!fs.existsSync(full)) fs.writeFileSync(full, 'x');
      const when = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
      fs.utimesSync(full, when, when);
    };
    old('paste-0000000000000001.png', ATTACHMENT_KEEP_DAYS + 1);
    old('paste-0000000000000002.png', ATTACHMENT_KEEP_DAYS + 1);
    old('paste-0000000000000003.png', ATTACHMENT_KEEP_DAYS - 1);
    old('paste-0000000000000004.png', ATTACHMENT_KEEP_DAYS + 1);
    old('drop-0123456789abcdef', ATTACHMENT_KEEP_DAYS + 1);
    old('keep.txt', ATTACHMENT_KEEP_DAYS + 100);
    await t.context.globalState.update('familiar.attachmentOwners', { 'paste-0000000000000002.png': sid(7), 'paste-0000000000000004.png': sid(8) });
    const project = path.join(t.panels.composer.configDir, 'projects', '-w');
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, `${sid(7)}.jsonl`), '{}\n');
    await t.panels.composer.sweep();
    assert.deepEqual(fs.readdirSync(storage).sort(), ['keep.txt', 'paste-0000000000000002.png', 'paste-0000000000000003.png'], 'only the old file of a gone session and the old file with no owner went (30 days boundary: 29 stays, 31 goes)');
    assert.deepEqual(t.context.globalState.get('familiar.attachmentOwners'), { 'paste-0000000000000002.png': sid(7) }, 'the owners of deleted files are forgotten');
    await sweepAttachments(path.join(storage, 'does-not-exist'));
    await sweepAttachments(undefined);
  } finally {
    t.cleanup();
  }
});

test('a sent message records its files for its session, so the sweep keeps them while that session exists', async () => {
  const { t, panel, entry, input } = await open();
  try {
    panel.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: PNG.toString('base64') });
    await waitFor(() => panel.got('composer.attached').length === 1, 'the chip');
    const id = panel.got('composer.attached')[0].id;
    const stored = entry.composer.attachments.paths([id])[0];
    input.state.sendResult = { status: 'sent' };
    panel.send({ v: 1, type: 'composer.send', text: 'x', clientId: 'q1', attachments: [id] });
    await waitFor(() => Object.keys(t.context.globalState.get('familiar.attachmentOwners') || {}).length === 1, 'the owner record');
    assert.deepEqual(t.context.globalState.get('familiar.attachmentOwners'), { [path.basename(stored)]: sid(1) });
    const long = Date.now() + 90 * 24 * 60 * 60 * 1000;
    const transcript = path.join(t.panels.composer.configDir, 'projects', '-w', `${sid(1)}.jsonl`);
    fs.mkdirSync(path.dirname(transcript), { recursive: true });
    fs.writeFileSync(transcript, '{}\n');
    await t.panels.composer.sweep(long);
    assert.ok(fs.existsSync(stored), 'old, but its session exists');
    fs.rmSync(transcript);
    await t.panels.composer.sweep(long);
    assert.ok(!fs.existsSync(stored), 'old and its session is gone');
  } finally {
    t.cleanup();
  }
});

test('a picture pasted with the page\'s own ref comes back named with that ref, so the page can link its chip; no ref, none echoed', async () => {
  const { t, panel } = await open();
  try {
    panel.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: PNG.toString('base64'), ref: 'rabc1' });
    panel.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: PNG.toString('base64') });
    panel.send({ v: 1, type: 'composer.dropFile', name: 'a.txt', data: Buffer.from('x').toString('base64'), ref: 'rabc2' });
    await waitFor(() => panel.got('composer.attached').length === 3, 'three chips');
    assert.deepEqual(panel.got('composer.attached').map((m) => m.ref).sort(), ['rabc1', 'rabc2', undefined]);
  } finally {
    t.cleanup();
  }
});


test('/exit and /quit close the panel tab and the session keeps running: nothing is stopped, nothing is typed', async () => {
  const { t, panel, input } = await open();
  try {
    input.state.sendResult = { status: 'detach' };
    panel.send({ v: 1, type: 'composer.send', text: ' /exit', clientId: 'x1', attachments: [] });
    await waitFor(() => panel.disposed, 'the tab to close');
    assert.deepEqual(input.calls.stop, []);
    assert.equal(t.panels.size, 0);
  } finally {
    t.cleanup();
  }
});

test('/exit closes the tab in every order of the answer: at once, late, with the tab closed by the user meanwhile, twice in a row, and with the session never listed', async () => {
  for (const delay of [0, 5, 60]) {
    const input = makeInput();
    input.state.sendResult = { status: 'detach' };
    input.state.sendDelay = delay;
    const { t, panel } = await open({ input });
    try {
      panel.send({ v: 1, type: 'composer.send', text: '/exit', clientId: `x${delay}`, attachments: [] });
      await waitFor(() => panel.disposed, `the tab to close after an answer in ${delay} ms`);
      assert.deepEqual([input.calls.stop, t.panels.size], [[], 0]);
      assert.equal(panel.got('composer.notice').length, 0, 'no refusal note');
    } finally {
      t.cleanup();
    }
  }
  const late = makeInput();
  late.state.sendResult = { status: 'detach' };
  late.state.sendDelay = 40;
  const { t, panel } = await open({ input: late });
  try {
    panel.send({ v: 1, type: 'composer.send', text: '/exit', clientId: 'a', attachments: [] });
    panel.send({ v: 1, type: 'composer.send', text: '/quit', clientId: 'b', attachments: [] });
    panel.dispose();
    await waitFor(() => late.calls.send.length === 2, 'both answers');
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(t.panels.size, 0, 'the tab the user closed stays closed and nothing throws');
  } finally {
    t.cleanup();
  }
});

test('attach: any regular file, of any size and any number; a folder and a missing file say they cannot be attached; a path with a space or an @ is kept and quoted when sent', async () => {
  const { t, panel, input } = await open();
  try {
    const dir = path.join(DOCS, 'attach name@x');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'ok file.png'), 'x');
    fs.writeFileSync(path.join(dir, 'big.bin'), Buffer.alloc(11 * 1024 * 1024));
    t.fake.state.openDialog = () => [dir, path.join(dir, 'missing'), path.join(dir, 'big.bin'), ...Array.from({ length: 12 }, () => path.join(dir, 'ok file.png'))].map((p) => t.fake.vscode.Uri.file(p));
    panel.send({ v: 1, type: 'composer.attach' });
    await waitFor(() => panel.got('composer.attached').length === 13, 'thirteen chips');
    assert.deepEqual(notices(panel), ['That file cannot be attached', 'That file cannot be attached']);
    const ids = panel.got('composer.attached').slice(0, 2).map((m) => m.id);
    panel.send({ v: 1, type: 'composer.send', text: 'look', clientId: 'a1', attachments: ids });
    await waitFor(() => input.calls.send.length === 1, 'the send');
    assert.ok(input.calls.send[0][1].startsWith(`look\n@"${path.join(dir, 'big.bin')}"\n@"`), input.calls.send[0][1]);
  } finally {
    fs.rmSync(path.join(DOCS, 'attach name@x'), { recursive: true, force: true });
    t.cleanup();
  }
});

test('forty pasted images in one tick are all attached (housekeeping, not a limit), and their files stay with the panel closed', async () => {
  const { t, panel, entry } = await open();
  try {
    const storage = path.join(t.context.globalStorageUri.fsPath, 'attachments');
    for (let i = 0; i < 40; i += 1) panel.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: PNG.toString('base64') });
    await waitFor(() => entry.composer.attachments.size === 40, 'forty chips');
    assert.equal(fs.readdirSync(storage).length, 40);
    assert.deepEqual(notices(panel), []);
    panel.dispose();
    await flush();
    assert.equal(fs.readdirSync(storage).length, 40);
  } finally {
    t.cleanup();
  }
});

test('mention: files and folders whose path holds a space or an @ are offered like any other', async () => {
  const { t, ask } = await mentionSetup(['src/a.js', 'my docs/b.js', 'x@.env']);
  try {
    assert.deepEqual((await ask('')).items.map((i) => i.path).sort(), ['my docs', 'my docs/b.js', 'src', 'src/a.js', 'x@.env']);
  } finally {
    t.cleanup();
  }
});

test('the Ultracode row types /effort ultracode on or off from the state it read; the flagged-message row flips the CLI\'s setting; both states reach the menu', async () => {
  const input = makeInput();
  const { t, panel, entry } = await open({ input });
  try {
    const row = (id) => panel.got('composer.menu').at(-1).sections.flatMap((s) => s.rows).find((r) => r.id === id);
    assert.deepEqual([row('workflows').on, row('fallback').on], [null, true], 'Ultracode is unknown until read; a file without switchModelsOnFlag means on (the CLI\'s own /config says so)');
    panel.send({ v: 1, type: 'composer.command', id: 'workflows' });
    await waitFor(() => input.calls.send.length === 1, 'the command');
    assert.equal(input.calls.send[0][1], '/effort ultracode on');
    // The CLI confirms in the transcript: the state is read from there and the next click turns it off.
    input.state.records.push({ type: 'user', message: { role: 'user', content: '<local-command-stdout>Ultracode on (this session only): dynamic workflows on every task. Effort stays high.</local-command-stdout>' }, timestamp: new Date().toISOString() });
    await t.panels.composer.refresh(entry);
    await waitFor(() => row('workflows').on === true, 'the state');
    panel.send({ v: 1, type: 'composer.command', id: 'workflows' });
    await waitFor(() => input.calls.send.length === 2, 'the second command');
    assert.equal(input.calls.send[1][1], '/effort ultracode off');
    // The flagged-message switch is the CLI's own settings key: written to the user file, other keys kept.
    const file = path.join(t.configDir, 'settings.json');
    fs.mkdirSync(t.configDir, { recursive: true });
    fs.writeFileSync(file, '{"model":"opus","theme":"dark"}');
    panel.send({ v: 1, type: 'composer.command', id: 'fallback' });
    await waitFor(() => fs.existsSync(`${file}.familiar-bak`) && fs.readFileSync(file, 'utf8').includes('switchModelsOnFlag'), 'the setting and the backup');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { model: 'opus', theme: 'dark', switchModelsOnFlag: false }, 'the first click turns the default off');
    assert.equal(fs.readFileSync(`${file}.familiar-bak`, 'utf8'), '{"model":"opus","theme":"dark"}');
    await t.panels.composer.refresh(entry);
    await waitFor(() => row('fallback').on === false, 'the switch state');
    panel.send({ v: 1, type: 'composer.command', id: 'fallback' });
    await waitFor(() => JSON.parse(fs.readFileSync(file, 'utf8')).switchModelsOnFlag === true, 'the setting on again');
    // A settings file that is not plain JSON is left as it is, with a note.
    fs.writeFileSync(file, '{ // comment\n "model": "opus" }');
    panel.send({ v: 1, type: 'composer.command', id: 'fallback' });
    await waitFor(() => notices(panel).some((n) => /not plain JSON/.test(n)), 'the note');
    assert.equal(fs.readFileSync(file, 'utf8'), '{ // comment\n "model": "opus" }');
    // A link to somewhere outside the Claude folder is refused with its own note.
    fs.rmSync(file);
    const elsewhere = path.join(path.dirname(t.configDir), 'elsewhere.json');
    fs.writeFileSync(elsewhere, '{}');
    fs.symlinkSync(elsewhere, file);
    panel.send({ v: 1, type: 'composer.command', id: 'fallback' });
    await waitFor(() => notices(panel).some((n) => /link to somewhere outside the settings folder/.test(n)), 'the link note');
    assert.equal(fs.readFileSync(elsewhere, 'utf8'), '{}');
    assert.equal(input.calls.send.length, 2, 'the flagged-message switch types nothing');
  } finally {
    t.cleanup();
  }
});

test('Clear session asks first, then types /clear; export copies the whole session as text or saves it as Markdown, and types nothing', async () => {
  const input = makeInput();
  const { t, panel, entry } = await open({ input });
  try {
    panel.send({ v: 1, type: 'composer.command', id: 'clear' });
    await waitFor(() => t.fake.state.messages.some((m) => m.message.startsWith('Start a new session?') && !m.modal), 'the question (a notification: only a mode step is modal)');
    await flush();
    assert.equal(input.calls.send.length, 0, 'no answer, nothing typed');
    t.fake.state.answers.push('Clear');
    panel.send({ v: 1, type: 'composer.command', id: 'clear' });
    await waitFor(() => input.calls.send.length === 1, 'the command');
    assert.equal(input.calls.send[0][1], '/clear');

    const file = path.join(t.configDir, 'projects', '-docs', `${entry.state.sessionId}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const lines = [
      { type: 'user', timestamp: '2026-12-22T10:00:00.000Z', message: { role: 'user', content: 'Hello' } },
      { type: 'assistant', timestamp: '2026-12-22T10:00:05.000Z', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'secret' }, { type: 'text', text: 'Hi there' }, { type: 'tool_use', name: 'Read', input: { file_path: '/w/a.js' } }] } },
      { type: 'user', timestamp: '2026-12-22T10:00:06.000Z', message: { role: 'user', content: [{ type: 'tool_result', content: 'RESULT-TEXT' }] } },
    ];
    fs.writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join('\n')}\nnot json\n`);
    t.fake.state.quickPick = (items) => items[0];
    panel.send({ v: 1, type: 'composer.command', id: 'export' });
    await waitFor(() => t.fake.state.clipboard.length === 1, 'the copy');
    assert.equal(t.fake.state.clipboard[0], 'You (2026-12-22 10:00):\nHello\n\nAssistant (2026-12-22 10:00):\nHi there\n\n  [Read: /w/a.js]\n');
    assert.doesNotMatch(t.fake.state.clipboard[0], /secret|RESULT-TEXT/, 'thinking and tool results are left out');
    const target = path.join(t.configDir, 'out.md');
    t.fake.state.quickPick = (items) => items[1];
    t.fake.state.saveDialog = async () => t.fake.vscode.Uri.file(target);
    panel.send({ v: 1, type: 'composer.command', id: 'export' });
    // fs.promises.writeFile creates the file before it writes it: an empty file is the write still in progress.
    await waitFor(() => fs.existsSync(target) && fs.statSync(target).size > 0, 'the file');
    assert.match(fs.readFileSync(target, 'utf8'), /## You · 2026-12-22 10:00\n\nHello\n\n## Assistant · 2026-12-22 10:00\n\nHi there\n\n- `Read: \/w\/a\.js`\n$/);
    assert.equal(input.calls.send.length, 1, 'export types nothing');
  } finally {
    t.cleanup();
  }
});

test('export: a file that cannot be written is named in the note, and a target on another file system goes there', async () => {
  const input = makeInput();
  const t = setup({ input });
  try {
    const panel = await t.open(1);
    const file = path.join(t.configDir, 'projects', '-docs', `${sid(1)}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ type: 'user', timestamp: '2026-12-22T10:00:00.000Z', message: { role: 'user', content: 'Hello \u{1F600}' } })}\n`);
    const { Uri } = t.fake.vscode;
    t.fake.state.quickPick = (items) => items[1];
    const notes = () => panel.got('composer.notice').map((m) => [m.tone, m.text]);
    const exportTo = async (uri) => {
      const before = notes().length;
      t.fake.state.saveDialog = async () => uri;
      panel.send({ v: 1, type: 'composer.command', id: 'export' });
      await waitFor(() => notes().length > before, 'the note');
      return notes().at(-1);
    };
    assert.deepEqual(await exportTo(Uri.file(path.join(t.configDir, 'no-such-folder', 'out.md'))), ['error', 'out.md could not be written']);
    const remote = Uri.from({ scheme: 'vscode-vfs', path: '/repo/chat.md' });
    assert.deepEqual(await exportTo(remote), ['info', 'Saved chat.md']);
    assert.match(t.fake.state.written.get(remote.toString()), /Hello \u{1F600}/u);
  } finally {
    t.cleanup();
  }
});

// ---------- what the CLI says it supports (the capability snapshot) ----------

const capsFixture = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'cli-capabilities', `${name}.json`), 'utf8'));

/** A capability service that answers a recorded snapshot; `holder.name` picks the fixture of the next run. */
async function capsService(name, extra = {}) {
  const { CapabilityService, normalize } = require('../../src/core/cli-capabilities');
  const holder = { name, now: Date.now() };
  const service = new CapabilityService({
    claudePath: () => 'claude', discoveryDir: () => '/unused', memento: { get: () => undefined, update: async () => undefined },
    run: async () => { const f = capsFixture(holder.name); return normalize(f.response, { probes: f.probes, takenAt: holder.now += 1 }); }, ...extra,
  });
  await service.refresh({ force: true });
  return { service, holder };
}

const openWithCaps = async (name, model) => {
  const input = makeInput();
  const record = reply();
  record.message.model = model;
  input.state.records = [{ type: 'permission-mode', permissionMode: 'default' }, record];
  const { service, holder } = await capsService(name);
  const opened = await open({ input, setup: { capabilities: service } });
  return { ...opened, service, holder };
};
const lastOf = (panel, type) => panel.got(type).at(-1);

test('capabilities: the page gets the picker the CLI describes, with the checked model, the effort levels of that model and the toggles', async () => {
  const { t, panel } = await openWithCaps('real-cli-2.1.348', 'claude-sonnet-5-5');
  try {
    await waitFor(() => panel.got('composer.capabilities').length > 0, 'the capabilities');
    const { picker, toggles } = lastOf(panel, 'composer.capabilities');
    assert.equal(picker.source, 'cli');
    assert.deepEqual(picker.families.map((f) => [f.id, f.versions.map((v) => v.name)]), [['opus', ['Opus 5.6', 'Opus 5.5']], ['fable', ['Fable 5.2']], ['sonnet', ['Sonnet 5.6', 'Sonnet 5.5']], ['haiku', ['Haiku 5.5', 'Haiku 4.5']]]);
    assert.equal(picker.default.description, 'Use the default model (currently Opus 5.5) · $4/$20 per Mtok');
    assert.equal(toggles.ultracode, true);
    const facts = lastOf(panel, 'composer.session');
    assert.deepEqual([facts.model, facts.modelKey, facts.efforts], ['Sonnet 5.5', 'claude-sonnet-5-5', ['low', 'medium', 'high', 'xhigh', 'max']]);
    assert.equal(picker.current, undefined, 'the session says which model is current, not the catalogue');
    const commands = lastOf(panel, 'composer.commands');
    assert.ok(commands.names.includes('compact') && commands.info.some((c) => c.name === 'model' && c.hint === '<model>'), 'the CLI\'s own commands reach the / menu with their descriptions');
  } finally {
    t.cleanup();
  }
});

test('model clicks: only a value the snapshot reports is typed (a version the CLI confirmed, an alias it lists); a seed version it did not confirm and anything else is refused', async () => {
  const { t, panel, input } = await openWithCaps('real-cli-2.1.348', 'claude-sonnet-5-5');
  try {
    for (const ok of ['claude-sonnet-5-6', 'sonnet', 'default', 'claude-haiku-4-5']) panel.send({ v: 1, type: 'composer.model', model: ok });
    await waitFor(() => input.calls.send.length === 4, 'the four commands');
    assert.deepEqual(input.calls.send.map((c) => c[1]), ['/model claude-sonnet-5-6', '/model sonnet', '/model default', '/model claude-haiku-4-5']);
    for (const bad of ['claude-opus-5', 'claude-sonnet-9-9', 'sonnet5.6', 'sonnet --dangerously-skip-permissions', 'claude-opus-5-6\n/exit']) panel.send({ v: 1, type: 'composer.model', model: bad });
    await waitFor(() => notices(panel).length === 5, 'a note for each');
    assert.equal(input.calls.send.length, 4);
  } finally {
    t.cleanup();
  }
});

test('a model the CLI refuses: its own words are shown in a notice and nothing else changes; a success shows nothing', async () => {
  const { t, panel, input, entry } = await openWithCaps('real-cli-2.1.348', 'claude-sonnet-5-5');
  try {
    panel.send({ v: 1, type: 'composer.model', model: 'claude-sonnet-5-6' });
    await waitFor(() => input.calls.send.length === 1, 'the command');
    input.state.records.push({ type: 'user', timestamp: new Date(Date.now() + 50).toISOString(), message: { role: 'user', content: '<local-command-stdout>API error: 503 The model claude-sonnet-5-6 is not available on any Claude account right now (its own usage limit or not on the plan); other models work · model not changed</local-command-stdout>' } });
    await t.panels.composer.refresh(entry);
    await waitFor(() => notices(panel).some((n) => /not available on any Claude account/.test(n)), 'the CLI\'s error');
    assert.equal(lastOf(panel, 'composer.session').model, 'Sonnet 5.5', 'the model stays');
    const count = notices(panel).length;
    panel.send({ v: 1, type: 'composer.model', model: 'sonnet' });
    await waitFor(() => input.calls.send.length === 2, 'the second command');
    input.state.records.push({ type: 'user', timestamp: new Date(Date.now() + 100).toISOString(), message: { role: 'user', content: '<local-command-stdout>Set model to `Sonnet 5.5` and saved as your default for new sessions</local-command-stdout>' } });
    await t.panels.composer.refresh(entry);
    await flush();
    assert.equal(notices(panel).length, count, 'a success adds no notice');
  } finally {
    t.cleanup();
  }
});

test('effort and Ultracode follow the snapshot: a level the CLI does not report for the current model is refused; Ultracode is refused where the CLI does not list it', async () => {
  const noEffort = await openWithCaps('model-without-effort', 'claude-haiku-5-5');
  try {
    assert.deepEqual(lastOf(noEffort.panel, 'composer.session').efforts, [], 'no slider for this model');
    noEffort.panel.send({ v: 1, type: 'composer.effort', effort: 'high' });
    await waitFor(() => notices(noEffort.panel).length === 1, 'a note');
    assert.equal(noEffort.input.calls.send.length, 0);
  } finally {
    noEffort.t.cleanup();
  }
  const grown = await openWithCaps('new-family-and-version', 'claude-mythos-5-2');
  try {
    assert.deepEqual(lastOf(grown.panel, 'composer.session').efforts, ['medium', 'high', 'max']);
    for (const level of ['low', 'xhigh', 'medium']) grown.panel.send({ v: 1, type: 'composer.effort', effort: level });
    await waitFor(() => grown.input.calls.send.length === 1, 'the level this model has');
    assert.deepEqual(grown.input.calls.send.map((c) => c[1]), ['/effort medium']);
    assert.equal(notices(grown.panel).length, 2, 'the two levels it lacks were refused');
  } finally {
    grown.t.cleanup();
  }
  const older = await openWithCaps('older-cli', 'claude-sonnet-5-5');
  try {
    older.panel.send({ v: 1, type: 'composer.ultracode', on: true });
    await waitFor(() => notices(older.panel).length === 1, 'a note');
    assert.equal(older.input.calls.send.length, 0);
  } finally {
    older.t.cleanup();
  }
});

test('the commands menu follows the snapshot: rows for what the CLI does not offer are hidden (Ultracode, the flagged-message switch) or disabled with the reason (Fast mode)', async () => {
  const real = await openWithCaps('real-cli-2.1.348', 'claude-sonnet-5-5');
  const older = await openWithCaps('older-cli', 'claude-sonnet-5-5');
  try {
    const row = (panel, id) => lastOf(panel, 'composer.menu').sections.flatMap((s) => s.rows).find((r) => r.id === id);
    assert.deepEqual(['workflows', 'fallback', 'effort'].map((id) => Boolean(row(real.panel, id))), [true, true, true]);
    assert.equal(row(real.panel, 'fast'), undefined, 'Sonnet has no fast mode: our addition is not shown');
    assert.deepEqual(['workflows', 'fallback', 'effort'].map((id) => Boolean(row(older.panel, id))), [false, false, false], 'an older CLI offers neither switch and reports no effort levels, so no slider row either');
    assert.equal(row(older.panel, 'fast'), undefined);
  } finally {
    real.t.cleanup();
    older.t.cleanup();
  }
});

test('a changed snapshot (a model taken down, a new family) reaches the open page with no code change: capabilities, the footer facts and the menu are posted again', async () => {
  const { t, panel, service, holder } = await openWithCaps('real-cli-2.1.348', 'claude-sonnet-5-6');
  try {
    assert.equal(lastOf(panel, 'composer.session').modelKey, 'claude-sonnet-5-6');
    const before = panel.got('composer.capabilities').length;
    holder.name = 'model-taken-down';
    await service.refresh({ force: true });
    await waitFor(() => panel.got('composer.capabilities').length > before, 'the new capabilities');
    const sonnet = lastOf(panel, 'composer.capabilities').picker.families.find((f) => f.id === 'sonnet');
    assert.deepEqual(sonnet.versions.map((v) => v.name), ['Sonnet 5.5']);
    await waitFor(() => lastOf(panel, 'composer.session').modelKey === null, 'the current model is no longer offered');
    assert.equal(lastOf(panel, 'composer.session').modelRaw, 'claude-sonnet-5-6', 'its raw id is still shown');
  } finally {
    t.cleanup();
  }
});

test('no snapshot (the CLI cannot be asked): the seed catalogue answers, nothing breaks, nothing is logged to the user', async () => {
  const { t, panel, input } = await open();
  try {
    await waitFor(() => panel.got('composer.capabilities').length > 0, 'the capabilities');
    assert.equal(lastOf(panel, 'composer.capabilities').picker.source, 'seed');
    panel.send({ v: 1, type: 'composer.model', model: 'claude-sonnet-5-6' });
    await waitFor(() => input.calls.send.length === 1, 'the seed id is accepted');
    assert.deepEqual(notices(panel), []);
  } finally {
    t.cleanup();
  }
});

test('project settings of the session folder are read only in a trusted workspace and never through a link or past 1 MiB (F-14, decision 24)', async () => {
  const input = makeInput();
  const { t, panel, entry } = await open({ input });
  try {
    const row = () => panel.got('composer.menu').at(-1).sections.flatMap((s) => s.rows).find((r) => r.id === 'fallback');
    assert.equal(row().on, true, 'no key anywhere: on');
    const dir = path.join(entry.state.cwd, '.claude');
    fs.mkdirSync(dir, { recursive: true });
    const local = path.join(dir, 'settings.local.json');
    fs.writeFileSync(local, '{"switchModelsOnFlag":false}');
    t.fake.state.trusted = false;
    await t.panels.composer.refresh(entry);
    assert.equal(row().on, true, 'an untrusted workspace: the project file is not read');
    t.fake.state.trusted = true;
    await t.panels.composer.refresh(entry);
    await waitFor(() => row().on === false, 'the trusted project file');
    fs.rmSync(local);
    fs.symlinkSync('/dev/zero', local);
    await t.panels.composer.refresh(entry);
    await waitFor(() => row().on === true, 'a link to a device reads as absent');
    fs.rmSync(local);
    fs.writeFileSync(local, Buffer.alloc(2 * 1024 * 1024, 0x20));
    await t.panels.composer.refresh(entry);
    await waitFor(() => row().on === true, 'a 2 MiB file reads as absent');
    assert.equal(t.panels.composer.folderTrusted(path.join(path.dirname(entry.state.cwd), 'elsewhere')), false, 'a folder that is not open here is not covered by the trust');
  } finally {
    fs.rmSync(path.join(entry.state.cwd, '.claude'), { recursive: true, force: true });
    t.cleanup();
  }
});

// ---------- editor context chips (FC-CMP-05) ----------

/** A fake text editor on `file` with a selection from (`line0`, `col0`) to (`line1`, `col1`), 0-based as VS Code has it. */
const editorOn = (t, file, sel) => ({
  document: { uri: t.fake.vscode.Uri.file(file) },
  selection: sel ? { isEmpty: false, start: { line: sel[0], character: sel[1] }, end: { line: sel[2], character: sel[3] } } : { isEmpty: true, start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
});
const showEditor = (t, editor) => {
  t.fake.vscode.window.activeTextEditor = editor;
  t.fake.vscode.window.visibleTextEditors = editor ? [editor] : [];
  if (editor) t.panels.composer.editor.seen(editor, false);
  t.panels.composer.editor.changed();
};
const lastContext = (panel) => panel.got('composer.context').at(-1).context;

test('context: the open file and the selection reach the page as a name and a line count only, and follow the editor and the settings', async () => {
  const { t, panel } = await open();
  try {
    assert.equal(lastContext(panel), null, 'no editor, no chips');
    showEditor(t, editorOn(t, path.join(DOCS, 'src', 'a.js'), [2, 0, 4, 3]));
    await waitFor(() => lastContext(panel) !== null, 'the context');
    assert.deepEqual([lastContext(panel).file, lastContext(panel).selection], [{ name: 'a.js' }, { lines: 3 }]);
    assert.doesNotMatch(JSON.stringify(panel.got('composer.context')), /work-docs/, 'no path reaches the page');
    showEditor(t, editorOn(t, path.join(DOCS, 'src', 'a.js'), [2, 0, 4, 0]));
    await waitFor(() => lastContext(panel).selection.lines === 2, 'a selection that ends at column 0 leaves that line out');
    t.fake.state.userSettings['familiar.composer.attachSelection'] = false;
    t.panels.composer.editor.changed();
    await waitFor(() => lastContext(panel).selection === null, 'the setting turns the selection chip off');
    t.fake.state.userSettings['familiar.composer.attachOpenFile'] = false;
    t.panels.composer.editor.changed();
    await waitFor(() => lastContext(panel) === null, 'both off: no chips');
    t.fake.state.userSettings['familiar.composer.attachOpenFile'] = true;
    showEditor(t, { ...editorOn(t, path.join(DOCS, 'a.js')), document: { uri: { scheme: 'untitled', fsPath: 'Untitled-1' } } });
    await waitFor(() => lastContext(panel) === null, 'an unsaved or remote document gives no chip');
  } finally {
    t.cleanup();
  }
});

test('context: the panel having focus keeps the last file editor while it is visible, and forgets it when it closes', async () => {
  const { t, panel } = await open();
  try {
    const editor = editorOn(t, path.join(DOCS, 'a.js'));
    showEditor(t, editor);
    await waitFor(() => lastContext(panel) !== null, 'the chip');
    t.fake.vscode.window.activeTextEditor = undefined;
    t.panels.composer.editor.changed();
    await flush();
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(lastContext(panel).file.name, 'a.js');
    t.fake.vscode.window.visibleTextEditors = [];
    t.panels.composer.editor.changed();
    await waitFor(() => lastContext(panel) === null, 'the editor closed');
  } finally {
    t.cleanup();
  }
});

test('send: the kept chips are named as mentions (the selection as a line range, else the file); a stale key, a dropped chip names nothing, a setting off drops its chip', async () => {
  const { t, panel, input } = await open();
  try {
    const file = path.join(DOCS, 'src', 'a b.js');
    showEditor(t, editorOn(t, file, [2, 0, 4, 3]));
    await waitFor(() => lastContext(panel) !== null, 'the context');
    const { key } = lastContext(panel);
    const send = async (id, context, expected) => {
      panel.send({ v: 1, type: 'composer.send', text: 'look', clientId: id, attachments: [], ...(context ? { context } : {}) });
      await waitFor(() => input.calls.send.some((c) => c[2] === id), `send ${id}`);
      assert.equal(input.calls.send.find((c) => c[2] === id)[1], expected, id);
    };
    await send('c1', { key, file: true, selection: true }, 'look\n@"src/a b.js#L3-5"');
    await send('c2', { key, file: true, selection: false }, 'look\n@"src/a b.js"');
    await send('c3', { key, file: false, selection: false }, 'look');
    await send('c4', { key: 'stale', file: true, selection: true }, 'look');
    await send('c5', undefined, 'look');
    t.fake.state.userSettings['familiar.composer.attachSelection'] = false;
    await send('c6', { key, file: true, selection: true }, 'look\n@"src/a b.js"');
    showEditor(t, editorOn(t, path.join(DOCS, 'one.js'), [6, 0, 6, 2]));
    t.fake.state.userSettings['familiar.composer.attachSelection'] = true;
    await waitFor(() => lastContext(panel).selection !== null && lastContext(panel).selection.lines === 1, 'the one-line selection');
    await send('c7', { key: lastContext(panel).key, file: false, selection: true }, 'look\n@one.js#L7');
  } finally {
    t.cleanup();
  }
});

// ---------- drops ----------

test('drop: file URIs are attached after the host checks each; a folder, a missing file and a URI that is not a file are refused with a note', async () => {
  const { t, panel, entry } = await open();
  try {
    fs.mkdirSync(path.join(DOCS, 'dropdir'), { recursive: true });
    const file = path.join(DOCS, 'dropped.txt');
    fs.writeFileSync(file, 'x');
    const parse = t.fake.vscode.Uri.parse;
    // The fake parser keeps no file system path: give a file: URI its own.
    t.fake.vscode.Uri.parse = (text) => (text.startsWith('file:') ? t.fake.vscode.Uri.file(require('url').fileURLToPath(text)) : parse(text));
    const uri = (p) => require('url').pathToFileURL(p).href;
    panel.send({ v: 1, type: 'composer.dropUris', uris: [uri(file), uri(path.join(DOCS, 'dropdir')), uri(path.join(DOCS, 'missing.txt')), 'https://example.com/x'] });
    await waitFor(() => notices(panel).length === 3, 'three refusals');
    assert.deepEqual(panel.got('composer.attached').map((c) => c.name), ['dropped.txt']);
    assert.deepEqual(entry.composer.attachments.paths(panel.got('composer.attached').map((c) => c.id)), [file]);
  } finally {
    fs.rmSync(path.join(DOCS, 'dropped.txt'), { force: true });
    fs.rmSync(path.join(DOCS, 'dropdir'), { recursive: true, force: true });
    t.cleanup();
  }
});

test('drop: a file the page could only read is saved under its own name in a folder of its own with mode 0600 and removed with its chip only; a path in the name cannot leave the folder', async () => {
  const { t, panel, entry } = await open();
  try {
    panel.send({ v: 1, type: 'composer.dropFile', name: 'notes.md', data: Buffer.from('hello').toString('base64') });
    panel.send({ v: 1, type: 'composer.dropFile', name: '../../evil.sh', data: Buffer.from('x').toString('base64') });
    await waitFor(() => panel.got('composer.attached').length === 2, 'two chips');
    // The two writes run side by side, so the chips can come in either order: find each by its name.
    const first = panel.got('composer.attached').find((m) => m.name === 'notes.md');
    const second = panel.got('composer.attached').find((m) => m.name !== 'notes.md');
    assert.deepEqual([first.kind, first.name], ['file', 'notes.md']);
    const storage = path.join(t.context.globalStorageUri.fsPath, 'attachments');
    const [stored, evil] = entry.composer.attachments.paths([first.id, second.id]);
    assert.match(path.relative(storage, stored), /^drop-[0-9a-f]{16}[\\/]notes\.md$/);
    assert.equal(fs.readFileSync(stored, 'utf8'), 'hello');
    if (process.platform !== 'win32') assert.equal(fs.statSync(stored).mode & 0o777, 0o600);
    assert.equal(path.dirname(path.dirname(evil)), storage, 'the name is one segment');
    panel.send({ v: 1, type: 'composer.unattach', id: first.id });
    await waitFor(() => !fs.existsSync(path.dirname(stored)), 'the folder to go');
    panel.dispose();
    await flush();
    assert.ok(fs.existsSync(path.dirname(evil)), 'the second folder stays with the panel closed');
  } finally {
    t.cleanup();
  }
});

test('thumbnail: a picture over the old 16 MiB limit still gets its thumbnail (the page shrinks it off its main thread)', async () => {
  const { t, panel } = await open();
  try {
    const big = Buffer.concat([PNG, Buffer.alloc(17 * 1024 * 1024)]);
    panel.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: big.toString('base64') });
    await waitFor(() => panel.got('composer.thumb').length === 1, 'the thumbnail of a 17 MiB picture', 10000);
    assert.equal(panel.got('composer.thumb')[0].data.length, big.toString('base64').length);
  } finally {
    t.cleanup();
  }
});

test('thumbnail: an image chip gets its picture once for the page to shrink; a file chip gets none; a rebuilt page gets the pictures again', async () => {
  const { t, panel, entry } = await open();
  try {
    panel.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: PNG.toString('base64') });
    await waitFor(() => panel.got('composer.thumb').length === 1, 'the thumbnail');
    const chip = panel.got('composer.attached')[0];
    assert.deepEqual([panel.got('composer.thumb')[0].id, panel.got('composer.thumb')[0].mime, panel.got('composer.thumb')[0].data], [chip.id, 'image/png', PNG.toString('base64')]);
    panel.send({ v: 1, type: 'composer.dropFile', name: 'a.txt', data: Buffer.from('x').toString('base64') });
    await waitFor(() => panel.got('composer.attached').length === 2, 'the file chip');
    await flush();
    assert.equal(panel.got('composer.thumb').length, 1);
    await t.panels.composer.onReady(entry);
    await waitFor(() => panel.got('composer.thumb').length === 2, 'the picture again');
  } finally {
    t.cleanup();
  }
});

// ---------- the effort level ----------

/** A working session whose running reply carries Low, with a channel that answers as `sendResult` and a screen that says `shown`. */
async function effortSetup({ working = true, sendResult = { status: 'queued' }, shown = true } = {}) {
  const input = makeInput();
  input.state.records = [{ type: 'user', timestamp: new Date(NOW - 90000).toISOString(), message: { role: 'user', content: 'go' } }, reply({ effort: 'low' })];
  if (working) input.state.row.state = input.state.row.row.state = 'working';
  input.state.sendResult = sendResult;
  input.state.sendDelay = 30;
  input.calls.looks = [];
  input.effortShown = async (sessionId, level) => { input.calls.looks.push(level); return shown; };
  return open({ input });
}

const effortOf = (panel) => { const facts = panel.got('composer.session').at(-1); return [facts.effort, facts.effortAsk || null]; };

test('effort mid-turn: pending at once, then the chosen level stays although the transcript has no record of it', async () => {
  const { t, panel, input, entry } = await effortSetup();
  try {
    assert.deepEqual(effortOf(panel), ['low', null]);
    panel.send({ v: 1, type: 'composer.effort', effort: 'high' });
    await waitFor(() => effortOf(panel)[1], 'pending');
    assert.deepEqual(effortOf(panel), ['low', { level: 'high', state: 'applying' }]);
    await waitFor(() => effortOf(panel)[0] === 'high', 'applied');
    assert.deepEqual(effortOf(panel), ['high', null]);
    assert.deepEqual([input.calls.send[0][1], input.calls.looks], ['/effort high', ['high']]);
    assert.deepEqual(notices(panel), ['Effort set to High. It applies from your next message; the running turn keeps the old level.']);
    // The running turn keeps its old level (CLI 2.1.357), and its reply is written afterwards: the choice stands.
    input.state.records.push(reply({ effort: 'low', timestamp: new Date(Date.now() + 1000).toISOString() }));
    await t.panels.composer.refresh(entry);
    assert.equal(effortOf(panel)[0], 'high');
    // A new turn answers with another level (changed in a terminal): the transcript tells the truth again.
    input.state.records.push({ type: 'user', timestamp: new Date(Date.now() + 2000).toISOString(), message: { role: 'user', content: 'more' } }, reply({ effort: 'medium', timestamp: new Date(Date.now() + 3000).toISOString() }));
    await t.panels.composer.refresh(entry);
    assert.equal(effortOf(panel)[0], 'medium');
  } finally {
    t.cleanup();
  }
});

test('effort that the CLI queues behind the turn: says so and stays pending until the transcript shows it', async () => {
  const { t, panel, input, entry } = await effortSetup({ shown: false });
  try {
    panel.send({ v: 1, type: 'composer.effort', effort: 'max' });
    await waitFor(() => (effortOf(panel)[1] || {}).state === 'queued', 'queued');
    assert.deepEqual(effortOf(panel), ['low', { level: 'max', state: 'queued' }]);
    assert.match(notices(panel).join(' '), /\/effort max/);
    input.state.records.push({ type: 'user', timestamp: new Date(Date.now() + 1000).toISOString(), message: { role: 'user', content: '<local-command-stdout>Set effort level to max (this session only): x</local-command-stdout>' } });
    await t.panels.composer.refresh(entry);
    assert.deepEqual(effortOf(panel), ['max', null]);
  } finally {
    t.cleanup();
  }
});

test('effort that cannot be applied: the pending choice goes, the old level is shown and the reason is said; an idle session needs no screen', async () => {
  const refused = await effortSetup({ sendResult: { status: 'refused', reason: 'waiting' } });
  try {
    refused.panel.send({ v: 1, type: 'composer.effort', effort: 'high' });
    await waitFor(() => notices(refused.panel).length === 1 && !effortOf(refused.panel)[1], 'refused');
    assert.equal(effortOf(refused.panel)[0], 'low');
  } finally {
    refused.t.cleanup();
  }
  const idle = await effortSetup({ working: false, sendResult: { status: 'sent' } });
  try {
    idle.panel.send({ v: 1, type: 'composer.effort', effort: 'xhigh' });
    await waitFor(() => effortOf(idle.panel)[0] === 'xhigh' && !effortOf(idle.panel)[1], 'applied');
    assert.deepEqual([idle.input.calls.looks, notices(idle.panel)], [[], []]);
  } finally {
    idle.t.cleanup();
  }
});

test('growth: a new reply updates the context ring within a second while the turn goes on', async () => {
  const input = makeInput();
  input.state.records = [reply()];
  input.state.row.state = input.state.row.row.state = 'working';
  const { t, panel, entry } = await open({ input });
  try {
    assert.equal(panel.got('composer.session').at(-1).tokens.used, 120015);
    input.state.records.push(reply({ message: { model: 'claude-haiku-5-5', usage: { input_tokens: 5, cache_read_input_tokens: 150000 } } }));
    t.panels.composer.onGrow(entry);
    await waitFor(() => panel.got('composer.session').at(-1).tokens.used === 150005, 'the ring');
  } finally {
    t.cleanup();
  }
});

// ---------- live state at transcript growth (latency) ----------

test('growth: the live state is read at once, the footer and the transcript line follow it, and a snapshot of the views poll does not undo it', async () => {
  const input = makeInput();
  const { t, panel, entry } = await open({ input });
  try {
    assert.equal(panel.got('composer.session').at(-1).working, false);
    input.state.row.state = 'working';
    input.state.row.row.state = 'working';
    t.panels.composer.onGrow(entry);
    await waitFor(() => panel.got('composer.session').at(-1).working === true, 'the footer says working');
    assert.equal(entry.working, true);
    t.panels.updateLive(entry, []);
    assert.equal(entry.working, true, 'a views snapshot that is older than the composer read is ignored');
    input.state.row.state = 'done';
    input.state.row.row.state = 'done';
    t.panels.composer.onGrow(entry);
    await waitFor(() => panel.got('composer.session').at(-1).working === false, 'the footer says idle');
    assert.equal(entry.working, false);
  } finally {
    t.cleanup();
  }
});

test('growth: reads never overlap and a burst of growth costs a bounded number of listings', async () => {
  const input = makeInput();
  const { t, entry } = await open({ input });
  try {
    let inFlight = 0;
    let overlapped = false;
    let reads = 0;
    const original = input.agentRow;
    input.agentRow = async (...args) => {
      reads += 1;
      inFlight += 1;
      overlapped = overlapped || inFlight > 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      inFlight -= 1;
      return original(...args);
    };
    for (let i = 0; i < 50; i += 1) t.panels.composer.onGrow(entry);
    await waitFor(() => !t.panels.composer.state(entry).live, 'the reads end');
    assert.equal(overlapped, false);
    assert.ok(reads <= 3, `50 growth events made ${reads} listings`);
  } finally {
    t.cleanup();
  }
});

test('growth in the middle of a turn: the CLI is asked at most once in 3 s, and the end of the turn at once', async () => {
  const input = makeInput();
  input.state.row.state = input.state.row.row.state = 'working';
  const { t, panel, entry } = await open({ input });
  try {
    assert.equal(entry.composer.facts.working, true);
    let fresh = 0;
    const original = input.agentRow;
    input.agentRow = async (id, options = {}) => {
      if (!options.maxAgeMs) fresh += 1;
      return original(id, options);
    };
    entry.tx = { inited: true, session: { turnOpen: true, turnState: () => ({ open: true, phase: 'run', since: 1, tokens: 0 }) } };
    for (let i = 0; i < 40; i += 1) {
      t.panels.composer.onGrow(entry);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.ok(fresh <= 1, `a second of growth made ${fresh} listings`);
    entry.tx.session.turnOpen = false;
    input.state.row.state = input.state.row.row.state = 'done';
    const at = Date.now();
    t.panels.composer.onGrow(entry);
    await waitFor(() => panel.got('composer.session').at(-1).working === false, 'the footer says idle');
    assert.ok(Date.now() - at < 1000, 'not at the next look');
  } finally {
    entry.tx = undefined;
    t.cleanup();
  }
});

test('a redraw of the views gives the open tabs the listing it was made from: none asks for another', async () => {
  const { t, input, entry } = await open();
  try {
    const ages = [];
    const original = input.agentRow;
    input.agentRow = async (id, options = {}) => { ages.push(options.maxAgeMs || 0); return original(id, options); };
    input.holder = async (id, options = {}) => { ages.push(options.maxAgeMs || 0); return null; };
    t.data.sessions = [{ ...input.state.row.row, name: 'Session 1' }];
    t.panels.sync();
    await waitFor(() => ages.length >= 2 && !entry.composer.live, 'the footer read');
    assert.ok(ages.every((age) => age > 0), `ages asked for: ${ages}`);
  } finally {
    t.cleanup();
  }
});

test('auto-compact window: saved under the model in the user settings by the hardened writer only on the page\'s choice; the footer says what applies and why; apply types /autocompact', async () => {
  const input = makeInput();
  input.state.records = [reply()];
  const { t, panel } = await open({ input });
  const saved = process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
  delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
  try {
    const managed = tempDir('test-managed-');
    t.panels.composer.managedDir = managed;
    const file = path.join(t.configDir, 'settings.json');
    fs.mkdirSync(t.configDir, { recursive: true });
    fs.writeFileSync(file, '{"model":"opus"}');
    const last = () => panel.got('composer.session').at(-1);
    const results = () => panel.got('composer.compactWindowResult');
    const choose = async (size, apply) => {
      const before = results().length;
      panel.send({ v: 1, type: 'composer.compactWindow', size, ...(apply ? { apply: true } : {}) });
      await waitFor(() => results().length > before, `the answer to ${size}`);
      const { size: asked, ok, text } = results().at(-1);
      return { size: asked, ok, text };
    };
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)));
    assert.deepEqual(last().compactWindow, { value: null, source: 'default', model: 'claude-haiku-5-5', saved: null, all: null, override: null, writable: true });
    assert.equal(fs.readFileSync(file, 'utf8'), '{"model":"opus"}', 'reading never writes');
    assert.deepEqual(await choose('150k'), { size: '150k', ok: true, text: '' });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { model: 'opus', modelSettings: { 'claude-haiku-5-5': { autoCompactWindow: 150000 } } });
    assert.equal(fs.readFileSync(`${file}.familiar-bak`, 'utf8'), '{"model":"opus"}');
    await waitFor(() => last().compactWindow.value === 150000, 'the footer reads the saved size');
    assert.deepEqual([last().compactWindow.source, last().compactWindow.saved, last().tokens.limit], ['user', '150k', 150000], 'the ring reads against the window');
    const kept = fs.readFileSync(file, 'utf8');
    assert.deepEqual(await choose('90k'), { size: '90k', ok: false, text: 'The CLI needs at least 100k tokens' });
    assert.deepEqual(await choose('lots'), { size: 'lots', ok: false, text: 'Type a size such as 500k, 1M or 250000' });
    assert.equal(fs.readFileSync(file, 'utf8'), kept, 'a refused size never reaches the writer');
    fs.writeFileSync(file, '{ // comment\n "model": "opus" }');
    const broken = await choose('200k');
    assert.deepEqual([broken.ok, broken.text], [false, 'The settings file is not plain JSON, so it was left as it is']);
    assert.equal(fs.readFileSync(file, 'utf8'), '{ // comment\n "model": "opus" }');
    fs.writeFileSync(file, '{}');
    fs.writeFileSync(path.join(managed, 'managed-settings.json'), JSON.stringify({ autoCompactWindow: 300000 }));
    assert.equal((await choose('400k')).ok, true, 'saved even when a higher scope decides, as /autocompact does');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).modelSettings['claude-haiku-5-5'].autoCompactWindow, 400000);
    // A poll between the two writes reads the managed value with nothing saved yet: only a read after both is waited for.
    await waitFor(() => last().compactWindow.override === 'managed' && last().compactWindow.saved === '400k', 'the managed value is said, and the saved one');
    assert.equal(last().compactWindow.value, 300000);
    process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = '250k';
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)));
    await waitFor(() => last().compactWindow.override === 'env', 'the variable is said');
    assert.deepEqual([last().compactWindow.value, last().compactWindow.source], [250000, 'env']);
    delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
    fs.rmSync(path.join(managed, 'managed-settings.json'));
    assert.equal(input.calls.send.length, 0, 'saving types nothing into the session');
    assert.equal((await choose('1m', true)).ok, true);
    await waitFor(() => input.calls.send.some(([, text]) => text === '/autocompact 1m'), 'apply types the command');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).modelSettings['claude-haiku-5-5'].autoCompactWindow, 1000000);
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
    else process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = saved;
    t.cleanup();
  }
});

test('auto-compact switch: off in the user settings is said and switched on only on the page\'s click, by the hardened writer; a managed file or a variable is named and never written', async () => {
  const input = makeInput();
  input.state.records = [reply()];
  const { t, panel } = await open({ input });
  const names = ['DISABLE_AUTO_COMPACT', 'DISABLE_COMPACT', 'CLAUDE_AUTOCOMPACT_PCT_OVERRIDE', 'CLAUDE_CODE_AUTO_COMPACT_WINDOW'];
  const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  for (const n of names) delete process.env[n];
  try {
    const managed = tempDir('test-managed-');
    t.panels.composer.managedDir = managed;
    const entry = t.panels.entries.get(sid(1));
    const file = path.join(t.configDir, 'settings.json');
    fs.mkdirSync(t.configDir, { recursive: true });
    const before = '{\n  "model": "opus",\n  "autoCompactEnabled": false,\n  "autoCompactWindow": 150000\n}\n';
    fs.writeFileSync(file, before);
    const last = () => panel.got('composer.session').at(-1);
    const results = () => panel.got('composer.autoCompactResult');
    const turn = async (on) => {
      const count = results().length;
      panel.send({ v: 1, type: 'composer.autoCompact', on });
      await waitFor(() => results().length > count, `the answer to ${on}`);
      const { on: asked, ok, text } = results().at(-1);
      return { on: asked, ok, text };
    };
    await t.panels.composer.refresh(entry);
    assert.deepEqual(last().autoCompact, { on: false, source: 'user', name: null, canToggle: true, scale: 'context', at: null });
    assert.equal(last().tokens.limit, 200000, 'off: the ring reads against the context, not the 150k window');
    assert.equal(fs.readFileSync(file, 'utf8'), before, 'reading never writes');
    assert.deepEqual(await turn(true), { on: true, ok: true, text: '' });
    assert.equal(fs.readFileSync(file, 'utf8'), before.replace('false', 'true'), 'only the switch changed, in place');
    assert.equal(fs.readFileSync(`${file}.familiar-bak`, 'utf8'), before, 'a first copy');
    await waitFor(() => last().autoCompact.on === true, 'the footer reads the switch again');
    assert.deepEqual([last().autoCompact.scale, last().tokens.limit], ['window', 150000], 'on: the ring reads against the window');
    const onText = fs.readFileSync(file, 'utf8');
    assert.equal((await turn(true)).ok, true, 'already on: answered, nothing written');
    assert.equal(fs.readFileSync(file, 'utf8'), onText);

    fs.writeFileSync(path.join(managed, 'managed-settings.json'), JSON.stringify({ autoCompactEnabled: false }));
    await t.panels.composer.refresh(entry);
    assert.deepEqual(last().autoCompact, { on: false, source: 'managed', name: null, canToggle: false, scale: 'context', at: null });
    assert.deepEqual([(await turn(true)).ok, fs.readFileSync(file, 'utf8')], [false, onText], 'managed decides: the user file is not written');
    fs.rmSync(path.join(managed, 'managed-settings.json'));

    process.env.DISABLE_AUTO_COMPACT = '1';
    await t.panels.composer.refresh(entry);
    assert.deepEqual([last().autoCompact.on, last().autoCompact.source, last().autoCompact.name, last().autoCompact.canToggle], [false, 'env', 'DISABLE_AUTO_COMPACT', false]);
    assert.equal((await turn(true)).ok, false);
    assert.equal(fs.readFileSync(file, 'utf8'), onText, 'a variable decides: nothing written');
    delete process.env.DISABLE_AUTO_COMPACT;

    fs.writeFileSync(file, '{ // comment\n "autoCompactEnabled": true }');
    await t.panels.composer.refresh(entry);
    assert.equal(last().autoCompact.canToggle, false, 'a file that is not plain JSON is not offered');
    assert.equal(input.calls.send.length, 0, 'nothing is typed into the session');
  } finally {
    for (const n of names) {
      if (saved[n] === undefined) delete process.env[n];
      else process.env[n] = saved[n];
    }
    t.cleanup();
  }
});

test('cache lifetime: the choice is written to the CLI user settings with the hardened writer; the footer reports the setting; nothing is typed into the session', async () => {
  const { t, panel, input, entry } = await open({ setup: { cli: () => ({ ok: true, version: '2.1.353' }) } });
  try {
    const file = path.join(t.configDir, 'settings.json');
    fs.mkdirSync(t.configDir, { recursive: true });
    fs.writeFileSync(file, '{"model":"opus"}');
    assert.deepEqual([panel.got('composer.session')[0].ttlSupported, panel.got('composer.session')[0].ttlSetting, panel.got('composer.session')[0].ttlLocked], [true, null, false]);
    panel.send({ v: 1, type: 'composer.cacheTtl', ttl: '5m' });
    await waitFor(() => fs.existsSync(`${file}.familiar-bak`) && fs.readFileSync(file, 'utf8').includes('promptCacheTtl'), 'the setting and the backup');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { model: 'opus', promptCacheTtl: '5m' });
    assert.equal(fs.readFileSync(`${file}.familiar-bak`, 'utf8'), '{"model":"opus"}');
    await waitFor(() => panel.got('composer.session').some((m) => m.ttlSetting === '5m'), 'the footer reports the setting');
    const before = fs.statSync(file).mtimeMs;
    panel.send({ v: 1, type: 'composer.cacheTtl', ttl: '5m' });
    await flush();
    await flush();
    assert.equal(fs.statSync(file).mtimeMs, before, 'an unchanged choice writes nothing');
    panel.send({ v: 1, type: 'composer.cacheTtl', ttl: '1h' });
    await waitFor(() => JSON.parse(fs.readFileSync(file, 'utf8')).promptCacheTtl === '1h', 'the second choice').catch((error) => {
      // Timed out once on the Windows runner: say what the panel was told and what the file holds.
      throw new Error(`${error.message}: ${JSON.stringify({ notices: notices(panel), results: panel.got('composer.cacheTtlResult'), file: fs.readFileSync(file, 'utf8') })}`);
    });
    panel.send({ v: 1, type: 'composer.cacheTtl', ttl: '90m' });
    await flush();
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).promptCacheTtl, '1h', 'a value the CLI does not accept never reaches the writer');
    fs.writeFileSync(file, '{ // comment\n "model": "opus" }');
    panel.send({ v: 1, type: 'composer.cacheTtl', ttl: '5m' });
    await waitFor(() => notices(panel).some((n) => /not plain JSON/.test(n)), 'the note');
    assert.equal(fs.readFileSync(file, 'utf8'), '{ // comment\n "model": "opus" }');
    assert.equal(input.calls.send.length, 0, 'the choice types nothing into the session');
    assert.ok(entry);
  } finally {
    t.cleanup();
  }
});

test('cache lifetime: not offered, and nothing written, for a CLI older than 2.1.242 or while an environment variable pins it', async () => {
  const old = await open({ setup: { cli: () => ({ ok: true, version: '2.1.241' }) } });
  try {
    assert.equal(old.panel.got('composer.session')[0].ttlSupported, false);
    old.panel.send({ v: 1, type: 'composer.cacheTtl', ttl: '1h' });
    await flush();
    await flush();
    assert.equal(fs.existsSync(path.join(old.t.configDir, 'settings.json')), false);
  } finally {
    old.t.cleanup();
  }
  process.env.FORCE_PROMPT_CACHING_5M = '1';
  const pinned = await open({ setup: { cli: () => ({ ok: true, version: '2.1.353' }) } });
  try {
    assert.equal(pinned.panel.got('composer.session')[0].ttlLocked, true);
    pinned.panel.send({ v: 1, type: 'composer.cacheTtl', ttl: '1h' });
    await flush();
    await flush();
    assert.equal(fs.existsSync(path.join(pinned.t.configDir, 'settings.json')), false);
  } finally {
    delete process.env.FORCE_PROMPT_CACHING_5M;
    pinned.t.cleanup();
  }
});

test('cache lifetime: a settings file that keeps changing while it is saved gets its own note and nothing else happens', async () => {
  const { t, panel, input } = await open({ setup: { cli: () => ({ ok: true, version: '2.1.353' }) } });
  const claudeSettings = require('../../src/core/claude-settings');
  const real = claudeSettings.write;
  claudeSettings.write = async () => ({ ok: false, reason: 'changed' });
  try {
    panel.send({ v: 1, type: 'composer.cacheTtl', ttl: '5m' });
    await waitFor(() => notices(panel).some((n) => /kept changing while it was saved/.test(n)), 'the note');
    assert.equal(input.calls.send.length, 0);
  } finally {
    claudeSettings.write = real;
    t.cleanup();
  }
});

// L-1: the host refuses, whatever the page believes.
test('security: a read-only session gets nothing written, sent or queued; the text goes back to the box', async () => {
  const { t, panel, input } = await open();
  try {
    await flush();
    const composer = t.panels.composer.state(t.panels.entries.get(sid(1)));
    composer.facts = { ...composer.facts, readOnly: true, sendContinues: false, claudePanel: null };
    panel.send({ v: 1, type: 'composer.send', text: 'hello', clientId: 'ro1', attachments: [] });
    await waitFor(() => panel.got('input.refused').length > 0, 'the refusal');
    assert.deepEqual(panel.got('input.refused').map((m) => [m.clientId, m.reason]), [['ro1', 'readonly']]);
    assert.equal(input.calls.send.length, 0);
  } finally {
    t.cleanup();
  }
});

test('the sweep keeps an old file that any transcript names, records its owner, and deletes nothing when the transcripts cannot be listed', async () => {
  const t = setup({ input: makeInput() });
  try {
    const { ATTACHMENT_KEEP_DAYS } = require('../../src/vscode/panel-composer');
    await flush();
    await flush();
    const storage = path.join(t.context.globalStorageUri.fsPath, 'attachments');
    fs.mkdirSync(storage, { recursive: true });
    const when = new Date(Date.now() - (ATTACHMENT_KEEP_DAYS + 1) * 24 * 60 * 60 * 1000);
    const names = ['paste-000000000000000a.png', 'paste-000000000000000b.png'];
    for (const name of names) {
      fs.writeFileSync(path.join(storage, name), 'x');
      fs.utimesSync(path.join(storage, name), when, when);
    }
    const projects = path.join(t.panels.composer.configDir, 'projects');
    fs.rmSync(projects, { recursive: true, force: true });
    await t.panels.composer.sweep();
    assert.deepEqual(fs.readdirSync(storage).sort(), names, 'nothing is known, so nothing goes');
    fs.mkdirSync(path.join(projects, '-w'), { recursive: true });
    // A fork or a session whose send recorded no owner: only the text says it needs the file.
    fs.writeFileSync(path.join(projects, '-w', `${sid(9)}.jsonl`), JSON.stringify({ type: 'user', message: { content: `@${path.join(storage, names[0])}` } }));
    await t.context.globalState.update('familiar.attachmentOwners', { [names[0]]: sid(1) });
    await t.panels.composer.sweep();
    assert.deepEqual(fs.readdirSync(storage), [names[0]]);
    assert.deepEqual(t.context.globalState.get('familiar.attachmentOwners'), { [names[0]]: sid(9) });
  } finally {
    t.cleanup();
  }
});

test('a sent message taken up again with one more sentence is written as the original plus the sentence; a file that is gone is never attached', async () => {
  const input = makeInput();
  const t = setup({ input });
  try {
    const storage = path.join(t.context.globalStorageUri.fsPath, 'attachments');
    fs.mkdirSync(storage, { recursive: true });
    const pasted = path.join(storage, 'paste-0123456789abcdef.png');
    const doc = path.join(storage, 'drop-0123456789abcdef', 'notes.pdf');
    fs.mkdirSync(path.dirname(doc));
    fs.writeFileSync(pasted, PNG);
    fs.writeFileSync(doc, 'x');
    const original = `[Image #1] look\n@${pasted}\n@${doc}`;
    const tr = new Transcript();
    tr.user('go');
    tr.text('ok');
    tr.midTurn(original);
    tr.text('done');
    const project = path.join(t.configDir, 'projects', '-work-docs');
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, `${sid(1)}.jsonl`), tr.text_());
    const panel = await t.open(1);
    await waitFor(() => panel.got('transcript.init').some((m) => m.n), 'the transcript');

    panel.send({ v: 1, type: 'recall.want', below: null, count: 10 });
    await waitFor(() => panel.got('recall.page').length, 'the recall page');
    const [item] = panel.got('recall.page')[0].items;
    assert.equal(item.text, '[Image #1] look', 'no path in the box');
    assert.deepEqual(item.files, [{ kind: 'image', name: 'paste-0123456789abcdef.png', token: 1 }, { kind: 'file', name: 'notes.pdf' }]);

    panel.send({ v: 1, type: 'composer.reuse', ref: 'r1', i: item.i });
    await waitFor(() => panel.got('composer.attached').length === 2, 'both files attached');
    const ids = ['r1-0', 'r1-1'].map((ref) => panel.got('composer.attached').find((m) => m.ref === ref).id);
    panel.send({ v: 1, type: 'composer.send', text: `${item.text}\nand one more`, clientId: 'c1', attachments: ids });
    await waitFor(() => input.calls.send.length, 'the send');
    assert.equal(input.calls.send[0][1], `[Image #1] look\nand one more\n@${pasted}\n@${doc}`);
    assert.ok(fs.existsSync(pasted), 'the file of the first message stays');

    panel.send({ v: 1, type: 'composer.reuse', ref: 'p1', text: `${original}\n@/elsewhere/key.png` });
    await waitFor(() => panel.got('composer.reused').some((m) => m.ref === 'p1'), 'the paste');
    const paste = panel.got('composer.reused').find((m) => m.ref === 'p1');
    assert.equal(paste.text, '[Image #1] look\n@/elsewhere/key.png', 'a path that is not ours stays visible');
    assert.equal(paste.chips.length, 2);

    fs.rmSync(pasted);
    panel.send({ v: 1, type: 'composer.reuse', ref: 'r2', i: item.i });
    await waitFor(() => panel.got('composer.reused').some((m) => m.ref === 'r2'), 'the second reuse');
    assert.deepEqual(panel.got('composer.reused').find((m) => m.ref === 'r2').chips.map((c) => Boolean(c.gone)), [true, false]);
    await waitFor(() => panel.got('composer.attached').some((m) => m.ref === 'r2-1'), 'the other file');
    assert.ok(!panel.got('composer.attached').some((m) => m.ref === 'r2-0'));
  } finally {
    t.cleanup();
  }
});
