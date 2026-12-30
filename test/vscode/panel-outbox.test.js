'use strict';
// Messages an earlier page stored on the client and never saw through (`outbox.back`): each is typed at most once, whatever was lost in between, a plain one
// goes by itself once, and everything else waits for the user. Both sides of each rule of docs/chat-panel/local-first.md. Fake editor, fake input channel.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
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
const back = ({ t, panel }, items, now = Date.now()) => panel.send({ v: 1, type: 'outbox.back', now, items: items.map((item) => ({ chat: t.panels.copies.keyOf(sid(1)), ...item })) });
const say = (panel, id, text) => panel.send({ v: 1, type: 'composer.send', text, clientId: id, attachments: [] });
/** The tab is hidden, and with it its page goes; later it is shown and a new page says `ready`. */
const hide = ({ t, panel, entry }) => {
  panel.visible = false;
  t.panels.onViewState(entry, false);
};
const show = ({ t, panel, entry }) => {
  panel.visible = true;
  t.panels.onViewState(entry, true);
  panel.send({ v: 1, type: 'ready' });
};
const lastItems = (panel) => (panel.got('queue.items').at(-1) || { items: [] }).items;
const dropped = (panel) => panel.got('input.dropped').map((m) => m.clientId);
const texts = (input) => input.world.sends.map(([text]) => text);
/** Everything the host does with a message it was handed is behind it. */
const settle = async ({ t, entry }) => {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  await t.panels.composer.queue.pump(entry);
};

const withPanel = (name, options, fn = options) => test(name, typeof options === 'object' ? options : {}, async () => {
  const world = await open();
  try {
    await fn(world);
  } finally {
    world.t.cleanup();
  }
});

withPanel('a plain message that was never typed goes by itself, once, also when it is handed over twice', async (w) => {
  back(w, [kept('p1', 'hello')]);
  await waitFor(() => w.input.world.sends.length === 1, 'the send');
  back(w, [kept('p1', 'hello')]);
  await settle(w);
  assert.deepEqual(texts(w.input), ['hello']);
});

withPanel('several go one per turn, in the order they were sent', async (w) => {
  back(w, [kept('p1', 'one'), kept('p2', 'two')]);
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
    back(w, [item]);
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
  back(w, [kept('p1', 'fresh', { at: Date.now() - GOES_BY_ITSELF_MS + 60000 })]);
  await waitFor(() => w.input.world.sends.length === 1, 'the send');
});

withPanel('the age is read against the clock of the client that stamped it', async (w) => {
  const slow = Date.now() - 3 * GOES_BY_ITSELF_MS;
  back(w, [kept('p1', 'sent a second ago', { at: slow - 1000 })], slow);
  await waitFor(() => w.input.world.sends.length === 1, 'the send');
});

for (const waitingFor of ['permission prompt', 'dialog open', 'input needed']) {
  withPanel(`nothing is typed while the session waits (${waitingFor}); it goes when the wait is over`, async (w) => {
    w.input.world.state = 'waiting';
    w.input.world.waitingFor = waitingFor;
    back(w, [kept('p1', 'hello')]);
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
  await w.queue.claims.take('message', 'p1');
  w.input.world.delivered.add('p1');
  back(w, [kept('p1')]);
  await waitFor(() => dropped(w.panel).includes('p1'), 'the word');
  await settle(w);
  assert.deepEqual(texts(w.input), []);
});

withPanel('one that was begun and is not in the transcript is followed, never typed again by itself', async (w) => {
  await w.queue.claims.take('message', 'p1');
  back(w, [kept('p1')]);
  await waitFor(() => w.input.world.adopted.includes('p1'), 'the watch');
  await settle(w);
  assert.deepEqual(texts(w.input), []);
  w.queue.unconfirmed(w.entry, 'p1');
  await settle(w);
  assert.equal(lastItems(w.panel)[0].unconfirmed, true, 'it reads Not confirmed');
  assert.deepEqual(texts(w.input), []);
});

withPanel('a command that was begun leaves nothing to look for: Not confirmed at once', async (w) => {
  await w.queue.claims.take('message', 'c1');
  back(w, [kept('c1', '/model opus')]);
  await waitFor(() => lastItems(w.panel).length === 1, 'the item');
  await settle(w);
  assert.equal(lastItems(w.panel)[0].unconfirmed, true);
  assert.deepEqual(texts(w.input), []);
});

withPanel('a command hidden behind a control character that was begun is Not confirmed too, not followed as words', async (w) => {
  await w.queue.claims.take('message', 'c1');
  back(w, [kept('c1', '\u0001/model opus')]);
  await waitFor(() => lastItems(w.panel).length === 1, 'the item');
  assert.equal(lastItems(w.panel)[0].unconfirmed, true);
  assert.deepEqual(w.input.world.adopted, []);
});

withPanel('the first message of a new session that was begun is Not confirmed on a tab revived without a session id, not followed', async (w) => {
  const draft = w.t.panels.openDraft(DOCS);
  const panel = w.t.all.at(-1);
  panel.send({ v: 1, type: 'ready' });
  await w.queue.claims.take('message', 'd1');
  back({ t: w.t, panel }, [kept('d1', 'first words', { chat: `draft:${draft.state.draftId}` })]);
  await waitFor(() => lastItems(panel).length === 1, 'the item');
  await settle({ t: w.t, entry: draft });
  assert.deepEqual(lastItems(panel).map((i) => [i.id, i.unconfirmed]), [['d1', true]]);
  assert.deepEqual(w.input.world.adopted, []);
  assert.deepEqual(panel.got('input.pending').flatMap((m) => m.items), [], 'no bubble says Sent, waiting');
  assert.deepEqual(texts(w.input), []);
});

withPanel('one that is held already stays one item', async (w) => {
  w.input.world.state = 'working';
  await w.t.panels.composer.refresh(w.entry, { maxAgeMs: 0 });
  w.panel.send({ v: 1, type: 'composer.send', text: 'held', clientId: 'q1', attachments: [], queue: true });
  await waitFor(() => lastItems(w.panel).length === 1, 'the item');
  back(w, [kept('q1', 'held')]);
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
  back(w, [kept('q1', 'held')]);
  await waitFor(() => dropped(w.panel).includes('q1'), 'the word');
  await settle(w);
  assert.deepEqual(texts(w.input), []);
});

withPanel('one that is being typed right now is told as it stands, not typed again', async (w) => {
  let release;
  w.input.world.gate = new Promise((resolve) => { release = resolve; });
  w.panel.send({ v: 1, type: 'composer.send', text: 'slow', clientId: 's1', attachments: [] });
  await waitFor(() => w.input.world.sends.length === 1, 'the first key');
  assert.equal(Boolean(await w.queue.claimOf('s1')), true, 'it was claimed before the first key');
  back(w, [kept('s1', 'slow')]);
  release();
  await settle(w);
  assert.deepEqual(texts(w.input), ['slow']);
});

withPanel('two windows with one message: the claim lets one of them type it', async (w) => {
  const other = createClaims(w.queue.claims.dir);
  const both = await Promise.all([w.queue.claims.take('message', 'x'), w.queue.claims.take('message', 'x'), other.take('message', 'y')]);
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
  assert.equal(Boolean(await w.queue.claimOf('a')), false);
  w.panel.send({ v: 1, type: 'composer.send', text: 'some keys', clientId: 'b', attachments: [], now: true });
  await waitFor(() => lastItems(w.panel).some((i) => i.id === 'b' && i.unconfirmed), 'Not confirmed');
  assert.equal(Boolean(await w.queue.claimOf('b')), true);
});

withPanel('a tab that went on with another session never types a message of the first one: Not confirmed, also when it was never typed', async (w) => {
  say(w.panel, 'm1', 'delete the old branches');
  await waitFor(() => w.input.world.sends.length === 1, 'the send');
  hide(w);
  w.t.panels.sessions.moveTo(w.entry, { sessionId: sid(2), jobId: 'aa000001' });
  show(w);
  back(w, [kept('m1', 'delete the old branches'), kept('m2', 'and the tags')]);
  await waitFor(() => lastItems(w.panel).length > 0, 'the items');
  await settle(w);
  assert.deepEqual(texts(w.input), ['delete the old branches'], 'typed once, in the first session');
  assert.ok(lastItems(w.panel).every((i) => i.unconfirmed));
  assert.equal(lastItems(w.panel).some((i) => i.id === 'm2'), true);
});

withPanel('what was delivered to the first session is done in the second one too', async (w) => {
  say(w.panel, 'm1', 'delete the old branches');
  await waitFor(() => w.input.world.sends.length === 1, 'the send');
  hide(w);
  w.t.panels.composer.onDelivery(sid(1), 'm1', 'sent');
  w.t.panels.sessions.moveTo(w.entry, { sessionId: sid(2), jobId: 'aa000001' });
  show(w);
  back(w, [kept('m1', 'delete the old branches')]);
  await waitFor(() => dropped(w.panel).includes('m1'), 'the word');
  await settle(w);
  assert.deepEqual(texts(w.input), ['delete the old branches']);
  assert.deepEqual(lastItems(w.panel), []);
});

withPanel('the page of a tab names the session it shows: renewed when the tab moves while hidden, or when it is hidden after; never while it is on screen', async (w) => {
  const { copies } = w.t.panels;
  const names = (n) => w.panel.webview.html.includes(copies.keyOf(sid(n)));
  const first = w.panel.webview.html;
  hide(w);
  assert.equal(w.panel.webview.html, first, 'nothing changed: the page stays');
  w.t.panels.sessions.moveTo(w.entry, { sessionId: sid(2), jobId: 'aa000001' });
  assert.deepEqual([names(1), names(2)], [false, true]);
  show(w);
  const second = w.panel.webview.html;
  w.t.panels.sessions.moveTo(w.entry, { sessionId: sid(3), jobId: 'aa000001' });
  assert.equal(w.panel.webview.html, second, 'a page on screen is not loaded anew');
  hide(w);
  assert.deepEqual([names(2), names(3)], [false, true]);
});

withPanel('a new session that got its id keeps the name of its draft beside the new one, and takes back what was filed under either', async (w) => {
  const draft = w.t.panels.openDraft(DOCS);
  const panel = w.t.all.at(-1);
  panel.send({ v: 1, type: 'ready' });
  const { draftId } = draft.state;
  hide({ t: w.t, panel, entry: draft });
  w.t.panels.attachDraft(draft, { sessionId: sid(9), jobId: 'aa000009', row: { cwd: DOCS } });
  const key = w.t.panels.copies.keyOf(sid(9));
  assert.ok(panel.webview.html.includes(key) && panel.webview.html.includes(`draft:${draftId}`));
  assert.deepEqual(w.t.panels.copies.namesOf(draft), [key, `draft:${draftId}`]);
  show({ t: w.t, panel, entry: draft });
  back({ t: w.t, panel }, [kept('d1', 'first words', { chat: `draft:${draftId}` })]);
  await waitFor(() => texts(w.input).includes('first words'), 'the send');
  w.t.panels.sessions.moveTo(draft, { sessionId: sid(8), jobId: 'aa000009' });
  assert.deepEqual(w.t.panels.copies.namesOf(draft), [w.t.panels.copies.keyOf(sid(8))], 'and no longer after `/clear`');
});

for (const result of [{ status: 'refused', reason: 'waiting' }, { status: 'noLive' }]) {
  withPanel(`a message turned away (${result.status}) while the tab is hidden is not lost: Not sent, and a click sends it`, async (w) => {
    let release;
    w.input.world.gate = new Promise((resolve) => { release = resolve; });
    w.input.world.results = [result, result];
    say(w.panel, 'm1', 'please keep me');
    await waitFor(() => w.input.world.sends.length === 1, 'the send');
    hide(w);
    release();
    await waitFor(() => w.queue.holds(w.entry, 'm1') && !w.t.panels.composer.state(w.entry).pending.has('m1'), 'the item');
    await settle(w);
    const before = w.input.world.sends.length;
    show(w);
    back(w, [kept('m1', 'please keep me')]);
    await settle(w);
    assert.deepEqual(lastItems(w.panel).map((i) => [i.id, i.unsent]), [['m1', true]]);
    assert.deepEqual(dropped(w.panel), []);
    assert.equal(w.input.world.sends.length, before, 'nothing goes by itself');
    w.panel.send({ v: 1, type: 'queue.sendNow', id: 'm1' });
    await waitFor(() => w.input.world.sends.length === before + 1, 'the send');
  });
}

withPanel('a message turned away with its page on screen goes back to the box and is held nowhere', async (w) => {
  w.input.world.results = [{ status: 'refused', reason: 'waiting' }];
  say(w.panel, 'm1', 'hello');
  await waitFor(() => w.panel.got('input.refused').length === 1, 'the refusal');
  assert.equal(w.queue.holds(w.entry, 'm1'), false);
  assert.equal(await w.queue.claimOf('m1'), undefined);
});

for (const text of ['/compact', '!ls']) {
  withPanel(`${text} that was delivered while the tab was hidden is done: it is not offered again`, async (w) => {
    say(w.panel, 'k1', text);
    await waitFor(() => w.input.world.sends.length === 1, 'the send');
    hide(w);
    w.t.panels.composer.onDelivery(sid(1), 'k1', 'sent');
    show(w);
    back(w, [kept('k1', text)]);
    await waitFor(() => dropped(w.panel).includes('k1'), 'the word');
    await settle(w);
    assert.deepEqual(lastItems(w.panel), []);
    assert.equal(w.input.world.sends.length, 1);
  });
}

withPanel('names of lost files longer than a note do not hold up the messages after them', async (w) => {
  back(w, [kept('f1', 'see', { files: [{ id: 'gone', name: 'x'.repeat(400) }] }), kept('p2', 'second')]);
  await waitFor(() => texts(w.input).includes('second'), 'the message after it');
  assert.deepEqual(lastItems(w.panel).map((i) => [i.id, i.unsent]), [['f1', true]]);
  const [note] = w.panel.got('composer.notice').filter((m) => m.text.includes('xxx'));
  assert.ok(note.text.length <= 300 && /Attach it again/.test(note.text), 'and the note keeps its whole sentence');
});

withPanel('what was typed is looked for from the claim on, however late the page handed it over', async (w) => {
  await w.queue.claim('p1');
  const { at } = await w.queue.claimOf('p1');
  let asked;
  w.input.delivered = async (sessionId, items) => { asked = items; return new Set(['p1']); };
  back(w, [kept('p1')], Date.now() - 60000);
  await waitFor(() => dropped(w.panel).includes('p1'), 'the word');
  assert.equal(asked[0].sentAt, at);
});

withPanel('a claims folder that cannot take a claim leaves it unknown: nothing goes by itself', { skip: process.platform === 'win32' || process.getuid() === 0 ? 'needs file modes' : false }, async (w) => {
  const dir = tempDir('test-outbox-ro-');
  fs.chmodSync(dir, 0o500);
  try {
    w.queue.claims = createClaims(dir);
    w.input.delivered = undefined;
    back(w, [kept('p1', 'maybe typed')]);
    await settle(w);
    assert.deepEqual(texts(w.input), []);
  } finally {
    fs.chmodSync(dir, 0o700);
  }
});

withPanel('an item taken out and put back can be sent', async (w) => {
  w.input.world.state = 'working';
  await w.t.panels.composer.refresh(w.entry, { maxAgeMs: 0 });
  w.panel.send({ v: 1, type: 'composer.send', text: 'held', clientId: 'q1', attachments: [], queue: true });
  await waitFor(() => lastItems(w.panel).length === 1, 'the item');
  w.panel.send({ v: 1, type: 'queue.remove', id: 'q1' });
  w.panel.send({ v: 1, type: 'queue.undo', id: 'q1' });
  w.panel.send({ v: 1, type: 'queue.sendNow', id: 'q1' });
  await waitFor(() => texts(w.input).includes('held'), 'the send');
});

withPanel('a new page that still shows a message of the page before it: its list names it, from the claim on, before the page hands anything over', async (w) => {
  await w.queue.claim('m1');
  const { at } = await w.queue.claimOf('m1');
  const order = [];
  w.input.expect = (sessionId, messages) => order.push(['expect', sessionId, messages]);
  w.input.drawn = () => { order.push(['drawn']); return { ids: ['m1'], done: () => {} }; };
  const before = w.panel.got('transcript.init').length;
  w.panel.send({ v: 1, type: 'ready', sent: [{ clientId: 'm1', text: 'on its way' }, { clientId: 'm2', text: 'never typed' }] });
  await waitFor(() => w.panel.got('transcript.init').slice(before).some((m) => (m.settled || []).includes('m1')), 'the list');
  assert.deepEqual(order[0], ['expect', sid(1), [{ clientId: 'm1', text: 'on its way', sentAt: at }]], 'one that was never claimed was never typed: no record is looked for');
  assert.equal(order[1][0], 'drawn');
});

withPanel('a page whose message is drawn already, and only then known to be sent from here, is told to take the bubble away', async (w) => {
  w.t.panels.composer.onDrawn(sid(1), 'm9');
  assert.deepEqual(dropped(w.panel), ['m9']);
  assert.doesNotThrow(() => w.t.panels.composer.onDrawn(sid(7), 'm9'), 'a session without a panel');
});

withPanel('a message of files only, its tab hidden and shown while it waits: it is looked for by the mention that was typed, also after a reload', async (w) => {
  w.input.world.state = 'working';
  let release;
  w.input.world.gate = new Promise((resolve) => { release = resolve; });
  const expected = [];
  w.input.expect = (sessionId, messages) => expected.push(...messages);
  const file = path.join(DOCS, 'report.csv');
  w.queue.wait(w.entry, { id: 'f1', text: '', files: [{ kind: 'file', name: 'report.csv', path: file }], named: [], at: Date.now(), unsent: true });
  const sending = w.queue.sendNow(w.entry, 'f1');
  await waitFor(() => w.input.world.sends.length === 1, 'the send');
  const [[typed]] = w.input.world.sends;
  assert.ok(typed.includes('report.csv'));
  hide(w);
  w.panel.visible = true;
  w.t.panels.onViewState(w.entry, true);
  const page = { v: 1, type: 'ready', sent: [{ clientId: 'f1', text: '' }] };
  w.panel.send(page);
  await waitFor(() => expected.length === 1, 'the message');
  assert.equal(expected[0].text, typed);
  // The window is loaded again: only what was saved is known.
  release();
  await sending;
  w.queue.entries = new WeakMap();
  const asked = [];
  w.input.delivered = async (sessionId, items) => { asked.push(...items); return new Set(); };
  w.input.adopt = (sessionId, id, text) => w.input.world.adopted.push(text);
  w.panel.send(page);
  await waitFor(() => expected.length === 2 && w.input.world.adopted.length === 1, 'the message again');
  assert.deepEqual([expected[1].text, asked[0].text, w.input.world.adopted[0]], [typed, typed, typed]);
  w.queue.entries = new WeakMap();
  w.queue.memento.update('familiar.none', []);
  w.panel.send({ ...page, sent: [{ clientId: 'unknown', text: '' }] });
  await settle(w);
  assert.equal(expected.some((m) => m.clientId === 'unknown'), false, 'a message without any words known is not looked for');
});
