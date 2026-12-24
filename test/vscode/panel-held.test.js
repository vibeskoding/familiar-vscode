'use strict';
// The Familiar panel of a session the Claude Code panel holds: the banner facts, Continue here, Send delivering exactly once, and the
// tab closing live. The hold is a stand-in (test/vscode/claude-hold.test.js tests the real one); no CLI, no real ~/.claude.
const test = require('node:test');
const assert = require('node:assert/strict');
const { waitFor } = require('./harness');
const { cleanup } = require('../core/helpers');
const { setup, sid } = require('./panel-fixture');
const { DEAD_PID } = require('./folders-fixture');

test.after(cleanup);

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

async function open({ where = 'here', tab = true, outcome = { ok: true } } = {}) {
  const world = { held: { where, tab: tab ? {} : undefined, row: { pid: DEAD_PID } }, holder: 'Claude Code', row: undefined, outcome, sent: [], continued: [], shown: [], release: undefined, gate: undefined };
  const input = {
    available: true,
    agentRow: async () => world.row,
    records: async () => [],
    holder: async () => world.holder,
    commands: async () => undefined,
    send: async (sessionId, text, options) => { world.sent.push([text, options.clientId]); return { status: 'sent' }; },
    poll: async () => undefined,
  };
  const t = setup({ input });
  t.panels.composer.claudeHold = {
    inspect: async () => world.held,
    showTab: async (id) => { world.shown.push(id); },
    continueHere: async (session) => {
      world.continued.push(session.sessionId);
      await world.gate;
      if (world.outcome.ok) {
        Object.assign(world, { held: null, holder: null, row: { jobId: 'aa000001', state: 'done', row: { id: 'aa000001', kind: 'background', pid: 7, state: 'done', sessionId: sid(1) } } });
      }
      return world.outcome;
    },
  };
  const panel = await t.open(1);
  await waitFor(() => panel.got('composer.session').some((m) => m.claudePanel), 'the held facts');
  const facts = () => panel.got('composer.session').at(-1);
  const send = (text, clientId) => panel.send({ v: 1, type: 'composer.send', text, clientId, attachments: [] });
  return { t, panel, world, facts, send };
}

test('held by this window: the page is told, typing may send, and opening starts nothing', async () => {
  const w = await open();
  try {
    const f = w.facts();
    assert.deepEqual([f.claudePanel, f.sendContinues, f.readOnly], [{ where: 'here', tab: true }, true, true]);
    assert.deepEqual(w.world.continued, []);
    w.panel.send({ v: 1, type: 'session.showTab' });
    await waitFor(() => w.world.shown.length === 1, 'show tab');
  } finally {
    w.t.cleanup();
  }
});

for (const [name, options] of [['another window', { where: 'other', tab: false }], ['this window with no tab found', { tab: false }]]) {
  test(`held by ${name}: no Continue here by Send, and nothing is written`, async () => {
    const w = await open(options);
    try {
      assert.equal(w.facts().sendContinues, false);
    } finally {
      w.t.cleanup();
    }
  });
}

test('Send continues the session first and delivers each message exactly once, in order, with one Continue here', async () => {
  const w = await open();
  try {
    let go;
    w.world.gate = new Promise((resolve) => { go = resolve; });
    w.send('first', 'c1');
    w.send('second', 'c2');
    await settle();
    assert.deepEqual(w.world.sent, [], 'nothing is written before the job is there');
    go();
    await waitFor(() => w.world.sent.length === 2, 'both messages');
    await settle();
    assert.deepEqual(w.world.sent, [['first', 'c1'], ['second', 'c2']]);
    assert.deepEqual(w.world.continued, [sid(1)]);
    await waitFor(() => w.facts().claudePanel === null, 'the banner gone');
  } finally {
    w.t.cleanup();
  }
});

for (const reason of ['cancelled', 'notExited', 'failed']) {
  test(`Send when Continue here ends ${reason}: the text goes back to the box and nothing is written`, async () => {
    const w = await open({ outcome: { ok: false, reason } });
    try {
      w.send('keep me', 'c1');
      await waitFor(() => w.panel.got('input.refused').length === 1, 'the text back');
      assert.equal(w.panel.got('input.refused')[0].clientId, 'c1');
      assert.deepEqual(w.world.sent, []);
      assert.equal(w.panel.got('composer.notice').length, reason === 'cancelled' ? 0 : 1);
    } finally {
      w.t.cleanup();
    }
  });
}

test('the Continue here button runs the same hand-over', async () => {
  const w = await open();
  try {
    w.panel.send({ v: 1, type: 'session.takeover' });
    await waitFor(() => w.world.continued.length === 1 && w.facts().claudePanel === null, 'continued');
    assert.equal(w.facts().readOnly, false);
  } finally {
    w.t.cleanup();
  }
});

test('the tab closed by another route: the banner goes without a reload, and Send then continues the saved session and delivers once', async () => {
  const w = await open();
  try {
    Object.assign(w.world, { held: null, holder: null });
    w.t.fake.state.tabsChanged.fire({ opened: [], closed: [{}], changed: [] });
    await waitFor(() => w.facts().claudePanel === null, 'the banner gone');
    assert.deepEqual([w.facts().readOnly, w.facts().sendContinues], [false, true]);
    w.send('after', 'c1');
    await waitFor(() => w.world.sent.length === 1, 'delivered');
    assert.equal(w.world.continued.length, 1);
  } finally {
    w.t.cleanup();
  }
});
