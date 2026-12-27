'use strict';
// Messages an earlier page stored on the client and never saw through (`outbox.back`): each is typed at most once, whatever was lost in between, a plain one
// goes by itself once, and everything else waits for the user. Both sides of each rule of docs/chat-panel/local-first.md. Fake editor, fake input channel.
const test = require('node:test');
const assert = require('node:assert/strict');
const { waitFor } = require('./harness');
const { cleanup, tempDir } = require('../core/helpers');
const { createClaims } = require('../../src/core/auto-compact-claims');
const { GOES_BY_ITSELF_MS } = require('../../src/core/send-queue');
const logic = require('../../src/core/composer-logic');
const { setup, sid, DOCS } = require('./panel-fixture');

test.after(cleanup);

/** An input channel on fakes. `world.delivered` are the ids the transcript holds; `gate` holds a send until it is resolved. */
function makeInput() {
  const world = { state: 'done', waitingFor: undefined, sends: [], delivered: new Set(), adopted: [], results: [], gate: undefined };
  return {
    available: true, world, tracking: false,
    agentRow: async () => ({ jobId: 'aa000001', cwd: DOCS, state: world.state, waitingFor: world.waitingFor, row: { id: 'aa000001', kind: 'background', pid: 7, state: world.state, sessionId: sid(1), cwd: DOCS, waitingFor: world.waitingFor } }),
    records: async () => [], commands: async () => undefined, poll: async () => {},
    send: async (sessionId, text, options) => {
      world.sends.push([text, options && options.clientId]);
      if (world.gate) await world.gate;
      return world.results.shift() || { status: 'sent' };
    },
    delivered: async (sessionId, items) => new Set(items.map((i) => i.id).filter((id) => world.delivered.has(id))),
    adopt: (sessionId, id) => { world.adopted.push(id); },
    stop: async () => 'stopped', retry: async () => ({ status: 'sent' }), pressMode: async () => 'sent', reveal: async () => 'shown', rewind: async () => 'shown', addDir: async () => ({ status: 'sent' }),
  };
}

async function open() {
  const input = makeInput();
  const t = setup({ input });
  const panel = await t.open(1);
  await waitFor(() => panel.got('composer.session').length > 0, 'the footer facts');
  const { queue } = t.panels.composer;
  queue.claims = createClaims(tempDir('test-outbox-claims-'));
  return { t, panel, input, queue, entry: t.panels.entries.get(sid(1)) };
}

const kept = (id, text = `words ${id}`, extra = {}) => ({ clientId: id, text, at: Date.now() - 1000, files: [], ...extra });
const back = (panel, items, now = Date.now()) => panel.send({ v: 1, type: 'outbox.back', now, items });
const lastItems = (panel) => (panel.got('queue.items').at(-1) || { items: [] }).items;
const dropped = (panel) => panel.got('input.dropped').map((m) => m.clientId);
const texts = (input) => input.world.sends.map(([text]) => text);
/** Everything the host does with a message it was handed is behind it. */
const settle = async ({ t, entry }) => {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  await t.panels.composer.queue.pump(entry);
};

const withPanel = (name, fn) => test(name, async () => {
  const world = await open();
  try {
    await fn(world);
  } finally {
    world.t.cleanup();
  }
});

withPanel('a plain message that was never typed goes by itself, once, also when it is handed over twice', async (w) => {
  back(w.panel, [kept('p1', 'hello')]);
  await waitFor(() => w.input.world.sends.length === 1, 'the send');
  back(w.panel, [kept('p1', 'hello')]);
  await settle(w);
  assert.deepEqual(texts(w.input), ['hello']);
});

withPanel('several go one per turn, in the order they were sent', async (w) => {
  back(w.panel, [kept('p1', 'one'), kept('p2', 'two')]);
  await waitFor(() => w.input.world.sends.length === 1, 'the first');
  await settle(w);
  assert.deepEqual(texts(w.input), ['one']);
  assert.deepEqual(lastItems(w.panel).map((i) => i.id), ['p2'], 'the second waits for the turn of the first');
});

for (const [name, item] of [
  ['a slash command', kept('c1', '/clear')], ['a shell line', kept('c2', '!rm x')], ['a command behind spaces', kept('c3', '  /compact')], ['a command behind a control character', kept('c6', '\u0001/compact')], ['a shell line behind one', kept('c7', '\u001b!rm x')],
  ['a message sent more than a day ago', kept('c4', 'old', { at: Date.now() - GOES_BY_ITSELF_MS - 60000 })],
  ['a message whose file is gone', kept('c5', 'see this', { files: [{ id: 'gone', name: 'shot.png' }] })],
]) {
  withPanel(`${name} never goes by itself: it waits as Not sent and goes with a click`, async (w) => {
    back(w.panel, [item]);
    await waitFor(() => lastItems(w.panel).length === 1, 'the item');
    await settle(w);
    assert.deepEqual(texts(w.input), []);
    assert.equal(lastItems(w.panel)[0].unsent, true);
    assert.equal(lastItems(w.panel)[0].unconfirmed, false);
    w.panel.send({ v: 1, type: 'queue.sendNow', id: item.clientId });
    await waitFor(() => w.input.world.sends.length === 1, 'the send');
    assert.deepEqual(texts(w.input), [logic.sanitize(item.text)], 'typed is what is left of it, a command');
  });
}

withPanel('a message sent just under a day ago still goes', async (w) => {
  back(w.panel, [kept('p1', 'fresh', { at: Date.now() - GOES_BY_ITSELF_MS + 60000 })]);
  await waitFor(() => w.input.world.sends.length === 1, 'the send');
});

withPanel('the age is read against the clock of the client that stamped it', async (w) => {
  const slow = Date.now() - 3 * GOES_BY_ITSELF_MS;
  back(w.panel, [kept('p1', 'sent a second ago', { at: slow - 1000 })], slow);
  await waitFor(() => w.input.world.sends.length === 1, 'the send');
});

for (const waitingFor of ['permission prompt', 'dialog open', 'input needed']) {
  withPanel(`nothing is typed while the session waits (${waitingFor}); it goes when the wait is over`, async (w) => {
    w.input.world.state = 'waiting';
    w.input.world.waitingFor = waitingFor;
    back(w.panel, [kept('p1', 'hello')]);
    await waitFor(() => lastItems(w.panel).length === 1, 'the item');
    await settle(w);
    assert.deepEqual(texts(w.input), []);
    w.input.world.state = 'done';
    w.input.world.waitingFor = undefined;
    await settle(w);
    assert.deepEqual(texts(w.input), ['hello']);
  });
}

withPanel('a message some window began to type and the transcript holds is done: its bubble goes and nothing is typed', async (w) => {
  await w.queue.claims.take(sid(1), 'p1');
  w.input.world.delivered.add('p1');
  back(w.panel, [kept('p1')]);
  await waitFor(() => dropped(w.panel).includes('p1'), 'the word');
  await settle(w);
  assert.deepEqual(texts(w.input), []);
});

withPanel('one that was begun and is not in the transcript is followed, never typed again by itself', async (w) => {
  await w.queue.claims.take(sid(1), 'p1');
  back(w.panel, [kept('p1')]);
  await waitFor(() => w.input.world.adopted.includes('p1'), 'the watch');
  await settle(w);
  assert.deepEqual(texts(w.input), []);
  w.queue.unconfirmed(w.entry, 'p1');
  await settle(w);
  assert.equal(lastItems(w.panel)[0].unconfirmed, true, 'it reads Not confirmed');
  assert.deepEqual(texts(w.input), []);
});

withPanel('a command that was begun leaves nothing to look for: Not confirmed at once', async (w) => {
  await w.queue.claims.take(sid(1), 'c1');
  back(w.panel, [kept('c1', '/model opus')]);
  await waitFor(() => lastItems(w.panel).length === 1, 'the item');
  await settle(w);
  assert.equal(lastItems(w.panel)[0].unconfirmed, true);
  assert.deepEqual(texts(w.input), []);
});

withPanel('a command hidden behind a control character that was begun is Not confirmed too, not followed as words', async (w) => {
  await w.queue.claims.take(sid(1), 'c1');
  back(w.panel, [kept('c1', '\u0001/model opus')]);
  await waitFor(() => lastItems(w.panel).length === 1, 'the item');
  assert.equal(lastItems(w.panel)[0].unconfirmed, true);
  assert.deepEqual(w.input.world.adopted, []);
});

withPanel('one that is held already stays one item', async (w) => {
  w.input.world.state = 'working';
  await w.t.panels.composer.refresh(w.entry, { maxAgeMs: 0 });
  w.panel.send({ v: 1, type: 'composer.send', text: 'held', clientId: 'q1', attachments: [], queue: true });
  await waitFor(() => lastItems(w.panel).length === 1, 'the item');
  back(w.panel, [kept('q1', 'held')]);
  await settle(w);
  assert.deepEqual(lastItems(w.panel).map((i) => [i.id, i.unsent]), [['q1', false]]);
});

withPanel('one the user removed from the queue does not come back', async (w) => {
  w.input.world.state = 'working';
  await w.t.panels.composer.refresh(w.entry, { maxAgeMs: 0 });
  w.panel.send({ v: 1, type: 'composer.send', text: 'held', clientId: 'q1', attachments: [], queue: true });
  await waitFor(() => lastItems(w.panel).length === 1, 'the item');
  w.panel.send({ v: 1, type: 'queue.remove', id: 'q1' });
  await waitFor(() => lastItems(w.panel).length === 0, 'the removal');
  back(w.panel, [kept('q1', 'held')]);
  await waitFor(() => dropped(w.panel).includes('q1'), 'the word');
  await settle(w);
  assert.deepEqual(texts(w.input), []);
});

withPanel('one that is being typed right now is told as it stands, not typed again', async (w) => {
  let release;
  w.input.world.gate = new Promise((resolve) => { release = resolve; });
  w.panel.send({ v: 1, type: 'composer.send', text: 'slow', clientId: 's1', attachments: [] });
  await waitFor(() => w.input.world.sends.length === 1, 'the first key');
  assert.equal(await w.queue.claims.has(sid(1), 's1'), true, 'it was claimed before the first key');
  back(w.panel, [kept('s1', 'slow')]);
  release();
  await settle(w);
  assert.deepEqual(texts(w.input), ['slow']);
});

withPanel('two windows with one message: the claim lets one of them type it', async (w) => {
  const other = createClaims(w.queue.claims.dir);
  const both = await Promise.all([w.queue.claims.take(sid(1), 'x'), w.queue.claims.take(sid(1), 'x'), other.take(sid(1), 'y')]);
  assert.deepEqual(both.slice(0, 2).sort(), ['ours', 'taken']);
  w.panel.send({ v: 1, type: 'composer.send', text: 'typed elsewhere', clientId: 'x', attachments: [] });
  await waitFor(() => lastItems(w.panel).length === 1, 'the item');
  assert.equal(lastItems(w.panel)[0].unconfirmed, true);
  assert.deepEqual(texts(w.input), []);
});

withPanel('a send that ended before the first key is Not sent and gives its claim back; one that wrote keeps it', async (w) => {
  w.input.world.results = [{ status: 'failed', wrote: false }, { status: 'failed', wrote: true }];
  w.panel.send({ v: 1, type: 'composer.send', text: 'no key', clientId: 'a', attachments: [] });
  await waitFor(() => lastItems(w.panel).some((i) => i.id === 'a' && i.unsent), 'Not sent');
  assert.equal(await w.queue.claims.has(sid(1), 'a'), false);
  w.panel.send({ v: 1, type: 'composer.send', text: 'some keys', clientId: 'b', attachments: [], now: true });
  await waitFor(() => lastItems(w.panel).some((i) => i.id === 'b' && i.unconfirmed), 'Not confirmed');
  assert.equal(await w.queue.claims.has(sid(1), 'b'), true);
});
