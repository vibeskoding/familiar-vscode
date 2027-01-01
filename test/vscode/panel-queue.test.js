'use strict';
// The held queue on the host: a message sent during a turn is held as its own item, sent when the turn ends (one per turn, in order), never into a
// waiting or read-only session, kept across a reload, and handled per item (send now, edit, remove with undo). Fake editor, fake input channel.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { cleanup, tempDir } = require('../core/helpers');
const { setup, sid, DOCS } = require('./panel-fixture');
const { PanelQueue, HOLD_MS, UNDO_KEEP_MS, QUEUE_KEY } = require('../../src/vscode/panel-queue');

test.after(cleanup);

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** An input channel on fakes: the row is whatever `world.row` says, every send is recorded. */
function makeInput() {
  const world = { state: 'working', waitingFor: undefined, results: [], sends: [], poll: 0 };
  const rowOf = () => ({ jobId: 'aa000001', cwd: DOCS, state: world.state, waitingFor: world.waitingFor, row: { id: 'aa000001', kind: 'background', pid: 7, state: world.state, sessionId: sid(1), cwd: DOCS, waitingFor: world.waitingFor } });
  const input = {
    available: true, world, tracking: false,
    agentRow: async () => rowOf(),
    records: async () => [],
    commands: async () => undefined,
    send: async (sessionId, text, options) => { world.sends.push([text, options && options.clientId]); return world.results.shift() || { status: 'sent' }; },
    stop: async () => 'stopped', retry: async () => ({ status: 'sent' }), pressMode: async () => 'sent', reveal: async () => 'shown', rewind: async () => 'shown', addDir: async () => ({ status: 'sent' }),
    poll: async () => { world.poll += 1; },
  };
  return input;
}

const sendMsg = (panel, text, id, attachments = []) => panel.send({ v: 1, type: 'composer.send', text, clientId: id, attachments, queue: true });
const lastItems = (panel) => (panel.got('queue.items').at(-1) || { items: [] }).items;
const ids = (panel) => lastItems(panel).map((i) => i.id);

async function open(options = {}) {
  const input = options.input || makeInput();
  const t = setup({ input });
  const panel = await t.open(1);
  const entry = t.panels.entries.get(sid(1));
  // Not the first footer: on a busy machine that is the one drawn before the session was looked at, which says nothing of a turn.
  await waitFor(() => t.panels.composer.state(entry).facts, 'the footer facts');
  const queue = t.panels.composer.queue;
  let now = Date.now();
  queue.clock = () => now;
  return { t, input, panel, entry, queue, advance: (ms) => { now += ms; } };
}

test('a message sent while the session works is held as an item, not written; the page is told, in order', async () => {
  const { t, panel, input } = await open();
  try {
    sendMsg(panel, 'first', 'q1');
    sendMsg(panel, 'second', 'q2');
    await waitFor(() => ids(panel).length === 2, 'both items');
    assert.deepEqual(ids(panel), ['q1', 'q2']);
    assert.deepEqual(lastItems(panel).map((i) => i.text), ['first', 'second']);
    assert.deepEqual(input.world.sends, [], 'nothing was written into the CLI');
  } finally {
    t.cleanup();
  }
});

test('a command is not held (it runs as typed), and a message behind held ones is held even when the session looks idle', async () => {
  const { t, panel, input } = await open();
  try {
    sendMsg(panel, 'held', 'q1');
    sendMsg(panel, '/model sonnet', 'c1');
    await waitFor(() => input.world.sends.length === 1, 'the command');
    assert.equal(input.world.sends[0][0], '/model sonnet');
    input.world.state = 'done';
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)), { maxAgeMs: 0 });
    sendMsg(panel, 'behind', 'q2');
    await waitFor(() => ids(panel).length === 2, 'the second item');
    assert.deepEqual(ids(panel), ['q1', 'q2'], 'the order stays');
    assert.equal(input.world.sends.length, 1);
  } finally {
    t.cleanup();
  }
});

test('when the turn ends the first item is sent, then the next one only after the next turn: one per turn, in order', async () => {
  const { t, panel, input, entry, queue, advance } = await open();
  try {
    for (const [text, id] of [['one', 'a'], ['two', 'b'], ['three', 'c']]) sendMsg(panel, text, id);
    await waitFor(() => ids(panel).length === 3, 'three items');
    await queue.pump(entry);
    assert.deepEqual(input.world.sends, [], 'the turn still runs: nothing is written');
    input.world.state = 'done';
    await queue.pump(entry);
    assert.deepEqual(input.world.sends.map((s) => s[0]), ['one']);
    assert.deepEqual(ids(panel), ['b', 'c'], 'the sent item left the queue');
    await queue.pump(entry);
    assert.equal(input.world.sends.length, 1, 'the hold: the turn that item starts may not show yet');
    advance(HOLD_MS + 1);
    input.world.state = 'working';
    await queue.pump(entry);
    assert.equal(input.world.sends.length, 1, 'the next turn runs: the next item waits');
    input.world.state = 'done';
    await queue.pump(entry);
    assert.deepEqual(input.world.sends.map((s) => s[0]), ['one', 'two']);
    assert.deepEqual(ids(panel), ['c']);
    advance(HOLD_MS + 1);
    await queue.pump(entry);
    assert.deepEqual(input.world.sends.map((s) => s[0]), ['one', 'two', 'three']);
    assert.deepEqual(ids(panel), []);
    assert.deepEqual(panel.got('input.pending').slice(-3).map((m) => m.items[0].clientId), ['a', 'b', 'c'], 'each sent item draws its bubble as it goes');
  } finally {
    t.cleanup();
  }
});

test('a session that waits for an answer is never written to: the items wait, and go when the wait ends', async () => {
  const { t, panel, input, entry, queue } = await open();
  try {
    sendMsg(panel, 'held', 'q1');
    await waitFor(() => ids(panel).length === 1, 'the item');
    for (const waitingFor of ['permission prompt', 'input needed', 'dialog open']) {
      input.world.state = 'waiting';
      input.world.waitingFor = waitingFor;
      await queue.pump(entry);
    }
    assert.deepEqual(input.world.sends, []);
    assert.deepEqual(ids(panel), ['q1']);
    input.world.state = 'done';
    input.world.waitingFor = undefined;
    await queue.pump(entry);
    assert.deepEqual(input.world.sends.map((s) => s[0]), ['held']);
  } finally {
    t.cleanup();
  }
});

test('only the window that holds the session sends: a read-only panel never writes its items', async () => {
  const { t, panel, input, entry, queue } = await open();
  try {
    sendMsg(panel, 'held', 'q1');
    await waitFor(() => ids(panel).length === 1, 'the item');
    input.world.state = 'done';
    t.panels.composer.state(entry).facts = { ...t.panels.composer.state(entry).facts, readOnly: true };
    await queue.pump(entry);
    assert.deepEqual(input.world.sends, []);
    t.panels.composer.state(entry).facts.readOnly = false;
    await queue.pump(entry);
    assert.equal(input.world.sends.length, 1);
  } finally {
    t.cleanup();
  }
});

test('send now sends only that item, as typed, and the others keep their order', async () => {
  const { t, panel, input } = await open();
  try {
    for (const [text, id] of [['one', 'a'], ['two', 'b'], ['three', 'c']]) sendMsg(panel, text, id);
    await waitFor(() => ids(panel).length === 3, 'three items');
    panel.send({ v: 1, type: 'queue.sendNow', id: 'b' });
    await waitFor(() => input.world.sends.length === 1, 'the send');
    assert.deepEqual(input.world.sends, [['two', 'b']], 'written while the session still works, as a message typed during a turn');
    assert.deepEqual(ids(panel), ['a', 'c']);
    assert.deepEqual(panel.got('input.pending').at(-1).items, [{ clientId: 'b', state: 'sending', text: 'two' }]);
    panel.send({ v: 1, type: 'queue.sendNow', id: 'zzz' });
    await flush();
    assert.equal(input.world.sends.length, 1, 'an unknown id does nothing');
  } finally {
    t.cleanup();
  }
});

test('an item the channel refused goes back in its place and no bubble stays', async () => {
  const { t, panel, input } = await open();
  try {
    for (const [text, id] of [['one', 'a'], ['two', 'b']]) sendMsg(panel, text, id);
    await waitFor(() => ids(panel).length === 2, 'two items');
    input.world.results.push({ status: 'refused', reason: 'waiting' });
    panel.send({ v: 1, type: 'queue.sendNow', id: 'b' });
    await waitFor(() => input.world.sends.length === 1, 'the attempt');
    await waitFor(() => ids(panel).join() === 'a,b', 'b back in place');
    assert.equal(t.panels.composer.state(t.panels.entries.get(sid(1))).pending.has('b'), false);
  } finally {
    t.cleanup();
  }
});

test('a held message refused over a draft in the CLI\'s box is Not sent: the poll never tries it again, Send now does', async () => {
  const { t, panel, input, entry, queue, advance } = await open();
  try {
    sendMsg(panel, 'one', 'a');
    await waitFor(() => ids(panel).length === 1, 'the item');
    input.world.results.push({ status: 'refused', reason: 'draft' });
    input.world.state = 'done';
    advance(HOLD_MS + 1);
    await queue.pump(entry);
    assert.equal(input.world.sends.length, 1, 'the first try');
    assert.deepEqual(lastItems(panel).map((i) => [i.id, i.unsent]), [['a', true]]);
    for (let poll = 0; poll < 3; poll += 1) {
      advance(HOLD_MS + 1);
      await queue.pump(entry);
    }
    assert.equal(input.world.sends.length, 1, 'no try without a click');
    panel.send({ v: 1, type: 'queue.sendNow', id: 'a' });
    await waitFor(() => input.world.sends.length === 2, 'the click');
    await waitFor(() => ids(panel).length === 0, 'the item is out');
  } finally {
    t.cleanup();
  }
});

test('Send now of a not confirmed message that is refused leaves one item, still not confirmed', async () => {
  const { t, panel, input } = await open();
  try {
    sendMsg(panel, 'one', 'a');
    await waitFor(() => ids(panel).length === 1, 'the item');
    const plain = input.send;
    // The channel says Not sent before the refusal is returned: it typed this message before.
    input.send = async (...args) => {
      const result = await plain(...args);
      t.panels.composer.onDelivery(sid(1), 'a', 'failed');
      return result;
    };
    input.world.results.push({ status: 'failed', wrote: true }, { status: 'refused', reason: 'draft' });
    for (const tries of [1, 2]) {
      panel.send({ v: 1, type: 'queue.sendNow', id: 'a' });
      await waitFor(() => input.world.sends.length === tries && lastItems(panel).some((i) => i.unconfirmed), 'the item back');
      await flush();
      assert.deepEqual(lastItems(panel).map((i) => [i.id, i.unconfirmed]), [['a', true]]);
    }
  } finally {
    t.cleanup();
  }
});

test('edit changes the text in place and keeps the position; an empty text without files is ignored; the sent text is the edited one', async () => {
  const { t, panel, input, entry, queue } = await open();
  try {
    for (const [text, id] of [['one', 'a'], ['two', 'b']]) sendMsg(panel, text, id);
    await waitFor(() => ids(panel).length === 2, 'two items');
    const long = `${'long line\n'.repeat(5000)}end \u{1F600}`;
    panel.send({ v: 1, type: 'queue.edit', id: 'a', text: long });
    await waitFor(() => lastItems(panel)[0].text === long, 'the edit');
    assert.deepEqual(ids(panel), ['a', 'b']);
    panel.send({ v: 1, type: 'queue.edit', id: 'b', text: '   ' });
    await flush();
    assert.equal(lastItems(panel)[1].text, 'two', 'a blank edit is ignored');
    input.world.state = 'done';
    await queue.pump(entry);
    assert.equal(input.world.sends[0][0].trim(), long.trim());
  } finally {
    t.cleanup();
  }
});

test('remove takes the item out at once; undo puts it back in place; an undo after the keep time does nothing', async () => {
  const { t, panel, advance } = await open();
  try {
    for (const [text, id] of [['one', 'a'], ['two', 'b'], ['three', 'c']]) sendMsg(panel, text, id);
    await waitFor(() => ids(panel).length === 3, 'three items');
    panel.send({ v: 1, type: 'queue.remove', id: 'b' });
    await waitFor(() => ids(panel).join() === 'a,c', 'removed');
    panel.send({ v: 1, type: 'queue.undo', id: 'b' });
    await waitFor(() => ids(panel).join() === 'a,b,c', 'put back in place');
    panel.send({ v: 1, type: 'queue.remove', id: 'a' });
    await waitFor(() => ids(panel).join() === 'b,c', 'removed again');
    advance(UNDO_KEEP_MS + 1);
    panel.send({ v: 1, type: 'queue.undo', id: 'a' });
    await flush();
    await flush();
    assert.deepEqual(ids(panel), ['b', 'c'], 'too late');
    panel.send({ v: 1, type: 'queue.undo', id: 'never' });
    await flush();
    assert.deepEqual(ids(panel), ['b', 'c']);
  } finally {
    t.cleanup();
  }
});

test('the queue is kept in the saved state and comes back when the panel is opened again', async () => {
  const { t, panel, entry, queue } = await open();
  try {
    sendMsg(panel, 'keep me \u{1F600}', 'k1');
    sendMsg(panel, 'and me', 'k2');
    await waitFor(() => ids(panel).length === 2, 'two items');
    const memento = queue.memento;
    await waitFor(() => Boolean((memento.get(QUEUE_KEY) || {})[sid(1)]), 'saved');
    assert.deepEqual(memento.get(QUEUE_KEY)[sid(1)].map((i) => i.id), ['k1', 'k2']);
    queue.entries = new WeakMap();
    queue.live.clear();
    queue.onReady(entry);
    assert.deepEqual(ids(panel), ['k1', 'k2']);
    assert.equal(lastItems(panel)[0].text, 'keep me \u{1F600}');
    panel.send({ v: 1, type: 'queue.remove', id: 'k1' });
    panel.send({ v: 1, type: 'queue.remove', id: 'k2' });
    await waitFor(() => ids(panel).length === 0, 'both removed');
    await waitFor(() => !(memento.get(QUEUE_KEY) || {})[sid(1)], 'the saved entry goes with the last item');
  } finally {
    t.cleanup();
  }
});

test('a held message keeps its files and mentions them when it is sent; the box is told the chips left', async () => {
  const { t, panel, input, entry, queue } = await open();
  try {
    const file = path.join(tempDir('queue-file-'), 'notes.txt');
    fs.writeFileSync(file, 'x');
    const composer = t.panels.composer.state(entry);
    const added = composer.attachments.add(file);
    sendMsg(panel, 'see this', 'f1', [added.id]);
    await waitFor(() => ids(panel).length === 1, 'the item');
    assert.deepEqual(lastItems(panel)[0].files, [{ kind: 'file', name: 'notes.txt' }]);
    assert.deepEqual(panel.got('composer.attachments').at(-1).items, [], 'the chip is in the item now');
    input.world.state = 'done';
    await queue.pump(entry);
    assert.match(input.world.sends[0][0], /see this/);
    assert.match(input.world.sends[0][0], /notes\.txt/);
  } finally {
    t.cleanup();
  }
});

test('two held messages never reach the CLI as one write, and an empty queue stops its timer', async () => {
  const { t, panel, input, entry, queue } = await open();
  try {
    sendMsg(panel, 'one', 'a');
    await waitFor(() => ids(panel).length === 1, 'the item');
    assert.notEqual(queue.of(entry).timer, undefined, 'the poll runs while something is held');
    panel.send({ v: 1, type: 'queue.remove', id: 'a' });
    await waitFor(() => ids(panel).length === 0, 'removed');
    assert.deepEqual(input.world.sends, []);
    queue.dispose();
    assert.equal(queue.live.size, 0);
  } finally {
    t.cleanup();
  }
});

test('with the real input channel and a fake terminal: each held message is written once, in order, one per turn, and shows as one bubble that turns Sent (no duplicate)', async () => {
  const { InputChannel } = require('../../src/core/input-channel');
  const cmd = require('../../src/core/input-commands');
  const ESC = '\u001b';
  const world = { state: 'working', records: [], pastes: [] };
  let t;
  const row = () => ({ jobId: 'aa000001', cwd: DOCS, state: world.state, waitingFor: undefined, row: { id: 'aa000001', kind: 'background', pid: 7, state: world.state, sessionId: sid(1), cwd: DOCS } });
  const terminal = {
    write(bytes) {
      if (!bytes.startsWith(`${ESC}[200~`)) return;
      const text = bytes.slice(6, -7);
      world.pastes.push(text);
      world.records.push({ type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: text } });
      world.state = 'working';
    },
    show() {}, hide() {}, dispose() {}, isClosed: () => false,
  };
  const channel = new InputChannel({
    openTerminal: async () => terminal,
    probe: async () => world.records,
    agentRow: async () => row(),
    checkText: async (_id, text) => cmd.check(text, new Set(['model'])),
    onDelivery: (sessionId, clientId, state) => t.panels.composer.onDelivery(sessionId, clientId, state),
    sleep: async () => {},
  });
  const input = {
    available: true,
    get tracking() { return channel.tracking; },
    agentRow: async () => row(),
    records: async () => world.records,
    commands: async () => undefined,
    send: (sessionId, text, options) => channel.send(sessionId, text, options),
    poll: () => channel.poll(),
    stop: async () => 'stopped', retry: (id) => channel.retry(id), pressMode: async () => 'sent', reveal: async () => 'shown', rewind: async () => 'shown', addDir: async () => ({ status: 'sent' }),
  };
  t = setup({ input });
  try {
    const panel = await t.open(1);
    await waitFor(() => panel.got('composer.session').length > 0, 'the footer facts');
    const entry = t.panels.entries.get(sid(1));
    const queue = t.panels.composer.queue;
    let now = Date.now();
    queue.clock = () => now;
    sendMsg(panel, 'alpha', 'a');
    sendMsg(panel, 'beta', 'b');
    await waitFor(() => ids(panel).length === 2, 'two items');
    assert.deepEqual(world.pastes, [], 'nothing is written during the turn');
    world.state = 'done';
    await queue.pump(entry);
    assert.equal(world.pastes.length, 1);
    assert.match(world.pastes[0], /alpha/);
    now += HOLD_MS + 1;
    await queue.pump(entry);
    assert.equal(world.pastes.length, 1, 'the new turn runs: beta waits');
    world.state = 'done';
    await queue.pump(entry);
    assert.deepEqual(world.pastes.map((p) => p.trim()), ['alpha', 'beta']);
    await t.panels.composer.input.poll();
    const sent = panel.got('input.delivery').filter((m) => m.state === 'sent').map((m) => m.clientId);
    assert.deepEqual(sent.sort(), ['a', 'b'], 'each message turns Sent once');
    assert.equal(t.panels.composer.state(entry).pending.size, 0, 'no bubble is left waiting');
    assert.equal(channel.tracking, false);
  } finally {
    channel.dispose();
    t.cleanup();
  }
});

test('a part that says the panel is not ready makes every message held, and they go out in order once it is', async () => {
  const { t, panel, input, entry, queue } = await open();
  try {
    input.world.state = 'done';
    await t.panels.composer.refresh(entry, { maxAgeMs: 0 });
    let ready = false;
    queue.notReady = () => !ready;
    sendMsg(panel, 'early one', 'e1');
    sendMsg(panel, 'early two', 'e2');
    await waitFor(() => ids(panel).length === 2, 'both held');
    assert.deepEqual(input.world.sends, []);
    await queue.pump(entry);
    assert.deepEqual(input.world.sends, [], 'not ready: the poll writes nothing');
    ready = true;
    await queue.pump(entry);
    assert.deepEqual(input.world.sends.map((s) => s[0]), ['early one'], 'exactly once, in order, one per turn');
  } finally {
    t.cleanup();
  }
});

test('the facts can be a turn old: a send right after the turn ended is written at once, not held for the poll; a listing that hangs leaves the facts standing', async () => {
  const { t, panel, input, entry } = await open();
  try {
    input.world.state = 'done';
    sendMsg(panel, 'right after the turn', 'r1');
    await waitFor(() => input.world.sends.length === 1, 'the send');
    assert.deepEqual(input.world.sends, [['right after the turn', 'r1']], 'the fresh listing said idle: written now');
    assert.deepEqual(ids(panel), []);
    input.world.state = 'working';
    await t.panels.composer.refresh(entry, { maxAgeMs: 0 });
    const hung = new Promise(() => {});
    input.agentRow = () => hung;
    const started = Date.now();
    sendMsg(panel, 'hung listing', 'r2');
    await waitFor(() => ids(panel).length === 1, 'held');
    assert.ok(Date.now() - started < 3000, 'the answer to the page is bounded');
    assert.equal(input.world.sends.length, 1);
  } finally {
    t.cleanup();
  }
});

test('a send marked now is written during the turn even with items held, which stay in order; a waiting session refuses it', async () => {
  const { t, panel, input } = await open();
  try {
    sendMsg(panel, 'held', 'q1');
    await waitFor(() => ids(panel).length === 1, 'the item');
    panel.send({ v: 1, type: 'composer.send', text: 'urgent', clientId: 'n1', attachments: [], now: true });
    await waitFor(() => input.world.sends.length === 1, 'the send');
    assert.deepEqual(input.world.sends, [['urgent', 'n1']]);
    assert.deepEqual(ids(panel), ['q1']);
    input.world.results.push({ status: 'refused', reason: 'waiting' });
    panel.send({ v: 1, type: 'composer.send', text: 'no', clientId: 'n2', attachments: [], now: true });
    await waitFor(() => panel.got('input.refused').length === 1, 'the text goes back to the box');
    assert.deepEqual(ids(panel), ['q1']);
  } finally {
    t.cleanup();
  }
});

test('messages sent in a row are held in the order sent, however long each look at the session takes', async () => {
  const input = makeInput();
  const plainRow = input.agentRow;
  let slow = false;
  let calls = 0;
  input.agentRow = async (...args) => {
    if (slow) {
      calls += 1;
      await new Promise((r) => setTimeout(r, calls === 1 ? 120 : 5));
    }
    return plainRow(...args);
  };
  const { t, panel } = await open({ input });
  try {
    slow = true;
    for (const id of ['a', 'b', 'c', 'd']) sendMsg(panel, `message ${id}`, id);
    await waitFor(() => ids(panel).length === 4, 'four items');
    assert.deepEqual(ids(panel), ['a', 'b', 'c', 'd']);
  } finally {
    t.cleanup();
  }
});

// ---------- nothing written is dropped before the transcript shows it ----------

const saved = (queue) => (queue.memento.get(QUEUE_KEY) || {})[sid(1)] || [];
const reopen = (queue, entry) => {
  queue.entries = new WeakMap();
  queue.live.clear();
  queue.onReady(entry);
};

test('an item sent now stays in saved state until the transcript shows it, then leaves', async () => {
  const { t, panel, queue } = await open();
  try {
    sendMsg(panel, 'keep until seen', 'a');
    await waitFor(() => ids(panel).length === 1, 'held');
    panel.send({ v: 1, type: 'queue.sendNow', id: 'a' });
    await waitFor(() => saved(queue).length === 1 && saved(queue)[0].sentAt > 0, 'saved as written');
    t.panels.composer.onDelivery(sid(1), 'a', 'queued');
    assert.equal(saved(queue).length, 1);
    t.panels.composer.onDelivery(sid(1), 'a', 'sent');
    await waitFor(() => saved(queue).length === 0, 'gone once seen');
  } finally {
    t.cleanup();
  }
});

test('a written message that is Not sent comes back above the box, marked, with its actions; it is never sent by itself and does not block the next', async () => {
  const { t, panel, input, entry, queue, advance } = await open();
  try {
    sendMsg(panel, 'lost one', 'a');
    sendMsg(panel, 'next one', 'b');
    await waitFor(() => ids(panel).length === 2, 'held');
    input.world.results.push({ status: 'failed' });
    panel.send({ v: 1, type: 'queue.sendNow', id: 'a' });
    await waitFor(() => lastItems(panel).some((i) => i.id === 'a' && i.unconfirmed === true), 'back and marked');
    assert.deepEqual(ids(panel), ['a', 'b']);
    assert.equal(panel.got('input.delivery').length, 0);
    input.world.state = 'done';
    await queue.pump(entry);
    advance(HOLD_MS + 1);
    await queue.pump(entry);
    assert.deepEqual(input.world.sends.map((s) => s[1]), ['a', 'b'], 'only b went by itself');
    panel.send({ v: 1, type: 'queue.sendNow', id: 'a' });
    await waitFor(() => input.world.sends.length === 3, 'the user sends it');
    t.panels.composer.onDelivery(sid(1), 'a', 'sent');
    assert.deepEqual(ids(panel), []);
  } finally {
    t.cleanup();
  }
});

test('after a reload: a written message the transcript shows is forgotten; one it does not show is tracked again, then kept as not confirmed; nothing is lost', async () => {
  const { t, panel, input, entry, queue } = await open();
  try {
    sendMsg(panel, 'delivered one', 'a');
    sendMsg(panel, 'missing one', 'b');
    await waitFor(() => ids(panel).length === 2, 'held');
    panel.send({ v: 1, type: 'queue.sendNow', id: 'a' });
    panel.send({ v: 1, type: 'queue.sendNow', id: 'b' });
    await waitFor(() => saved(queue).filter((i) => i.sentAt).length === 2, 'both written');
    input.delivered = async () => new Set(['a']);
    const adopted = [];
    input.adopt = (sessionId, clientId, text) => adopted.push([clientId, text]);
    reopen(queue, entry);
    await waitFor(() => adopted.length === 1, 'b tracked again');
    assert.deepEqual(adopted, [['b', 'missing one']]);
    await waitFor(() => saved(queue).length === 1, 'a forgotten');
    t.panels.composer.onDelivery(sid(1), 'b', 'failed');
    await waitFor(() => lastItems(panel).some((i) => i.id === 'b' && i.unconfirmed), 'kept, marked');
    delete input.adopt;
    reopen(queue, entry);
    await waitFor(() => ids(panel).join() === 'b', 'still there after another reload');
    assert.equal(lastItems(panel)[0].unconfirmed, true);
  } finally {
    t.cleanup();
  }
});

test('a message typed while idle is saved until seen too, and one that fails to send comes back with its actions', async () => {
  const { t, panel, input, queue } = await open();
  try {
    input.world.state = 'done';
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)), { maxAgeMs: 0 });
    input.world.results.push({ status: 'failed' });
    sendMsg(panel, 'typed idle', 'n1');
    await waitFor(() => lastItems(panel).some((i) => i.id === 'n1' && i.unconfirmed), 'kept');
    assert.equal(saved(queue)[0].unconfirmed, true);
  } finally {
    t.cleanup();
  }
});

test('a turn that ended while background work still runs (state done, status busy) releases the queue, and a new message is written, not held', async () => {
  const input = makeInput();
  const plain = input.agentRow;
  let background = false;
  input.agentRow = async (...args) => {
    const row = await plain(...args);
    return background ? { ...row, state: 'working', row: { ...row.row, state: 'done', status: 'busy' } } : row;
  };
  const { t, panel, entry, queue } = await open({ input });
  try {
    sendMsg(panel, 'held during the turn', 'a');
    await waitFor(() => ids(panel).length === 1, 'held');
    background = true;
    await queue.pump(entry);
    assert.deepEqual(input.world.sends.map((s) => s[1]), ['a'], 'released although the session still reads working');
    sendMsg(panel, 'typed after the turn', 'b');
    await waitFor(() => input.world.sends.length === 2, 'written');
    assert.deepEqual(ids(panel), []);
  } finally {
    t.cleanup();
  }
});

test('security: Send now writes nothing from a read-only panel', async () => {
  const { t, panel, input, entry, queue } = await open();
  try {
    sendMsg(panel, 'held', 'q1');
    await waitFor(() => ids(panel).length === 1, 'the item');
    t.panels.composer.state(entry).facts = { ...t.panels.composer.state(entry).facts, readOnly: true };
    await queue.sendNow(entry, 'q1');
    assert.deepEqual(input.world.sends, []);
    assert.deepEqual(ids(panel), ['q1'], 'the item stays queued');
  } finally {
    t.cleanup();
  }
});

// ---------- the thumbnails of a waiting bubble ----------

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const pictures = (panel) => panel.got('input.picture').map((m) => [m.clientId, m.n, m.mime]);

/** An image file on disk, as the file list of a saved item names it. */
function imageFile(name) {
  const file = path.join(tempDir('queue-pic-'), name);
  fs.writeFileSync(file, PNG);
  return { kind: 'image', name, path: file, own: true };
}

test('after a reload, the waiting bubble of a written message gets the pictures of its [Image #N] tokens, in token order', async () => {
  const input = makeInput();
  input.delivered = async () => new Set();
  input.adopt = () => {};
  const t = setup({ input });
  try {
    const files = [imageFile('a.png'), { kind: 'file', name: 'n.txt', path: path.join(DOCS, 'n.txt'), own: false }, imageFile('b.png')];
    await t.context.globalState.update(QUEUE_KEY, { [sid(1)]: [{ id: 'w1', text: 'see [Image #3] and [Image #1] and [Image #3]', files, named: [], sentAt: Date.now() }] });
    const panel = await t.open(1);
    await waitFor(() => panel.got('input.picture').length >= 2, 'the pictures');
    assert.deepEqual(pictures(panel).slice(0, 2), [['w1', 3, 'image/png'], ['w1', 1, 'image/png']]);
    assert.equal(panel.got('input.picture')[0].data, PNG.toString('base64'));
    const order = panel.got().map((m) => m.type);
    assert.ok(order.indexOf('input.pending') < order.indexOf('input.picture'), 'the bubble exists before its pictures');
  } finally {
    t.cleanup();
  }
});

test('a held item that goes out gets its pictures with its bubble; a file that is gone is skipped', async () => {
  const { t, panel, entry, queue } = await open();
  try {
    const gone = { kind: 'image', name: 'gone.png', path: path.join(DOCS, 'gone.png'), own: false };
    queue.of(entry).queue.add({ id: 'h1', text: '[Image #1] [Image #2]', files: [gone, imageFile('two.png')], named: [] });
    panel.send({ v: 1, type: 'queue.sendNow', id: 'h1' });
    await waitFor(() => panel.got('input.picture').length === 1, 'the picture');
    assert.deepEqual(pictures(panel), [['h1', 2, 'image/png']]);
  } finally {
    t.cleanup();
  }
});

test('a page rebuilt while a sent message waits gets the pictures again', async () => {
  const { t, panel, input, entry } = await open();
  try {
    input.world.state = 'done';
    const added = t.panels.composer.state(entry).attachments.add(imageFile('c.png').path);
    panel.send({ v: 1, type: 'composer.send', text: 'look [Image #1]', clientId: 's1', attachments: [added.id] });
    await waitFor(() => input.world.sends.length === 1, 'the send');
    await flush();
    await t.panels.composer.onReady(entry);
    await waitFor(() => panel.got('input.picture').length === 1, 'the picture');
    assert.deepEqual(pictures(panel), [['s1', 1, 'image/png']]);
  } finally {
    t.cleanup();
  }
});

test('a message held for a draft is kept when the draft becomes a session', async () => {
  const stored = new Map();
  const memento = { get: (k) => stored.get(k), update: async (k, v) => { stored.set(k, v); } };
  const queue = new PanelQueue({ composer: { panels: { post: () => {} } }, memento });
  const entry = { state: { draftId: 'n1' } };
  queue.of(entry).queue.add({ id: 'd1', text: 'held for the draft', files: [], named: [] });
  await queue.save(entry);
  assert.deepEqual(Object.keys(stored.get(QUEUE_KEY)), ['draft:n1']);
  entry.state.sessionId = sid(9);
  entry.draftKey = 'draft:n1';
  await queue.save(entry);
  assert.deepEqual(Object.keys(stored.get(QUEUE_KEY)), [sid(9)]);
  assert.deepEqual(queue.of(entry).queue.list().map((i) => i.id), ['d1']);
});

test('a queue that emptied and holds again still ends its poll with the panel', async () => {
  const { t, panel, entry, queue } = await open();
  try {
    const running = new Set();
    queue.timers = { set: (fn) => { const handle = { fn }; running.add(handle); return handle; }, clear: (handle) => running.delete(handle) };
    sendMsg(panel, 'first', 'q1');
    await waitFor(() => running.size === 1, 'the poll');
    queue.remove(entry, 'q1');
    for (const handle of [...running]) handle.fn();
    assert.equal(running.size, 0, 'nothing is held: the poll ended');
    sendMsg(panel, 'second', 'q2');
    await waitFor(() => running.size === 1, 'the second poll');
    queue.dispose();
    assert.equal(running.size, 0, 'dispose ends it');
  } finally {
    t.cleanup();
  }
});

test('a message still waiting at /clear goes along with the tab: its delivery reaches the page under the new session', async () => {
  const input = makeInput();
  const moves = [];
  input.moved = async (from, to) => { moves.push([from, to]); };
  const { t, panel, entry } = await open({ input });
  try {
    const { composer } = t.panels;
    composer.state(entry).pending.set('m1', { text: 'hello', state: 'queued', files: [] });
    t.panels.sessions.moveTo(entry, { sessionId: sid(9), jobId: 'aa000001' });
    assert.deepEqual(moves, [[sid(1), sid(9)]]);
    composer.onDelivery(sid(9), 'm1', 'sent');
    assert.ok(panel.got('input.delivery').some((m) => m.clientId === 'm1' && m.state === 'sent'));
    assert.equal(composer.state(entry).pending.size, 0);
  } finally {
    t.cleanup();
  }
});

test('a refused message whose box has a draft by then stays above it as Not sent, with its file, and is typed only on a click', async () => {
  const { t, panel, input, entry, queue } = await open();
  try {
    input.world.state = 'done';
    const { composer } = t.panels;
    const file = path.join(tempDir('refused-'), 'notes.md');
    fs.writeFileSync(file, 'x');
    const { id } = composer.state(entry).attachments.add(file);
    input.world.results.push({ status: 'refused', reason: 'waiting' });
    panel.send({ v: 1, type: 'composer.send', text: 'an old message', clientId: 'r1', attachments: [id] });
    await waitFor(() => panel.got('input.refused').length === 1, 'the refusal');
    assert.deepEqual(ids(panel), [], 'the page decides: an empty box takes the text back');
    panel.send({ v: 1, type: 'queue.undo', id: 'r1' });
    await waitFor(() => ids(panel).length === 1, 'the item');
    assert.deepEqual(lastItems(panel)[0], { id: 'r1', text: 'an old message', files: [{ kind: 'file', name: 'notes.md' }], unconfirmed: false, unsent: true });
    assert.deepEqual(panel.got('composer.attachments').at(-1).items, [], 'the file left the box with it');
    panel.send({ v: 1, type: 'queue.undo', id: 'r1' });
    await flush();
    assert.deepEqual(ids(panel), ['r1'], 'once');
    await waitFor(() => ((queue.memento.get(QUEUE_KEY) || {})[sid(1)] || []).length === 1, 'kept over a reload');
    await queue.save(entry);
    assert.deepEqual(ids(panel), ['r1'], 'the save does not take it for a removed one');
    await queue.pump(entry);
    assert.equal(input.world.sends.length, 1, 'it never goes by itself');
    panel.send({ v: 1, type: 'queue.sendNow', id: 'r1' });
    await waitFor(() => input.world.sends.length === 2, 'the click');
    assert.match(input.world.sends[1][0], /^an old message/);
  } finally {
    t.cleanup();
  }
});

test('a message kept as not confirmed is looked for again after a reload, from when it was typed; found, it goes', async () => {
  const { t, panel, input, entry, queue } = await open();
  try {
    for (const id of ['a', 'b']) sendMsg(panel, `words ${id}`, id);
    await waitFor(() => ids(panel).length === 2, 'held');
    for (const id of ['a', 'b']) panel.send({ v: 1, type: 'queue.sendNow', id });
    await waitFor(() => saved(queue).filter((i) => i.sentAt).length === 2, 'both written');
    const typedAt = Object.fromEntries(saved(queue).map((i) => [i.id, i.sentAt]));
    for (const id of ['a', 'b']) t.panels.composer.onDelivery(sid(1), id, 'failed');
    await waitFor(() => saved(queue).filter((i) => i.unconfirmed).length === 2, 'both marked');
    const asked = [];
    input.delivered = async (_id, items) => { asked.push(...items); return new Set(['a']); };
    reopen(queue, entry);
    await waitFor(() => ids(panel).join() === 'b', 'only the one no record holds');
    assert.deepEqual(asked.map((i) => [i.id, i.sentAt]).sort(), [['a', typedAt.a], ['b', typedAt.b]]);
    await waitFor(() => saved(queue).length === 1, 'and saved so');
  } finally {
    t.cleanup();
  }
});

test('an item the user removed or changed is not looked for in the transcript any more', async () => {
  const { t, panel, input } = await open();
  try {
    const forgotten = [];
    input.unfollow = (id) => forgotten.push(id);
    for (const id of ['a', 'b']) sendMsg(panel, `words ${id}`, id);
    await waitFor(() => ids(panel).length === 2, 'held');
    panel.send({ v: 1, type: 'queue.edit', id: 'a', text: 'other words' });
    panel.send({ v: 1, type: 'queue.remove', id: 'b' });
    await waitFor(() => ids(panel).length === 1, 'removed');
    assert.deepEqual(forgotten, ['a', 'b']);
  } finally {
    t.cleanup();
  }
});

test('an item the transcript draws leaves with that item: the queue is not told ahead of it to a page that has a list', async () => {
  const { t, panel, entry, queue } = await open();
  try {
    sendMsg(panel, 'found after all', 'a');
    await waitFor(() => ids(panel).length === 1, 'held');
    panel.send({ v: 1, type: 'queue.sendNow', id: 'a' });
    await waitFor(() => saved(queue).some((i) => i.sentAt), 'written');
    t.panels.composer.onDelivery(sid(1), 'a', 'failed');
    await waitFor(() => lastItems(panel).some((i) => i.unconfirmed), 'marked');
    entry.tx.inited = true;
    const told = panel.got('queue.items').length;
    t.panels.composer.onDelivery(sid(1), 'a', 'sent');
    assert.equal(panel.got('queue.items').length, told, 'its row goes with `settled` of the transcript message');
    await waitFor(() => saved(queue).length === 0, 'it is forgotten here');
  } finally {
    t.cleanup();
  }
});

test('a row the user changes while the transcript is still read after a reload is kept', async () => {
  const { t, panel, input, entry, queue } = await open();
  try {
    sendMsg(panel, 'old words', 'a');
    await waitFor(() => ids(panel).length === 1, 'held');
    panel.send({ v: 1, type: 'queue.sendNow', id: 'a' });
    await waitFor(() => saved(queue).some((i) => i.sentAt), 'written');
    t.panels.composer.onDelivery(sid(1), 'a', 'failed');
    await waitFor(() => saved(queue).some((i) => i.unconfirmed), 'marked');
    let answer;
    input.delivered = () => new Promise((resolve) => { answer = resolve; });
    reopen(queue, entry);
    await waitFor(() => answer, 'the question');
    panel.send({ v: 1, type: 'queue.edit', id: 'a', text: 'the words I typed now' });
    await waitFor(() => lastItems(panel).some((i) => i.text === 'the words I typed now'), 'the edit');
    answer(new Set(['a']));
    await queue.loading(entry);
    assert.deepEqual(lastItems(panel).map((i) => i.text), ['the words I typed now']);
  } finally {
    t.cleanup();
  }
});

test('a session that was deleted is forgotten by the channel too', async () => {
  const { t, input, queue } = await open();
  try {
    const left = [];
    input.leave = (id) => left.push(id);
    queue.discard(sid(1));
    assert.deepEqual(left, [sid(1)]);
  } finally {
    t.cleanup();
  }
});
