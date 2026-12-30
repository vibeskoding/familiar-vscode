'use strict';
// A message above the box that was tried before, with the real queue, composer and input channel over a pretend CLI: whatever the user does with the row in
// between (edit it, take it out and back, a try that fails before a key), the next Send now still knows that a copy may lie in the CLI's box or in the
// transcript, so no message goes in twice or glued to another.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, sid, DOCS } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { cleanup } = require('../core/helpers');
const { InputChannel } = require('../../src/core/input-channel');
const frames = require('../../src/core/input-frames');
const { check } = require('../../src/core/input-commands');

test.after(cleanup);

const PASTE = /\[200~([\s\S]*)\x1b\[201~/;

/** `cli`: `enter` false loses the Enter of a paste (the text stays in the box); `records` false writes the record of a prompt only on `catchUp()`; `opens` false opens no terminal. */
async function open() {
  const cli = { clock: Date.now(), box: '', entered: [], enter: true, records: true, opens: true, transcript: [], late: [] };
  let panels;
  const row = () => ({ jobId: 'aa000001', cwd: DOCS, state: 'done', row: { id: 'aa000001', kind: 'background', pid: 7, state: 'done', sessionId: sid(1), cwd: DOCS } });
  const write = (bytes) => {
    if (frames.isClear(bytes)) cli.box = '';
    const pasted = PASTE.exec(bytes);
    if (!pasted) return;
    cli.box += pasted[1];
    if (!cli.enter) return;
    cli.entered.push(cli.box);
    (cli.records ? cli.transcript : cli.late).push({ type: 'user', uuid: `r${cli.entered.length}`, timestamp: new Date(cli.clock).toISOString(), message: { role: 'user', content: cli.box } });
    cli.box = '';
  };
  cli.catchUp = () => cli.transcript.push(...cli.late.splice(0));
  const channel = new InputChannel({
    openTerminal: async () => {
      let closed = false;
      return cli.opens ? { write, show() {}, hide() {}, dispose() { closed = true; }, isClosed: () => closed } : undefined;
    },
    probe: async () => cli.transcript, agentRow: async () => row(), checkText: async (_id, text) => check(text), readBox: async () => cli.box,
    onDelivery: (...args) => panels.composer.onDelivery(...args), now: () => cli.clock, sleep: async (ms) => { cli.clock += ms; },
  });
  const input = {
    available: true, tracking: false, agentRow: async () => row(), records: async () => cli.transcript, commands: async () => undefined, poll: async () => {},
    delivered: async (id, items) => {
      channel.expect(id, items.map((i) => ({ clientId: i.id, text: i.text, sentAt: i.sentAt, lost: i.unconfirmed === true })));
      await channel.arrived(id, 0);
      return new Set(items.filter((i) => channel.isTaken(id, i.id)).map((i) => i.id));
    },
  };
  for (const name of ['send', 'retry', 'unfollow', 'expect', 'drawn', 'adopt']) input[name] = (...args) => channel[name](...args);
  const t = setup({ input });
  ({ panels } = t);
  const panel = await t.open(1);
  await waitFor(() => panel.got('composer.session').length > 0, 'the footer facts');
  const entry = panels.entries.get(sid(1));
  const { queue } = panels.composer;
  queue.clock = () => cli.clock;
  const rows = () => queue.of(entry).queue.list();
  /** A first try of `text` that ends Not confirmed. */
  const tried = async (text) => {
    queue.wait(entry, { id: 'm1', text, files: [], named: [], at: cli.clock, unsent: true });
    await queue.sendNow(entry, 'm1');
    assert.deepEqual(rows().map((i) => [i.text, i.unconfirmed]), [[text, true]]);
  };
  return { cli, queue, entry, rows, tried, panel, channel, done: () => { channel.dispose(); t.cleanup(); } };
}

const withCli = (name, fn) => test(name, async () => {
  const world = await open();
  try {
    await fn(world);
  } finally {
    world.done();
  }
});

withCli('the Enter was lost and the words stand in the box: the edited message is never glued to them', async ({ cli, queue, entry, rows, tried }) => {
  cli.enter = false;
  await tried('delete the old logs');
  cli.box = 'delete the old logs';
  cli.enter = true;
  queue.edit(entry, 'm1', 'wait, do nothing');
  await queue.sendNow(entry, 'm1');
  assert.deepEqual(cli.entered, [], 'the box holds other words');
  assert.deepEqual(rows().map((i) => i.text), ['wait, do nothing'], 'it waits for the user');
  cli.box = '';
  await queue.sendNow(entry, 'm1');
  assert.deepEqual(cli.entered, ['wait, do nothing']);
  assert.deepEqual(rows(), []);
});

withCli('taken out, put back and sent: the copy of the first try, recorded meanwhile, is that message', async ({ cli, queue, entry, rows, tried }) => {
  cli.records = false;
  await tried('deploy it');
  const typed = cli.entered.length;
  queue.remove(entry, 'm1');
  queue.undo(entry, 'm1');
  cli.catchUp();
  await queue.sendNow(entry, 'm1');
  assert.equal(cli.entered.length, typed, 'nothing is typed again');
  assert.deepEqual(rows(), []);
});

withCli('taken out, recorded, put back: the row goes by itself', async ({ cli, queue, entry, rows, tried }) => {
  cli.records = false;
  await tried('deploy it');
  queue.remove(entry, 'm1');
  cli.catchUp();
  queue.undo(entry, 'm1');
  await waitFor(() => rows().length === 0, 'the row to go');
});

withCli('a second try fails before a key: the message still counts as typed, and the third finds the copy of the first', async ({ cli, queue, entry, rows, tried, channel }) => {
  cli.records = false;
  await tried('deploy it');
  const typed = cli.entered.length;
  const [{ triedAt }] = rows();
  cli.opens = false;
  cli.clock += 60000;
  await queue.sendNow(entry, 'm1');
  assert.deepEqual(rows().map((i) => [i.unconfirmed, i.unsent, i.triedAt]), [[true, undefined, triedAt]], 'Not confirmed since the first try, not Not sent');
  assert.equal(channel.ledgerOf(sid(1)).isWaiting('m1'), true, 'its record may still come');
  cli.opens = true;
  cli.catchUp();
  await queue.sendNow(entry, 'm1');
  assert.equal(cli.entered.length, typed, 'nothing is typed again');
  assert.deepEqual(rows(), []);
});

withCli('no try typed a key: it is Not sent, and a record that says the same is someone else\'s', async ({ cli, queue, entry, rows, channel }) => {
  cli.opens = false;
  queue.wait(entry, { id: 'm1', text: 'yes', files: [], named: [], at: cli.clock, unsent: true });
  await queue.sendNow(entry, 'm1');
  assert.deepEqual(rows().map((i) => [i.unconfirmed, i.unsent]), [[undefined, true]]);
  assert.equal(channel.ledgerOf(sid(1)).isWaiting('m1'), false);
});
