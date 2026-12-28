'use strict';
// An old session in the Familiar panel: no running job (finished, stopped, or not listed at all). Send continues it in the background under
// its own id first, or the page is told why it cannot; a session a terminal holds is never continued. Fake input and hand-over, a fake
// config tree under .cache: no CLI, no real ~/.claude.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { cleanup, tempDir } = require('../core/helpers');
const model = require('../../src/core/model');
const { setup, sid } = require('./panel-fixture');

test.after(cleanup);

const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
const liveRow = () => ({ jobId: 'aa000001', state: 'done', row: { id: 'aa000001', kind: 'background', pid: 7, state: 'done', sessionId: sid(1) } });

/** A config tree with the transcript of session 1 in the project folder of `cwd`. */
function conversation(configDir, cwd, recordCwd = cwd) {
  const dir = path.join(configDir, 'projects', model.encodeProjectDir(cwd));
  fs.mkdirSync(dir, { recursive: true });
  const line = { type: 'user', cwd: recordCwd, sessionId: sid(1), timestamp: new Date().toISOString(), message: { role: 'user', content: 'an old message' } };
  fs.writeFileSync(path.join(dir, `${sid(1)}.jsonl`), `${JSON.stringify(line)}\n`);
}

async function open({ cwd = tempDir('old-cwd-'), saved = true, holder = null, row, listingFails = false, outcome = { ok: true } } = {}) {
  const configDir = path.join(tempDir('old-config-'), 'claude');
  fs.mkdirSync(configDir, { recursive: true });
  if (saved) conversation(configDir, cwd);
  const world = { row, holder, listingFails, outcome, sent: [], continued: [], retried: [] };
  const input = {
    available: true,
    agentRow: async () => {
      if (world.listingFails) throw new Error('claude agents failed');
      return world.row;
    },
    records: async () => [],
    holder: async () => world.holder,
    commands: async () => undefined,
    send: async (sessionId, text, options) => {
      world.sent.push([text, options && options.clientId]);
      return world.row ? { status: 'sent' } : { status: 'noLive' };
    },
    retry: async (clientId) => {
      world.retried.push([clientId, Boolean(world.row)]);
      return { status: 'sent' };
    },
    poll: async () => undefined,
  };
  const t = setup({ input, configDir });
  t.panels.composer.claudeHold = {
    inspect: async () => null,
    showTab: async () => undefined,
    continueHere: async (session) => {
      world.continued.push([session.sessionId, session.cwd]);
      if (world.outcome.ok) world.row = liveRow();
      return world.outcome;
    },
  };
  const panel = await t.open(1, { cwd });
  const entry = t.panels.entries.get(sid(1));
  await waitFor(() => entry.composer && entry.composer.facts, 'the footer facts');
  const facts = () => panel.got('composer.session').at(-1);
  const send = (text, clientId) => panel.send({ v: 1, type: 'composer.send', text, clientId, attachments: [] });
  return { t, panel, entry, world, facts, send, cwd, configDir };
}

for (const [name, options] of [['finished or stopped job with no process', {}], ['saved session that claude agents does not list', {}]]) {
  test(`${name}: Send is offered and continues the session once, then delivers in order`, async () => {
    const w = await open(options);
    try {
      assert.deepEqual([w.facts().live, w.facts().sendContinues, w.facts().blocked, w.facts().readOnly], [false, true, null, false]);
      assert.deepEqual(w.world.continued, [], 'opening starts nothing');
      w.send('first', 'c1');
      w.send('second', 'c2');
      await waitFor(() => w.world.sent.length === 2, 'both messages');
      assert.deepEqual(w.world.sent, [['first', 'c1'], ['second', 'c2']]);
      assert.equal(w.world.continued[0][1], w.cwd, 'continued in the folder of the conversation');
      assert.equal(w.panel.got('input.refused').length, 0);
    } finally {
      w.t.cleanup();
    }
  });
}

/** Holds the listing read of the next look at the session until the returned function is called: a slow first resume check. */
function slowNextLook(w) {
  const input = w.t.panels.composer.input;
  const real = input.agentRow;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  input.agentRow = async (...args) => {
    input.agentRow = real;
    await held;
    return real(...args);
  };
  return release;
}

test('the order of two messages is the order they were sent in, even when the first resume check is slow: one resume, each written once', async () => {
  const w = await open();
  try {
    const release = slowNextLook(w);
    w.send('first', 'c1');
    w.send('second', 'c2');
    await settle();
    assert.deepEqual(w.world.sent, [], 'the second waits for the first');
    release();
    await waitFor(() => w.world.sent.length === 2, 'both messages');
    await settle();
    assert.deepEqual(w.world.sent, [['first', 'c1'], ['second', 'c2']]);
    assert.equal(w.world.continued.length, 1);
  } finally {
    w.t.cleanup();
  }
});

test('the resume fails: the messages waiting behind go back too, with no second attempt, and the next one tries again', async () => {
  const w = await open({ outcome: { ok: false, reason: 'failed' } });
  try {
    const release = slowNextLook(w);
    w.send('first', 'c1');
    w.send('second', 'c2');
    await settle();
    release();
    await waitFor(() => w.panel.got('input.refused').length === 2, 'both texts back');
    assert.deepEqual(w.panel.got('input.refused').map((m) => m.clientId), ['c1', 'c2']);
    assert.deepEqual([w.world.sent, w.world.continued.length], [[], 1]);
    w.world.outcome = { ok: true };
    w.send('third', 'c3');
    await waitFor(() => w.world.sent.length === 1, 'sent');
    assert.deepEqual([w.world.sent, w.world.continued.length], [[['third', 'c3']], 2]);
  } finally {
    w.t.cleanup();
  }
});

test('Retry and then a new message: the retried one is written first', async () => {
  const w = await open();
  try {
    const order = [];
    const input = w.t.panels.composer.input;
    const { send, retry } = input;
    input.send = (...args) => { order.push(args[2].clientId); return send(...args); };
    input.retry = (clientId) => { order.push(clientId); return retry(clientId); };
    const release = slowNextLook(w);
    w.panel.send({ v: 1, type: 'composer.retry', clientId: 'c1' });
    w.send('second', 'c2');
    await settle();
    release();
    await waitFor(() => order.length === 2, 'both');
    assert.deepEqual(order, ['c1', 'c2']);
    assert.equal(w.world.continued.length, 1);
  } finally {
    w.t.cleanup();
  }
});

test('a message sent after the job is listed but before the hand-over returned does not overtake the first', async () => {
  const w = await open();
  try {
    let finish;
    const done = new Promise((resolve) => { finish = resolve; });
    w.t.panels.composer.claudeHold.continueHere = async () => {
      w.world.row = liveRow();
      await done;
      return { ok: true };
    };
    w.send('first', 'c1');
    await waitFor(() => w.world.row, 'the job listed');
    w.send('second', 'c2');
    await settle();
    assert.deepEqual(w.world.sent, [], 'both wait for the hand-over');
    finish();
    await waitFor(() => w.world.sent.length === 2, 'both messages');
    assert.deepEqual(w.world.sent, [['first', 'c1'], ['second', 'c2']]);
  } finally {
    w.t.cleanup();
  }
});

test('the job ended after the footer was read: Send continues it instead of saying there is no live session', async () => {
  const w = await open({ row: liveRow() });
  try {
    assert.equal(w.facts().live, true);
    w.world.row = undefined;
    w.send('still here', 'c1');
    await waitFor(() => w.world.sent.length === 1, 'delivered');
    assert.equal(w.world.continued.length, 1);
    assert.equal(w.panel.got('input.refused').length, 0);
  } finally {
    w.t.cleanup();
  }
});

/** The job ends between the composer's look and the channel's write: the next `times` sends find no live job and write nothing. */
function endsBeforeWrite(w, times = 1) {
  const input = w.t.panels.composer.input;
  const real = input.send;
  w.world.noLive = [];
  input.send = async (sessionId, text, options) => {
    if (w.world.noLive.length >= times) return real(sessionId, text, options);
    w.world.row = undefined;
    w.world.noLive.push([text, options && options.clientId]);
    return { status: 'noLive' };
  };
}

test('the job ended between the look and the write (noLive, nothing written): Send continues the session and writes the message once', async () => {
  const w = await open({ row: liveRow() });
  try {
    endsBeforeWrite(w);
    w.send('still here', 'c1');
    w.send('and this', 'c2');
    await waitFor(() => w.world.sent.length === 2, 'delivered');
    await settle();
    assert.deepEqual(w.world.noLive, [['still here', 'c1']], 'the first try wrote nothing');
    assert.deepEqual(w.world.sent, [['still here', 'c1'], ['and this', 'c2']], 'each written once, in order');
    assert.equal(w.world.continued.length, 1);
    assert.equal(w.panel.got('input.refused').length, 0);
  } finally {
    w.t.cleanup();
  }
});

test('noLive and the session cannot be continued, or is still not live after it: the text goes back, with one more try at most', async () => {
  const held = await open({ row: liveRow() });
  try {
    endsBeforeWrite(held);
    held.world.holder = 'a terminal';
    held.send('mine', 'c1');
    await waitFor(() => held.panel.got('input.refused').length === 1, 'the text back');
    assert.deepEqual([held.world.sent, held.world.continued.length], [[], 0], 'a session a terminal holds is never continued');
  } finally {
    held.t.cleanup();
  }
  const gone = await open({ row: liveRow() });
  try {
    endsBeforeWrite(gone, 2);
    gone.send('mine', 'c1');
    await waitFor(() => gone.panel.got('input.refused').length === 1, 'the text back');
    await settle();
    assert.deepEqual(gone.world.noLive, [['mine', 'c1'], ['mine', 'c1']], 'one more try, no third');
    assert.deepEqual([gone.world.sent, gone.world.continued.length], [[], 1]);
  } finally {
    gone.t.cleanup();
  }
});

// Security review 2026-12-25 (L1): the second try continues the tab's session as it is then, so it goes on only while the tab still shows the
// session the message was written to; another session is never continued (nor its Claude Code tab closed) for it.
test('noLive and the tab moved to another session meanwhile: nothing is continued and the text goes back', async () => {
  const w = await open({ row: liveRow() });
  try {
    endsBeforeWrite(w);
    // The tab moves to another session while the second try looks at the one the message was written to.
    const input = w.t.panels.composer.input;
    const real = input.agentRow;
    input.agentRow = async (...args) => {
      const row = await real(...args);
      if (w.world.noLive.length) w.entry.state.sessionId = sid(2);
      return row;
    };
    w.send('mine', 'c1');
    await waitFor(() => w.panel.got('input.refused').length === 1, 'the text back');
    await settle();
    assert.deepEqual([w.world.continued, w.world.sent], [[], []], 'no session continued, nothing written');
  } finally {
    w.t.cleanup();
  }
});

test('held by a terminal and no job to type into: no take over is offered, Send is refused and nothing is continued', async () => {
  const w = await open({ holder: 'a terminal' });
  try {
    assert.deepEqual([w.facts().readOnly, w.facts().canTakeOver, w.facts().sendContinues], [true, false, false]);
    w.panel.send({ v: 1, type: 'session.takeover' });
    await settle();
    assert.equal(w.facts().readOnly, true, 'a take over cannot open a box that could not send');
    w.send('no fork', 'c1');
    await waitFor(() => w.panel.got('input.refused').length === 1, 'the text back');
    assert.deepEqual([w.world.sent, w.world.continued], [[], []]);
  } finally {
    w.t.cleanup();
  }
});

test('a terminal took the session after the footer was read: Send does not continue it', async () => {
  const w = await open();
  try {
    w.world.holder = 'a terminal';
    w.send('no fork', 'c1');
    await waitFor(() => w.panel.got('input.refused').length === 1, 'the text back');
    assert.equal(w.panel.got('input.refused')[0].reason, 'readonly');
    assert.deepEqual([w.world.sent, w.world.continued], [[], []]);
  } finally {
    w.t.cleanup();
  }
});

for (const [blocked, options, command] of [
  ['noConversation', { saved: false }, 'familiar.newSession'],
  ['noFolder', { cwd: path.resolve('gone-folder-of-an-old-session') }, 'familiar.moveToFolder'],
  ['cli', { listingFails: true }, 'workbench.action.openSettings'],
]) {
  test(`${blocked}: the page is told why, Send is off, and the one action runs`, async () => {
    const w = await open(options);
    try {
      assert.deepEqual([w.facts().blocked, w.facts().sendContinues, w.facts().live], [blocked, false, false]);
      w.send('keep me', 'c1');
      await waitFor(() => w.panel.got('input.refused').length === 1, 'the text back');
      assert.deepEqual([w.world.sent, w.world.continued], [[], []]);
      w.panel.send({ v: 1, type: 'session.fix' });
      await waitFor(() => w.t.fake.state.executed.some(([id]) => id === command), command);
    } finally {
      w.t.cleanup();
    }
  });
}

test('the conversation is kept under another folder than the tab has: it is continued there', async () => {
  const real = tempDir('old-moved-');
  const w = await open({ saved: false });
  try {
    conversation(w.configDir, real);
    await w.t.panels.composer.refresh(w.entry, { maxAgeMs: 0 });
    assert.deepEqual([w.facts().blocked, w.facts().sendContinues], [null, true]);
    w.send('there', 'c1');
    await waitFor(() => w.world.sent.length === 1, 'delivered');
    assert.equal(w.world.continued[0][1], real);
  } finally {
    w.t.cleanup();
  }
});

test('a copy under a new id: nothing is written, the text goes back and the note says so', async () => {
  const w = await open({ outcome: { ok: false, reason: 'forked' } });
  try {
    w.send('keep me', 'c1');
    await waitFor(() => w.panel.got('input.refused').length === 1, 'the text back');
    assert.deepEqual(w.world.sent, []);
    assert.match(w.panel.got('composer.notice').at(-1).text, /copy/);
  } finally {
    w.t.cleanup();
  }
});

test('Retry of a message on a session whose job ended continues it first', async () => {
  const w = await open();
  try {
    w.panel.send({ v: 1, type: 'composer.retry', clientId: 'c1' });
    await waitFor(() => w.world.retried.length === 1, 'retried');
    assert.deepEqual(w.world.retried, [['c1', true]]);
    assert.equal(w.world.continued.length, 1);
  } finally {
    w.t.cleanup();
  }
});

/** Keep one message above the box, as Not sent, and play Send now or Retry on it. */
async function clickKept(w, action) {
  const { composer } = w.t.panels;
  composer.queue.wait(w.entry, { id: 'k1', text: 'kept', files: [], named: [], at: Date.now(), unsent: true });
  if (action === 'Send now') await composer.queue.sendNow(w.entry, 'k1');
  else await composer.retry(w.entry, { clientId: 'k1' });
  return w.panel.got('composer.notice').map((m) => m.text);
}

for (const action of ['Send now', 'Retry']) {
  test(`${action} on a session that cannot be continued or is held elsewhere says why, once, and types nothing`, async () => {
    const cases = [
      [{ cwd: path.resolve('a-folder-that-is-gone') }, "This session's folder no longer exists, so it cannot continue there."],
      [{ saved: false }, 'This session has no saved conversation to continue.'],
      [{ holder: 'a terminal' }, 'Open in a terminal. You can read it here. To send, exit it there first.'],
      [{ holder: 'Claude Code' }, 'Close the chat in the Claude Code panel first'],
    ];
    for (const [options, said] of cases) {
      const w = await open(options);
      try {
        assert.deepEqual(await clickKept(w, action), [said]);
        assert.deepEqual([w.world.sent, w.world.retried, w.world.continued], [[], [], []]);
        assert.ok(w.t.panels.composer.queue.holds(w.entry, 'k1'), 'the message stays');
      } finally {
        w.t.cleanup();
      }
    }
  });
}

test('a message with a file whose session could not be continued comes back with its file', async () => {
  const w = await open({ outcome: { ok: false, reason: 'failed' } });
  try {
    const file = path.join(tempDir('old-file-'), 'notes.md');
    fs.writeFileSync(file, 'x');
    const added = w.t.panels.composer.state(w.entry).attachments.add(file);
    const lists = w.panel.got('composer.attachments').length;
    w.panel.send({ v: 1, type: 'composer.send', text: 'with a file', clientId: 'c1', attachments: [added.id] });
    await waitFor(() => w.panel.got('input.refused').length === 1, 'the text back');
    assert.deepEqual(w.panel.got('composer.attachments').slice(lists).map((m) => m.items), [[added]]);
  } finally {
    w.t.cleanup();
  }
});
