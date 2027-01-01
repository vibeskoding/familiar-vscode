'use strict';
// The input channel against a fake terminal, a fake transcript and a virtual clock: the rules of spikes/io/REPORT.md section 5
// (settle, one write, confirm and one retry, Esc to stop, Ctrl+U for a remaining draft, never a detaching key, dialogs, per-burst terminals).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { InputChannel, SETTLE_MS, READY_FLOOR_MS, CONFIRM_MS, FLUSH_MS, ROW_MS, OPEN_MS, SEND_MAX_MS, STEP_MAX_MS } = require('../../src/core/input-channel');
const frames = require('../../src/core/input-frames');
const cmd = require('../../src/core/input-commands');
const { SENDING_TIMEOUT_MS } = require('../../src/core/input-delivery');

const SID = '00000000-0000-4000-8000-000000000001';
const CWD = path.resolve('work-docs');
const OUTSIDE = path.resolve('work-other');
const T0 = Date.parse('2026-12-22T10:00:00.000Z');
const { ESC, CR } = frames;
const paste = (text) => frames.pasteFrame(text);
const iso = (t) => new Date(t).toISOString();
/** What the page's transcript tells the channel when it is about to draw `records`: the ids of the messages they hold; what follows is done, as after the post. */
const draw = (channel, sessionId, records) => {
  const { ids, done } = channel.drawn(sessionId, records.map((record) => ({ id: record.uuid, at: Date.parse(record.timestamp), record })));
  done();
  return ids;
};
const typed = (uuid, content, t) => ({ type: 'user', uuid, timestamp: iso(t), message: { content } });

/** A channel on fakes. `world` holds the pretend CLI: what a write does to the transcript and to the agent row. */
function setup({ state = 'done', records = [], registry = new Set(['context', 'status', 'add-dir', 'compact', 'model']), keep = false, ready, started } = {}) {
  const clock = { t: T0 };
  const world = { records: [...records], row: { jobId: 'aa000001', cwd: CWD, state, waitingFor: undefined }, accept: () => true, dialogOnPaste: false, closeDialogAfterPolls: undefined, polls: 0, onEsc: undefined, needs: undefined, box: '' };
  const log = { writes: [], opened: [], shown: 0, hidden: 0, disposed: 0, steps: [], screens: [], deliveries: [], at: [] };
  const timers = { handles: new Map(), n: 0, set(fn, ms) { this.n += 1; const id = this.n; this.handles.set(id, { fn: () => { this.handles.delete(id); fn(); }, ms }); return id; }, clear(h) { this.handles.delete(h); } };
  let closed = false;
  /** The bracketed paste being received: a long one comes in pieces, and the CLI takes it when it ends. */
  let frame;
  const terminal = {
    write(bytes) {
      log.writes.push(bytes);
      log.at.push(clock.t);
      if (frames.isClear(bytes) && world.box) world.box = '';
      if (bytes === ESC && world.onEsc) world.onEsc();
      if (bytes === frames.KEYS.enter) world.row.waitingFor = undefined;
      if (bytes.startsWith(`${ESC}[200~`)) frame = '';
      if (frame !== undefined) frame += bytes;
      if (frame !== undefined && frame.endsWith(`${ESC}[201~${CR}`)) {
        const text = frame.slice(6, -(6 + 1));
        frame = undefined;
        // During a turn the CLI holds a typed command in its queue and writes a queue entry for it; one it runs at once (/rename) writes only records
        // without a time stamp (CLI 2.1.357). Either way the command's own record comes later, if ever.
        const midTurn = /^[/!]/.test(text) && world.row && world.row.state === 'working';
        if (midTurn && world.runsAtOnce) world.records.push({ type: 'custom-title', customTitle: text, sessionId: SID });
        else if (midTurn) world.records.push({ type: 'queue-operation', operation: 'enqueue', timestamp: iso(clock.t), sessionId: SID, content: text });
        else if (world.accept(text, log.writes.length) && !(world.dialogNoRecord && text.startsWith('/'))) world.records.push({ type: 'user', timestamp: iso(clock.t), message: { role: 'user', content: text.startsWith('/') ? `<command-name>${text.split(' ')[0]}</command-name>` : text } });
        if ((world.dialogOnPaste || world.dialogNoRecord) && world.row && world.row.state !== 'working' && text.startsWith('/')) world.row.waitingFor = 'dialog open';
      }
    },
    show() { log.shown += 1; },
    hide() { log.hidden += 1; },
    dispose() { log.disposed += 1; closed = true; },
    isClosed: () => closed,
    ready,
    started,
    inUse(on) { log.inUse = [...(log.inUse || []), on]; },
  };
  const channel = new InputChannel({
    openTerminal: async (target) => { log.opened.push({ ...target, at: clock.t }); closed = false; return terminal; },
    probe: async () => world.records,
    agentRow: async () => {
      if (world.gate) await world.gate;
      if (world.row && world.row.waitingFor && world.closeDialogAfterPolls !== undefined) {
        world.polls += 1;
        if (world.polls > world.closeDialogAfterPolls) world.row.waitingFor = undefined;
      }
      return world.row && { ...world.row };
    },
    jobNeeds: async () => {
      if (world.needs instanceof Error) throw world.needs;
      return world.needs;
    },
    checkText: async (_id, text) => cmd.check(text, registry),
    readBox: async () => world.box,
    onDelivery: (sessionId, clientId, deliveryState) => log.deliveries.push([clientId, deliveryState]),
    onStep: (sessionId, what, command) => { log.steps.push(what); if (command) log.screens.push(command); },
    now: () => clock.t,
    sleep: async (ms) => { clock.t += ms; },
    timers,
    keepWhileWorking: keep,
  });
  return { channel, clock, world, log, timers, terminal };
}

test('the terminal is created lazily, with the job id, and nothing is written before it has settled for 1 s', async () => {
  const { channel, log } = setup();
  assert.equal(log.opened.length, 0);
  assert.equal((await channel.send(SID, 'hello', { clientId: 'm1' })).status, 'sent');
  assert.deepEqual(log.opened.map((o) => [o.jobId, o.cwd]), [['aa000001', CWD]]);
  assert.ok(log.at[0] - log.opened[0].at >= SETTLE_MS);
  channel.dispose();
});

test('a message is one write: bracketed paste, sanitised text, end of paste, CR; its delivery goes Sending then Sent', async () => {
  const { channel, log } = setup();
  const result = await channel.send(SID, 'line1\nline2\u0003', { clientId: 'm1' });
  assert.equal(result.status, 'sent');
  assert.deepEqual(log.writes, [`${ESC}[200~line1\nline2${ESC}[201~${CR}`]);
  assert.deepEqual(log.deliveries, [['m1', 'sending'], ['m1', 'sent']]);
  channel.dispose();
});

test('an unconfirmed message gets Ctrl+U and one more write, then it is confirmed', async () => {
  const { channel, log, world } = setup();
  world.accept = (_text, writeNumber) => writeNumber >= 3;
  world.box = 'hello';
  const result = await channel.send(SID, 'hello', { clientId: 'm1' });
  assert.equal(result.status, 'sent');
  assert.deepEqual(log.writes, [paste('hello'), frames.KEYS.clearLine, paste('hello')]);
  channel.dispose();
});

test('a message that never shows is written at most twice and ends as Not sent', async () => {
  const { channel, log, world, clock } = setup();
  world.accept = () => false;
  const start = clock.t;
  const result = await channel.send(SID, 'hello', { clientId: 'm1' });
  assert.equal(result.status, 'failed');
  assert.equal(log.writes.filter((w) => w === paste('hello')).length, 2);
  assert.deepEqual(log.deliveries.at(-1), ['m1', 'failed']);
  assert.ok(clock.t - start < 15000);
  channel.dispose();
});

test('Retry after Not sent writes again; when the message showed up after all it writes nothing', async () => {
  const a = setup();
  a.world.accept = () => false;
  await a.channel.send(SID, 'hello', { clientId: 'm1' });
  a.world.accept = () => true;
  const writes = a.log.writes.length;
  assert.equal((await a.channel.retry('m1')).status, 'sent');
  assert.equal(a.log.writes.length, writes + 1);
  a.channel.dispose();

  const b = setup();
  b.world.accept = () => false;
  const sentAt = b.clock.t;
  await b.channel.send(SID, 'hello', { clientId: 'm2' });
  b.world.records.push({ type: 'user', timestamp: iso(sentAt + CONFIRM_MS), message: { content: 'hello' } });
  const before = b.log.writes.length;
  assert.equal((await b.channel.retry('m2')).status, 'sent');
  assert.equal(b.log.writes.length, before);
  assert.deepEqual(b.log.deliveries.at(-1), ['m2', 'sent']);
  assert.equal((await b.channel.retry('m2')).status, 'unknown');
  b.channel.dispose();
});

test('Ctrl+U goes first when the last prompt has no reply and no interrupt (a restored draft, finding S2)', async () => {
  const { channel, log, world } = setup({ records: [{ type: 'user', timestamp: iso(T0 - 5000), message: { content: 'old essay request' } }] });
  world.box = 'old essay request';
  await channel.send(SID, 'next', { clientId: 'm1' });
  assert.deepEqual(log.writes, [frames.KEYS.clearLine, paste('next')]);
  channel.dispose();

  const clean = setup({ records: [{ type: 'user', timestamp: iso(T0 - 5000), message: { content: 'q' } }, { type: 'assistant', timestamp: iso(T0 - 4000), message: { model: 'm' } }] });
  await clean.channel.send(SID, 'next');
  assert.deepEqual(clean.log.writes, [paste('next')]);
  clean.channel.dispose();
});

test('a message sent while the agent works is written once, stays Queued, and becomes Sent when the transcript shows it', async () => {
  const { channel, log, world, clock } = setup({ state: 'working' });
  world.accept = () => false;
  const result = await channel.send(SID, 'later', { clientId: 'q1' });
  assert.equal(result.status, 'queued');
  assert.deepEqual(log.writes, [paste('later')]);
  assert.deepEqual(log.deliveries, [['q1', 'sending'], ['q1', 'queued']]);
  assert.equal(channel.tracking, true);
  clock.t += 20000;
  await channel.poll();
  assert.deepEqual(log.deliveries, [['q1', 'sending'], ['q1', 'queued']]);
  world.records.push({ type: 'user', timestamp: iso(clock.t), message: { content: 'later' } });
  await channel.poll();
  assert.deepEqual(log.deliveries.at(-1), ['q1', 'sent']);
  assert.equal(channel.tracking, false);
  channel.dispose();
});

test('poll turns a message still Sending after 15 s into Not sent', async () => {
  const { channel, log, clock, world } = setup();
  world.accept = () => false;
  channel.delivery.start('x', { text: 'x', sessionId: SID });
  clock.t += 15000;
  await channel.poll();
  assert.deepEqual(log.deliveries.at(-1), ['x', 'failed']);
  channel.dispose();
});

test('no live job: nothing is opened or written', async () => {
  const { channel, log, world } = setup();
  world.row = undefined;
  assert.equal((await channel.send(SID, 'hi')).status, 'noLive');
  assert.equal(await channel.stop(SID), 'noLive');
  assert.equal((await channel.addDir(SID, OUTSIDE)).status, 'noLive');
  assert.equal(log.opened.length, 0);
  channel.dispose();
});

test('writes of one session do not interleave and share one terminal', async () => {
  const { channel, log } = setup();
  const results = await Promise.all([channel.send(SID, 'one'), channel.send(SID, 'two'), channel.send(SID, 'three')]);
  assert.deepEqual(results.map((r) => r.status), ['sent', 'sent', 'sent']);
  assert.equal(log.opened.length, 1);
  assert.deepEqual(log.writes.filter((w) => w.startsWith(`${ESC}[200~`)), [paste('one'), paste('two'), paste('three')]);
  channel.dispose();
});

test('Stop is Esc, never Ctrl+C: confirmed by the interrupt record or by the agent leaving working', async () => {
  const a = setup({ state: 'working' });
  a.world.onEsc = () => a.world.records.push({ type: 'user', timestamp: iso(a.clock.t), message: { content: '[Request interrupted by user]' } });
  assert.equal(await a.channel.stop(SID), 'stopped');
  assert.deepEqual(a.log.writes, [ESC]);
  a.channel.dispose();

  const b = setup({ state: 'working' });
  b.world.onEsc = () => { b.world.row.state = 'done'; };
  assert.equal(await b.channel.stop(SID), 'stopped');
  b.channel.dispose();
});

test('Stop sends Esc once more after 1 s when nothing changed, then reports unconfirmed', async () => {
  const { channel, log } = setup({ state: 'working' });
  assert.equal(await channel.stop(SID), 'unconfirmed');
  assert.deepEqual(log.writes, [ESC, ESC]);
  assert.ok(log.writes.every((w) => w !== '\u0003'));
  channel.dispose();
});

test('Stop after the turn ended while background agents run (state done, status busy) is confirmed by the first Esc: no second Esc reaches the idle prompt', async () => {
  const { channel, log, world } = setup({ state: 'working' });
  world.row.row = { state: 'working', status: 'busy' };
  world.onEsc = () => { world.row.row = { state: 'done', status: 'busy' }; };
  assert.equal(await channel.stop(SID), 'stopped');
  assert.deepEqual(log.writes, [ESC]);
  channel.dispose();
});

test('Stop writes no second Esc when the turn has ended by the retry, though the listing still counts the session as working (background agents)', async () => {
  const { channel, log, world } = setup({ state: 'working' });
  world.row.row = { state: 'done', status: 'busy' };
  assert.equal(await channel.stop(SID), 'stopped');
  assert.deepEqual(log.writes, [ESC], 'one Esc: a second one on the idle prompt would be the CLI\'s double Esc');
  channel.dispose();
});

test('Stop works even when a send is still in flight (it does not wait behind the write chain)', async () => {
  const { channel, log, world } = setup({ state: 'working' });
  world.onEsc = () => { world.row.state = 'done'; };
  const pending = channel.send(SID, 'later');
  assert.equal(await channel.stop(SID), 'stopped');
  await pending;
  assert.ok(log.writes.includes(ESC));
  channel.dispose();
});

test('pressMode writes exactly one Shift+Tab and nothing else; it never confirms and never repeats', async () => {
  const { channel, log } = setup({ records: [{ type: 'permission-mode', permissionMode: 'default' }] });
  assert.equal(await channel.pressMode(SID), 'sent');
  assert.deepEqual(log.writes, [frames.KEYS.cycleMode]);
  channel.dispose();
});

test('pressMode without a live job writes nothing and opens nothing', async () => {
  const { channel, log, world } = setup();
  world.row = undefined;
  assert.equal(await channel.pressMode(SID), 'noLive');
  assert.deepEqual([log.writes.length, log.opened.length], [0, 0]);
  channel.dispose();
});

test('a command that runs locally leaves a system local_command record, which confirms it (observed with /context, 2026-12-22)', async () => {
  const { channel, log, world, terminal } = setup();
  const write = terminal.write;
  terminal.write = (bytes) => {
    write(bytes);
    if (bytes.includes('/context')) world.records.splice(world.records.length - 1, 1, { type: 'system', subtype: 'local_command', timestamp: iso(Date.parse(world.records.at(-1).timestamp)), content: '<command-name>/context</command-name>' });
  };
  const result = await channel.send(SID, '/context', { clientId: 'k1' });
  assert.equal(result.status, 'sent');
  assert.equal(log.writes.filter((w) => w.includes('/context')).length, 1, 'not written twice');
  channel.dispose();
});

test('add-dir outside the session folder: the trust dialog is answered with Enter (option 1), never with 2', async () => {
  const { channel, log, world } = setup();
  world.dialogOnPaste = true;
  const result = await channel.addDir(SID, OUTSIDE);
  assert.equal(result.status, 'sent');
  assert.equal(result.step, 'answered');
  assert.deepEqual(log.writes, [paste(`/add-dir ${OUTSIDE}`), CR]);
  assert.equal(log.shown, 0);
  assert.ok(!log.writes.includes('2'));
  channel.dispose();
});

test('add-dir inside the session folder: no dialog, no key, no terminal', async () => {
  const { channel, log } = setup();
  const result = await channel.addDir(SID, path.join(CWD, 'sub'));
  assert.deepEqual([result.status, result.step], ['sent', 'none']);
  assert.deepEqual(log.writes, [paste(`/add-dir ${path.join(CWD, 'sub')}`)]);
  assert.equal(log.shown, 0);
  channel.dispose();
});

test('add-dir while the agent works is queued and no dialog is waited for', async () => {
  const { channel, log } = setup({ state: 'working' });
  const result = await channel.addDir(SID, OUTSIDE);
  assert.equal(result.status, 'queued');
  assert.equal(result.step, undefined);
  assert.equal(log.writes.length, 1);
  channel.dispose();
});

test('add-dir refuses a relative path, a path with control characters, and a path that is not a string', async () => {
  const { channel, log } = setup();
  for (const bad of ['relative/dir', `${OUTSIDE}\n/exit`, `${OUTSIDE}\u001b`, '', undefined, 42, `${OUTSIDE}\0`]) assert.deepEqual(await channel.addDir(SID, bad), { status: 'refused', reason: 'path' }, String(bad));
  assert.equal(log.writes.length, 0);
  channel.dispose();
});

test('add-dir: a dialog that Enter does not close is handed to the terminal step', async () => {
  const { channel, log, world } = setup();
  world.dialogOnPaste = true;
  let enters = 0;
  const write = channel.write.bind(channel);
  channel.write = (entry, bytes) => {
    if (bytes === CR) { enters += 1; return; }
    write(entry, bytes);
  };
  world.closeDialogAfterPolls = 400;
  const result = await channel.addDir(SID, OUTSIDE);
  assert.equal(enters, 1);
  assert.equal(result.step, 'terminal');
  assert.equal(log.shown, 1);
  assert.equal(log.hidden, 0, 'hiding would close the whole terminal panel of the user');
  channel.dispose();
});

test('a command that opens a dialog reveals the terminal, waits until the dialog closes and reports the return (DV-3)', async () => {
  const { channel, log, world } = setup();
  world.dialogOnPaste = true;
  world.closeDialogAfterPolls = 30;
  const result = await channel.send(SID, '/status');
  assert.equal(result.status, 'sent');
  assert.equal(result.step, 'terminal');
  assert.deepEqual(log.steps, ['shown', 'returned']);
  assert.equal(log.shown, 1);
  assert.equal(log.hidden, 0);
  assert.deepEqual(log.writes, [paste('/status')]);
  channel.dispose();
});

test('the terminal step is bounded to 10 minutes and its polls back off', async () => {
  const { channel, log, world, clock } = setup();
  world.dialogOnPaste = true;
  let reads = 0;
  const original = channel.deps.agentRow;
  channel.deps.agentRow = async (...args) => { reads += 1; return original(...args); };
  const start = clock.t;
  await channel.send(SID, '/status');
  assert.deepEqual(log.steps, ['shown', 'returned']);
  assert.ok(clock.t - start <= STEP_MAX_MS + 10000);
  assert.ok(reads < 400, `the step polls with a backoff, not every 500 ms (${reads} reads)`);
  channel.dispose();
});

test('the terminal step ends when the user closes the terminal', async () => {
  const { channel, log, world, terminal } = setup();
  world.dialogOnPaste = true;
  let reads = 0;
  const original = channel.deps.agentRow;
  channel.deps.agentRow = async (...args) => {
    reads += 1;
    if (reads === 12) terminal.dispose();
    return original(...args);
  };
  const result = await channel.send(SID, '/status');
  assert.equal(result.step, 'terminal');
  assert.deepEqual(log.steps, ['shown', 'returned']);
  assert.ok(reads < 30);
  channel.dispose();
});

test('a command that opens no dialog does not reveal anything', async () => {
  const { channel, log } = setup();
  const result = await channel.send(SID, '/context');
  assert.equal(result.status, 'sent');
  assert.equal(log.shown, 0);
  channel.dispose();
});

test('Familiar cannot be made to write a raw key (Ctrl+C, Ctrl+D, Ctrl+Z, Left) or a control inside a paste', async () => {
  const { channel, terminal } = setup();
  const entry = { terminal };
  for (const bytes of ['/exit\r', '\u0003', '\u0004', '\u001a', '\u001b[D', '', `${ESC}[200~x\u0003${ESC}[201~${CR}`]) assert.throws(() => channel.write(entry, bytes), /not a known frame/, JSON.stringify(bytes));
  channel.dispose();
});

// Attach lifetime: the terminal exists only while an operation of the session is in flight (owner rule 2026-12-22: Familiar must never
// change another client's layout; a shared session lays out at its smallest attached client).
const tick = () => new Promise((r) => setImmediate(r));

test('attach lifetime: nothing is attached until a send, and the terminal is disposed as soon as the CLI has taken the message', async () => {
  const { channel, log, timers } = setup();
  assert.equal(log.opened.length, 0);
  assert.equal(log.disposed, 0);
  assert.equal((await channel.send(SID, 'hi')).status, 'sent');
  assert.equal(log.opened.length, 1);
  assert.equal(log.disposed, 1, 'disposed when the send resolved, not after an idle time');
  assert.equal(timers.handles.size, 0, 'no idle timer is left');
  assert.equal(channel.sessions.size, 0);
  await channel.send(SID, 'again');
  assert.equal(log.opened.length, 2, 'the next send attaches again');
  assert.equal(log.disposed, 2);
  channel.dispose();
});

test('attach lifetime: a burst shares one attach, in order, and nothing is lost', async () => {
  const { channel, log } = setup();
  const results = await Promise.all(['one', 'two', 'three', 'four'].map((t, i) => channel.send(SID, t, { clientId: `m${i}` })));
  assert.deepEqual(results.map((r) => r.status), ['sent', 'sent', 'sent', 'sent']);
  assert.equal(log.opened.length, 1);
  assert.equal(log.disposed, 1);
  assert.deepEqual(log.writes, ['one', 'two', 'three', 'four'].map(paste));
  channel.dispose();
});

test('attach lifetime: a send that arrives during an attach joins it; one that arrives after it closed opens a new one', async () => {
  const { channel, log, clock } = setup();
  const open = channel.deps.openTerminal;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  channel.deps.openTerminal = async (target) => { const terminal = await open(target); await held; return terminal; };
  const first = channel.send(SID, 'first');
  while (log.opened.length === 0) await tick();
  const second = channel.send(SID, 'second');
  release();
  await Promise.all([first, second]);
  assert.equal(log.opened.length, 1, 'joined');
  assert.equal(log.disposed, 1);
  assert.deepEqual(log.writes, [paste('first'), paste('second')]);
  clock.t += 1;
  await channel.send(SID, 'third');
  assert.equal(log.opened.length, 2);
  assert.equal(log.disposed, 2);
  channel.dispose();
});

test('attach lifetime: the terminal stays while a later message of the burst still waits for its turn, even when the first fails', async () => {
  const { channel, log, world } = setup();
  world.accept = (text) => text !== 'lost';
  const [a, b] = await Promise.all([channel.send(SID, 'lost'), channel.send(SID, 'kept')]);
  assert.equal(a.status, 'failed');
  assert.equal(b.status, 'sent');
  assert.equal(log.opened.length, 1);
  assert.equal(log.disposed, 1);
  assert.ok(log.writes.includes(paste('kept')));
  channel.dispose();
});

test('attach lifetime: a waiting session is refused before anything is attached or written', async () => {
  const { channel, log, world } = setup({ state: 'waiting' });
  world.row.waitingFor = 'permission prompt';
  assert.deepEqual(await channel.send(SID, 'hello'), { status: 'refused', reason: 'waiting' });
  assert.equal(await channel.pressMode(SID), 'waiting');
  assert.equal(log.opened.length, 0);
  assert.deepEqual(log.writes, []);
  channel.dispose();
});

test('attach lifetime: a prompt that appears during the settle is caught after the attach, which is then disposed with nothing written', async () => {
  const { channel, log, world } = setup();
  const original = channel.deps.agentRow;
  let reads = 0;
  channel.deps.agentRow = async (...args) => {
    reads += 1;
    if (reads === 2) world.row.waitingFor = 'permission prompt';
    return original(...args);
  };
  assert.equal((await channel.send(SID, 'x')).reason, 'waiting');
  assert.deepEqual(log.writes, []);
  assert.equal(log.opened.length, log.disposed);
  channel.dispose();
});

test('attach lifetime: a queued message keeps the terminal until the CLI shows it, then disposes it; it is written once', async () => {
  const { channel, log, world, clock } = setup({ state: 'working' });
  world.accept = () => false;
  const at = clock.t;
  const result = await channel.send(SID, 'later', { clientId: 'q1' });
  assert.equal(result.status, 'queued');
  assert.equal(log.writes.length, 1);
  assert.ok(clock.t - at >= SETTLE_MS + CONFIRM_MS, 'waited for the CLI up to CONFIRM_MS');
  assert.equal(log.disposed, 1);
  channel.dispose();
});

test('attach lifetime: Stop and Shift+Tab attach for their own duration only; Shift+Tab gives the CLI FLUSH_MS before the dispose', async () => {
  const stopped = setup({ state: 'working' });
  stopped.world.onEsc = () => { stopped.world.row.state = 'done'; };
  assert.equal(await stopped.channel.stop(SID), 'stopped');
  assert.equal(stopped.log.disposed, 1);
  stopped.channel.dispose();
  const moded = setup();
  assert.equal(await moded.channel.pressMode(SID), 'sent');
  assert.ok(moded.clock.t - moded.log.at[0] >= FLUSH_MS);
  assert.equal(moded.log.disposed, 1);
  moded.channel.dispose();
});

test('attach lifetime: Open in terminal pins the terminal; a later send does not dispose it', async () => {
  const { channel, log } = setup();
  assert.equal(await channel.reveal(SID), 'shown');
  assert.equal(log.disposed, 0);
  await channel.send(SID, 'hi');
  assert.equal(log.opened.length, 1);
  assert.equal(log.disposed, 0);
  channel.dispose();
  assert.equal(log.disposed, 1);
});

test('attach lifetime: a terminal step that ends with the dialog still open leaves the terminal for the user', async () => {
  const { channel, log, world } = setup();
  world.dialogOnPaste = true;
  assert.equal((await channel.send(SID, '/status')).step, 'terminal');
  assert.equal(log.disposed, 0);
  channel.dispose();
});

// ---------- non-blocking: a hung CLI or a hung attach never freezes the send or Stop (owner rule 2026-12-22, audit B1 and B2) ----------

const NEVER = () => new Promise(() => {});
/** Waits until the channel has a timer of `ms` pending, fires every one of that length, and lets the consequences run. */
async function fire(timers, ms) {
  for (let i = 0; i < 200 && ![...timers.handles.values()].some((h) => h.ms === ms); i += 1) await tick();
  const found = [...timers.handles.values()].filter((h) => h.ms === ms);
  assert.ok(found.length, `a timer of ${ms} ms is pending`);
  found.forEach((h) => h.fn());
  await tick();
}

test('non-blocking: the bubble is tracked from the call: Sending shows at once and the poll timer has something to watch', async () => {
  const { channel, log, world } = setup();
  world.gate = NEVER();
  const sending = channel.send(SID, 'hello', { clientId: 'm1' });
  assert.deepEqual(log.deliveries, [['m1', 'sending']], 'synchronously, before any listing or attach');
  assert.equal(channel.tracking, true);
  channel.dispose();
  assert.equal((await sending).status, 'failed');
});

test('non-blocking: a terminal that never opens ends in Not sent after OPEN_MS, writes nothing, and the next send is not stuck behind it', async () => {
  const { channel, log, timers } = setup();
  const real = channel.deps.openTerminal;
  const late = [];
  channel.deps.openTerminal = (target) => (late.length ? real(target) : new Promise((resolve) => late.push(resolve)));
  const first = channel.send(SID, 'one', { clientId: 'm1' });
  const second = channel.send(SID, 'two', { clientId: 'm2' });
  await fire(timers, OPEN_MS);
  assert.equal((await first).status, 'failed');
  assert.deepEqual(log.deliveries.filter(([id]) => id === 'm1'), [['m1', 'sending'], ['m1', 'failed']], 'Not sent, with Retry');
  assert.equal((await second).status, 'sent', 'the chain moved on');
  assert.deepEqual(log.writes, [paste('two')]);
  late[0]({ write() { throw new Error('written'); }, show() {}, hide() {}, dispose() { log.lateDisposed = (log.lateDisposed || 0) + 1; }, isClosed: () => false });
  await tick();
  assert.equal(log.lateDisposed, 1, 'a terminal that arrives after the deadline is disposed at once');
  channel.dispose();
});

test('non-blocking: a listing that never answers ends in Not sent after ROW_MS; Retry then sends once', async () => {
  const { channel, log, world, timers } = setup();
  world.gate = NEVER();
  const first = channel.send(SID, 'one', { clientId: 'm1' });
  await fire(timers, ROW_MS);
  assert.equal((await first).status, 'failed');
  assert.deepEqual(log.deliveries, [['m1', 'sending'], ['m1', 'failed']]);
  assert.deepEqual(log.writes, []);
  world.gate = undefined;
  assert.equal((await channel.retry('m1')).status, 'sent');
  assert.deepEqual(log.writes, [paste('one')]);
  assert.deepEqual(log.deliveries.at(-1), ['m1', 'sent']);
  channel.dispose();
});

test('non-blocking: a send that outlives SEND_MAX_MS is Not sent and can no longer write', async () => {
  const { channel, log, timers } = setup();
  let release;
  const stuck = new Promise((resolve) => { release = resolve; });
  const original = channel.sleep;
  channel.sleep = async (ms) => { if (ms === SETTLE_MS) await stuck; else await original(ms); };
  const sending = channel.send(SID, 'slow', { clientId: 'm1' });
  await fire(timers, SEND_MAX_MS);
  assert.equal((await sending).status, 'failed');
  release();
  for (let i = 0; i < 20; i += 1) await tick();
  assert.deepEqual(log.writes, [], 'the late task wrote nothing');
  assert.equal(log.disposed, log.opened.length, 'and its terminal is gone');
  channel.dispose();
});

test('non-blocking: Stop writes Esc to an attached terminal at once, without a listing; a listing that hangs does not hold it back', async () => {
  const { channel, log, world, timers } = setup({ state: 'working' });
  assert.equal(await channel.reveal(SID), 'shown');
  world.gate = NEVER();
  const sent = channel.send(SID, 'queued behind a hung listing');
  const stopping = channel.stop(SID);
  for (let i = 0; i < 20 && !log.writes.includes(ESC); i += 1) await tick();
  assert.ok(log.writes.includes(ESC), 'Esc is written while the listing is still hung');
  await fire(timers, ROW_MS);
  assert.equal(await stopping, 'unconfirmed');
  channel.dispose();
  await sent;
});

test('non-blocking: Stop with no terminal and a hung listing opens one from the last known row', async () => {
  const { channel, log, world, timers } = setup({ state: 'working' });
  await channel.send(SID, 'first');
  assert.equal(log.disposed, 1);
  world.gate = NEVER();
  const stopping = channel.stop(SID);
  await fire(timers, ROW_MS);
  for (let i = 0; i < 40 && !log.writes.includes(ESC); i += 1) await tick();
  assert.deepEqual(log.opened.map((o) => o.jobId), ['aa000001', 'aa000001']);
  assert.ok(log.writes.includes(ESC));
  await fire(timers, ROW_MS);
  assert.equal(await stopping, 'unconfirmed');
  channel.dispose();
});

test('non-blocking: Stop is not behind a send that waits for its terminal to open, and a terminal that never opens does not block it for good', async () => {
  const { channel, log, timers } = setup({ state: 'working' });
  const real = channel.deps.openTerminal;
  const open = [];
  channel.deps.openTerminal = (target) => (open.length ? real(target) : new Promise((resolve) => open.push(resolve)));
  const sending = channel.send(SID, 'one', { clientId: 'm1' });
  for (let i = 0; i < 20 && !open.length; i += 1) await tick();
  const stopping = channel.stop(SID);
  await fire(timers, OPEN_MS);
  assert.equal((await sending).status, 'failed');
  await stopping;
  assert.ok(log.writes.includes(ESC), 'Esc went out through a terminal that did open');
  channel.dispose();
});

test('non-blocking: a typed message is accepted while an attach is in flight: it joins it, after the earlier one', async () => {
  const { channel, log, world } = setup();
  world.gate = undefined;
  const open = channel.deps.openTerminal;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  channel.deps.openTerminal = async (target) => { const terminal = await open(target); await held; return terminal; };
  const first = channel.send(SID, 'first', { clientId: 'm1' });
  while (log.opened.length === 0) await tick();
  const second = channel.send(SID, 'second', { clientId: 'm2' });
  assert.deepEqual(log.deliveries, [['m1', 'sending'], ['m2', 'sending']], 'both bubbles are tracked while nothing was written yet');
  release();
  assert.deepEqual((await Promise.all([first, second])).map((r) => r.status), ['sent', 'sent']);
  assert.deepEqual(log.writes, [paste('first'), paste('second')]);
  assert.equal(log.opened.length, 1);
  channel.dispose();
});

test('non-blocking: a refused or missing session takes its bubble back; a refused Retry goes back to Not sent', async () => {
  const waiting = setup({ state: 'waiting' });
  waiting.world.row.waitingFor = 'permission prompt';
  assert.equal((await waiting.channel.send(SID, 'x', { clientId: 'm1' })).status, 'refused');
  assert.equal(waiting.channel.tracking, false);
  waiting.channel.dispose();
  const gone = setup();
  gone.world.row = undefined;
  assert.equal((await gone.channel.send(SID, 'x', { clientId: 'm1' })).status, 'noLive');
  assert.equal(gone.channel.tracking, false);
  gone.channel.dispose();
  const retried = setup();
  retried.world.accept = () => false;
  assert.equal((await retried.channel.send(SID, 'x', { clientId: 'm1' })).status, 'failed');
  retried.world.row.waitingFor = 'permission prompt';
  assert.equal((await retried.channel.retry('m1')).status, 'refused');
  assert.equal(retried.log.deliveries.at(-1)[1], 'failed', 'the text stays for another Retry');
  retried.channel.dispose();
});

test('non-blocking: one send costs one listing spawn when the first read may be 2 s old (it was 2 before)', async () => {
  const { channel, world } = setup();
  const ages = [];
  const original = channel.deps.agentRow;
  channel.deps.agentRow = async (id, options) => { ages.push(options && options.maxAgeMs); return original(id, options); };
  await channel.send(SID, 'hi');
  assert.deepEqual(ages.filter((a) => a === 0 || a === undefined).length, 1, 'only the read right before the write is fresh');
  assert.ok(ages.includes(2000));
  assert.equal(world.polls, 0);
  channel.dispose();
});

// ---------- keepWhileWorking: the wide terminal stays while a turn runs, so Stop is immediate (audit R2) ----------

const WATCH = 3000;

test('keepWhileWorking: after a send the terminal stays while the turn runs; Stop writes Esc at once, with no listing and no new attach', async () => {
  const { channel, log, world, timers } = setup({ state: 'done', keep: true });
  world.onEsc = () => { world.row.state = 'done'; };
  assert.equal((await channel.send(SID, 'go')).status, 'sent');
  assert.equal(log.disposed, 0, 'a message that starts a turn keeps the terminal');
  assert.equal([...timers.handles.values()].filter((h) => h.ms === WATCH).length, 1);
  world.row.state = 'working';
  let listings = 0;
  const before = log.writes.length;
  const original = channel.deps.agentRow;
  channel.deps.agentRow = async (...args) => { if (!log.writes.slice(before).includes(ESC)) listings += 1; return original(...args); };
  const stopping = channel.stop(SID);
  for (let i = 0; i < 5 && log.writes.length === before; i += 1) await tick();
  assert.equal(log.writes[before], ESC, 'Esc is written before any listing is read');
  assert.equal(listings, 0, 'no listing was read before Esc');
  assert.equal(await stopping, 'stopped');
  assert.equal(log.opened.length, 1, 'no second attach');
  channel.dispose();
});

test('keepWhileWorking: the terminal goes when the turn has ended, stays while it works or waits, and a hung listing lets it go', async () => {
  const { channel, log, world, timers } = setup({ state: 'working', keep: true });
  await channel.send(SID, 'queued');
  assert.equal(log.disposed, 0);
  await fire(timers, WATCH);
  await tick();
  assert.equal(log.disposed, 0, 'still working: kept, and looked at again');
  assert.equal([...timers.handles.values()].filter((h) => h.ms === WATCH).length, 1);
  world.row.state = 'blocked';
  world.row.waitingFor = 'permission prompt';
  await fire(timers, WATCH);
  await tick();
  assert.equal(log.disposed, 0, 'waiting for an answer: kept, so Stop works');
  world.row.waitingFor = undefined;
  world.row.state = 'done';
  await fire(timers, WATCH);
  await tick();
  assert.equal(log.disposed, 1, 'the turn ended: the terminal goes');
  assert.equal([...timers.handles.values()].filter((h) => h.ms === WATCH).length, 0);
  const hung = setup({ state: 'working', keep: true });
  await hung.channel.send(SID, 'queued');
  hung.world.gate = NEVER();
  await fire(hung.timers, WATCH);
  await fire(hung.timers, ROW_MS);
  await tick();
  assert.equal(hung.log.disposed, 1, 'a listing that does not answer does not keep the terminal for good');
  channel.dispose();
  hung.channel.dispose();
});

test('keepWhileWorking: a send during the linger reuses the terminal and stops the watch; a closed terminal is replaced; dispose clears the watch', async () => {
  const { channel, log, timers, terminal } = setup({ state: 'working', keep: true });
  await channel.send(SID, 'one');
  await channel.send(SID, 'two');
  assert.equal(log.opened.length, 1, 'joined the terminal that stayed');
  assert.equal([...timers.handles.values()].filter((h) => h.ms === WATCH).length, 1, 'one watch, not two');
  terminal.dispose();
  await channel.send(SID, 'three');
  assert.equal(log.opened.length, 2, 'a closed terminal is replaced');
  channel.dispose();
  assert.equal(timers.handles.size, 0, 'dispose clears the watch');
});

test('keepWhileWorking is off by default: the terminal goes with the last operation even while the agent works', async () => {
  const { channel, log, timers } = setup({ state: 'working' });
  await channel.send(SID, 'queued');
  assert.equal(log.disposed, 1);
  assert.equal([...timers.handles.values()].filter((h) => h.ms === WATCH).length, 0);
  channel.dispose();
});

test('a terminal that was closed is replaced, not written to', async () => {
  const { channel, log, terminal } = setup();
  await channel.send(SID, 'one');
  terminal.dispose();
  await channel.send(SID, 'two');
  assert.equal(log.opened.length, 2);
  channel.dispose();
});

test('a new job id for the same session (a restart) gets a new terminal', async () => {
  const { channel, log, world } = setup();
  await channel.send(SID, 'one');
  world.row.jobId = 'bb000002';
  await channel.send(SID, 'two');
  assert.deepEqual(log.opened.map((o) => o.jobId), ['aa000001', 'bb000002']);
  channel.dispose();
});

test('dispose ends sleeps and disposes terminals; nothing is written afterwards', async () => {
  const real = new InputChannel({
    openTerminal: async () => ({ write() { throw new Error('written'); }, show() {}, hide() {}, dispose() { real.disposedTerminals = (real.disposedTerminals || 0) + 1; }, isClosed: () => false }),
    probe: async () => [],
    agentRow: async () => ({ jobId: 'aa000001', cwd: CWD, state: 'done' }),
  });
  const pending = real.send(SID, 'hi');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(real.sleeping.size, 1);
  real.dispose();
  assert.equal(real.sleeping.size, 0);
  assert.equal((await pending).status, 'failed');
  assert.equal(real.disposedTerminals, 1);
  assert.equal((await real.send(SID, 'more')).status, 'failed');
});

// ---------- a session that waits for the user ----------

const WAITING = [
  { name: 'permission prompt', state: 'waiting', waitingFor: 'permission prompt' },
  { name: 'input needed (question or plan)', state: 'waiting', waitingFor: 'input needed' },
  { name: 'sandbox request', state: 'waiting', waitingFor: 'sandbox request' },
  { name: 'worker request', state: 'waiting', waitingFor: 'worker request' },
  { name: 'dialog open', state: 'waiting', waitingFor: 'dialog open' },
  { name: 'raw status waiting', state: 'waiting', waitingFor: undefined, raw: { status: 'waiting' } },
  { name: 'waitingFor on a state that reads done', state: 'done', waitingFor: 'permission prompt' },
];

for (const kind of WAITING) {
  test(`waiting (${kind.name}): a send, a mode press, an add-dir and a retry write nothing; Stop is still allowed`, async () => {
    const { channel, log, world } = setup();
    Object.assign(world.row, { state: kind.state, waitingFor: kind.waitingFor, row: kind.raw });
    assert.deepEqual(await channel.send(SID, 'looks fine, continue', { clientId: 'w1' }), { status: 'refused', reason: 'waiting' });
    assert.equal(await channel.pressMode(SID), 'waiting');
    assert.deepEqual(await channel.addDir(SID, OUTSIDE), { status: 'refused', reason: 'waiting' });
    assert.deepEqual(await channel.send(SID, '/status'), { status: 'refused', reason: 'waiting' });
    assert.deepEqual(log.writes, [], 'not one byte: no paste, no CR, no Enter, no Ctrl+U, no Shift+Tab');
    assert.equal(await channel.stop(SID), 'stopped');
    assert.equal(log.writes.every((w) => w === ESC), true, 'only Esc was written');
    channel.dispose();
  });
}

test('an idle session (CLI: state blocked, status idle, no waitingFor) is NOT waiting: a send is typed', async () => {
  const { channel, log, world } = setup();
  Object.assign(world.row, { state: 'waiting', waitingFor: undefined, row: { state: 'blocked', status: 'idle', waitingFor: null } });
  const result = await channel.send(SID, 'sudah?', { clientId: 'i1' });
  assert.notEqual(result.status, 'refused', JSON.stringify(result));
  assert.equal(log.writes.length > 0, true, 'the paste frame was written');
  channel.dispose();
});

test('waiting: a prompt that appears after the settle is caught by the second read, before the paste', async () => {
  const { channel, log, world } = setup();
  const original = channel.deps.agentRow;
  let calls = 0;
  channel.deps.agentRow = async (...args) => {
    calls += 1;
    if (calls === 2) Object.assign(world.row, { state: 'waiting', waitingFor: 'permission prompt' });
    return original(...args);
  };
  assert.deepEqual(await channel.send(SID, 'hello'), { status: 'refused', reason: 'waiting' });
  assert.deepEqual(log.writes, []);
  channel.dispose();
});

test('waiting: a dialog that was already open is not answered by the add-dir Enter', async () => {
  const { channel, log, world } = setup();
  world.row.waitingFor = 'dialog open';
  world.row.state = 'waiting';
  assert.equal((await channel.addDir(SID, OUTSIDE)).status, 'refused');
  assert.ok(!log.writes.includes(CR));
  channel.dispose();
});

test('add-dir: Enter only for exactly "dialog open"; another kind of wait that appears after the paste is handed to the terminal', async () => {
  const { channel, log, world } = setup();
  const write = channel.write.bind(channel);
  channel.write = (entry, bytes) => {
    write(entry, bytes);
    if (bytes.includes('/add-dir')) Object.assign(world.row, { state: 'waiting', waitingFor: 'permission prompt' });
  };
  const result = await channel.addDir(SID, OUTSIDE);
  assert.ok(!log.writes.includes(CR), 'no Enter into a permission prompt');
  assert.equal(result.step, 'none');
  channel.dispose();
});

// ---------- Ctrl+U ----------

test('Ctrl+U only for an idle session and a prompt older than 2 s: never during a turn, never after a quick double send', async () => {
  const unanswered = (age) => [{ type: 'user', timestamp: iso(T0 - age), message: { content: 'earlier' } }];
  const working = setup({ state: 'working', records: unanswered(5000) });
  await working.channel.send(SID, 'queued one');
  assert.deepEqual(working.log.writes, [paste('queued one')]);
  working.channel.dispose();
  const quick = setup({ records: unanswered(500) });
  await quick.channel.send(SID, 'second');
  assert.deepEqual(quick.log.writes, [paste('second')], 'the previous prompt is half a second old: it is a turn, not a restored draft');
  quick.channel.dispose();
  const old = setup({ records: unanswered(5000) });
  old.world.box = 'earlier';
  await old.channel.send(SID, 'third');
  assert.deepEqual(old.log.writes, [frames.KEYS.clearLine, paste('third')]);
  old.channel.dispose();
});

// ---------- the gate looks at the string that is written ----------

test('nothing is written for empty text; there is no other refusal: a long message, any command name, a name that is not in any list are all sent as typed', async () => {
  const { channel, log } = setup();
  assert.deepEqual(await channel.send(SID, ' \n\u0001'), { status: 'refused', reason: 'empty' });
  assert.equal(log.writes.length, 0);
  assert.equal((await channel.send(SID, 'a'.repeat(300000))).status, 'sent');
  for (const text of ['/clear', '/stop', '/fork', '/access', '/no-such-command', '/Exit-plan']) assert.equal((await channel.send(SID, text)).status, 'sent', text);
  channel.dispose();
});

test('a message over the chunk size is written in pieces inside one bracketed paste and confirmed once', async () => {
  const { channel, log } = setup();
  const text = 'z'.repeat(frames.CHUNK_CHARS * 3);
  assert.equal((await channel.send(SID, text, { clientId: 'big' })).status, 'sent');
  assert.equal(log.writes.join(''), paste(text));
  assert.ok(log.writes.length >= 3);
  assert.equal(log.writes.filter((w) => w.startsWith(`${ESC}[200~`)).length, 1);
  channel.dispose();
});

test('/exit and /quit, with or without leading blanks or controls, write nothing and answer detach: the panel closes its tab and the session keeps running', async () => {
  const { channel, log } = setup();
  for (const text of ['/exit', ' /exit', '\t/quit', '\n\n/exit now', '\u0000/exit', '  /quit  ']) assert.deepEqual(await channel.send(SID, text), { status: 'detach' }, JSON.stringify(text));
  assert.deepEqual(log.writes, []);
  assert.equal(log.opened.length, 0, 'not even a terminal is opened');
  assert.equal((await channel.send(SID, '/exiting')).status, 'sent', 'only the exact names');
  channel.dispose();
});

test('a shell command with a leading ! is not a slash command: the never-send list does not apply, and it is written as one paste', async () => {
  const { channel, log } = setup();
  assert.equal((await channel.send(SID, '! echo famspike')).status, 'sent');
  assert.equal((await channel.send(SID, '!/exit')).status, 'sent', 'a shell command that names exit is a shell command');
  assert.deepEqual(log.writes, [paste('! echo famspike'), paste('!/exit')]);
  channel.dispose();
});

test('a shell command typed while the agent works is written once and stays Queued', async () => {
  const { channel, log } = setup({ state: 'working' });
  assert.equal((await channel.send(SID, '!ls', { clientId: 's1' })).status, 'queued');
  assert.deepEqual(log.writes, [paste('!ls')]);
  assert.deepEqual(log.deliveries, [['s1', 'sending'], ['s1', 'queued']]);
  channel.dispose();
});

test('Ctrl+U before a shell command only when the session is idle: a leftover draft would be glued to the "!"', async () => {
  const { channel, log, world } = setup({ records: [{ type: 'user', timestamp: iso(T0 - 5000), message: { content: 'old' } }] });
  world.box = 'old';
  await channel.send(SID, '!pwd');
  assert.deepEqual(log.writes, [frames.KEYS.clearLine, paste('!pwd')], 'Ctrl+U first, then the paste into an empty prompt switches to shell mode');
  channel.dispose();
});

test('a command with an argument (/model sonnet) is not waited on for a dialog; a bare dialog command is', async () => {
  const { channel, log, world } = setup();
  world.dialogOnPaste = false;
  const withArg = await channel.send(SID, '/model sonnet');
  assert.equal(withArg.step, undefined);
  const bare = await channel.send(SID, '/status');
  assert.equal(bare.step, 'none');
  assert.equal(log.shown, 0);
  channel.dispose();
});

// ---------- timing and lifetime ----------

test('dispose while the terminal is still opening disposes that terminal when it arrives and sends nothing', async () => {
  let resolveOpen;
  let disposed = 0;
  const terminal = { write() { throw new Error('written'); }, show() {}, hide() {}, dispose() { disposed += 1; }, isClosed: () => false };
  const channel = new InputChannel({
    openTerminal: () => new Promise((resolve) => { resolveOpen = resolve; }),
    probe: async () => [],
    agentRow: async () => ({ jobId: 'aa000001', cwd: CWD, state: 'done' }),
  });
  const pending = channel.send(SID, 'hi');
  await new Promise((r) => setTimeout(r, 20));
  channel.dispose();
  resolveOpen(terminal);
  assert.equal((await pending).status, 'failed');
  assert.equal(disposed, 1);
  assert.equal(channel.sessions.size, 0);
});

test('a terminal that cannot be opened is a failed message with Not sent, not an unhandled rejection', async () => {
  const channel = new InputChannel({
    openTerminal: async () => { throw new Error('refused'); },
    probe: async () => [],
    agentRow: async () => ({ jobId: 'aa000001', cwd: CWD, state: 'done' }),
    sleep: async () => {},
  });
  assert.deepEqual(await channel.send(SID, 'hi', { clientId: 'k' }), { status: 'failed', wrote: false });
  assert.equal(await channel.stop(SID), 'unconfirmed');
  assert.equal(await channel.pressMode(SID), 'failed');
  channel.dispose();
});

test('Stop sends the second Esc only while the turn still runs: a turn that ended after the first Esc gets no second one', async () => {
  const { channel, log, world } = setup({ state: 'working' });
  let reads = 0;
  const original = channel.deps.agentRow;
  channel.deps.agentRow = async (...args) => {
    reads += 1;
    const row = await original(...args);
    return reads >= 3 ? { ...row, state: 'done' } : row;
  };
  world.onEsc = undefined;
  const result = await channel.stop(SID);
  assert.equal(result, 'stopped');
  assert.equal(log.writes.filter((w) => w === ESC).length, 1);
  channel.dispose();
});

test('a late first write: the check before the second write sees the message and does not write it again; a turn that started without the message is Queued', async () => {
  const late = setup();
  late.world.accept = () => false;
  const write = late.terminal.write;
  late.terminal.write = (bytes) => {
    write(bytes);
    if (bytes === paste('slow')) late.clock.t += 0;
  };
  // The record shows up just after the confirm window, before the second write is decided.
  const original = late.channel.deps.agentRow;
  let reads = 0;
  late.channel.deps.agentRow = async (...args) => {
    reads += 1;
    const row = await original(...args);
    if (reads === 3) late.world.records.push({ type: 'user', timestamp: iso(late.clock.t), message: { content: 'slow' } });
    return row;
  };
  const result = await late.channel.send(SID, 'slow', { clientId: 'k1' });
  assert.equal(result.status, 'sent');
  assert.equal(late.log.writes.filter((w) => w === paste('slow')).length, 1, 'not written twice');
  late.channel.dispose();
  const started = setup();
  started.world.accept = () => false;
  const o2 = started.channel.deps.agentRow;
  let n = 0;
  started.channel.deps.agentRow = async (...args) => {
    n += 1;
    const row = await o2(...args);
    return n >= 3 ? { ...row, state: 'working' } : row;
  };
  assert.equal((await started.channel.send(SID, 'x')).status, 'queued');
  assert.equal(started.log.writes.filter((w) => w === paste('x')).length, 1);
  started.channel.dispose();
});

/** The screen a key acts on is there. */
const onScreen = async () => true;

/** A drive that presses the keys it is given, as rewind-screen.js does, and ends `done`. */
const drive = (...keys) => async (press) => {
  for (const key of keys) await press(key, onScreen);
  return 'done';
};

test('rewind: an idle session is driven, its own open dialog (waiting) does not stop the later keys, and nothing is shown', async () => {
  const { channel, log, world } = setup();
  const result = await channel.rewind(SID, async (press) => {
    await press(ESC);
    world.row.waitingFor = 'dialog open';
    await press(frames.KEYS.up, onScreen);
    return 'done';
  });
  assert.equal(result, 'done');
  assert.deepEqual(log.writes, [ESC, frames.KEYS.up]);
  assert.equal(log.shown, 0);
  channel.dispose();
});

test('rewind: nothing is written while the agent works or waits, and a missing job is noLive', async () => {
  for (const [state, waitingFor, want] of [['working', undefined, 'busy'], ['blocked', 'permission prompt', 'waiting'], ['blocked', 'dialog open', 'waiting']]) {
    const { channel, log, world } = setup({ state });
    world.row.waitingFor = waitingFor;
    assert.equal(await channel.rewind(SID, drive(ESC)), want, `${state} ${waitingFor}`);
    assert.deepEqual(log.writes, []);
    channel.dispose();
  }
  const gone = setup();
  gone.world.row = undefined;
  assert.equal(await gone.channel.rewind(SID, drive(ESC)), 'noLive');
  assert.deepEqual(gone.log.writes, []);
  gone.channel.dispose();
});

test('rewind: a prompt that opens after the list is read gets no Enter and no digit', async () => {
  for (const waitingFor of ['permission prompt', 'input needed', 'sandbox request', 'worker request', undefined]) {
    for (const key of [frames.KEYS.enter, '1']) {
      const { channel, log, world } = setup();
      const result = await channel.rewind(SID, async (press) => {
        await press(ESC);
        world.row.waitingFor = 'dialog open';
        await press(frames.KEYS.up, onScreen);
        // The list is read; a prompt opens before the next key. Without a name for it, the raw row still says it waits.
        world.row.waitingFor = waitingFor;
        if (!waitingFor) world.row.row = { status: 'waiting' };
        await press(key, onScreen);
        return 'done';
      });
      assert.equal(result, 'waiting', `${waitingFor}`);
      assert.deepEqual(log.writes, [ESC, frames.KEYS.up], `${waitingFor} ${JSON.stringify(key)}`);
      channel.dispose();
    }
  }
});

test('a prompt that opens while the input box is being cleared gets no paste, on the first write and on the second', async () => {
  for (const clears of ['first', 'second']) {
    const { channel, log, world, terminal } = setup({ records: clears === 'first' ? [{ type: 'user', timestamp: iso(T0 - 60000), message: { content: 'no reply yet' } }] : [] });
    world.accept = () => false;
    world.box = clears === 'first' ? 'no reply yet' : 'hello';
    const write = terminal.write.bind(terminal);
    terminal.write = (bytes) => {
      write(bytes);
      if (bytes === frames.KEYS.clearLine) world.row.waitingFor = 'permission prompt';
    };
    const result = await channel.send(SID, 'hello', { clientId: 'm1' });
    assert.equal(result.status, clears === 'first' ? 'refused' : 'failed', clears);
    assert.deepEqual(log.writes, clears === 'first' ? [frames.KEYS.clearLine] : [paste('hello'), frames.KEYS.clearLine]);
    channel.dispose();
  }
});

test('security: a prompt the CLI lists as the rewind dialog gets no Enter and no digit: the job line, or the screen, refuses it', async () => {
  const cases = [['approve Bash: rm x', true], ['approve plan', true], [new Error('unreadable'), true], [undefined, false], [undefined, undefined]];
  for (const [needs, screen] of cases) {
    for (const key of [frames.KEYS.enter, '1']) {
      const { channel, log, world } = setup();
      const result = await channel.rewind(SID, async (press) => {
        await press(ESC);
        world.row.waitingFor = 'dialog open';
        await press(frames.KEYS.up, onScreen);
        world.needs = needs;
        await press(key, screen === undefined ? undefined : async () => screen);
        return 'done';
      });
      assert.equal(result, 'waiting', `${needs} ${screen}`);
      assert.deepEqual(log.writes, [ESC, frames.KEYS.up], `${needs} ${screen} ${JSON.stringify(key)}`);
      channel.dispose();
    }
  }
});

test('rewind: a turn that starts in the middle gets no further key; a drive that throws is failed', async () => {
  const { channel, log, world } = setup();
  const result = await channel.rewind(SID, async (press) => {
    await press(ESC);
    world.row.state = 'working';
    await press(ESC);
    return 'done';
  });
  assert.equal(result, 'busy');
  assert.deepEqual(log.writes, [ESC]);
  assert.equal(await channel.rewind(SID, async () => { throw new Error('screen'); }), 'failed');
  channel.dispose();
});

test('rewind: one per session at a time, and only known frames are written', async () => {
  const { channel, log } = setup();
  const [a, b] = await Promise.all([channel.rewind(SID, drive(ESC)), channel.rewind(SID, drive(ESC))]);
  assert.deepEqual([a, b].sort(), ['busy', 'done']);
  assert.equal(await channel.rewind(SID, drive('1')), 'done', 'the guard is released, a choice digit is a frame');
  assert.equal(await channel.rewind(SID, drive('\u0003')), 'failed');
  assert.deepEqual(log.writes, [ESC, '1']);
  channel.dispose();
});

// ---------- the queue: send now and take back (documented keys: Ctrl+X Ctrl+S, Up from the first line) ----------

const queueTwo = async (channel, world) => {
  world.accept = () => false;
  await channel.send(SID, 'first', { clientId: 'q1' });
  await channel.send(SID, 'second', { clientId: 'q2' });
};

test('a queued entry stays Queued until its own prompt shows: the prompt of the older entry does not make the younger one Sent', async () => {
  const { channel, log, world, clock } = setup({ state: 'working' });
  await queueTwo(channel, world);
  world.records.push({ type: 'user', timestamp: iso(clock.t), message: { content: 'first' } });
  await channel.poll();
  await channel.poll();
  await channel.poll();
  assert.deepEqual(log.deliveries.filter(([, s]) => s === 'sent'), [['q1', 'sent']]);
  clock.t += 1000;
  world.records.push({ type: 'user', timestamp: iso(clock.t), message: { content: 'second' } });
  await channel.poll();
  assert.deepEqual(log.deliveries.filter(([, s]) => s === 'sent'), [['q1', 'sent'], ['q2', 'sent']]);
  channel.dispose();
});

test('wake: a send that waits to see its message reads the transcript the moment it grows, not at the next poll', async () => {
  const { channel, world, clock } = setup();
  const naps = [];
  channel.sleep = (ms) => {
    // The confirmation poll (100 ms) blocks until woken; the settle and the other short waits pass at once.
    if (ms !== 100) {
      clock.t += ms;
      return Promise.resolve();
    }
    return new Promise((resolve) => naps.push(resolve));
  };
  world.accept = () => false;
  const sending = channel.send(SID, 'hello', { clientId: 'm1' });
  for (let i = 0; i < 100 && !naps.length; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(naps.length, 1, 'the send is waiting in its poll');
  world.records.push({ type: 'user', timestamp: iso(clock.t), message: { content: 'hello' } });
  channel.wake(SID);
  assert.equal((await sending).status, 'sent');
  assert.equal(naps.length, 1, 'no second wait was needed');
  channel.dispose();
});

test('wake: another session, or nobody waiting, does nothing and leaves no waiter behind', async () => {
  const { channel } = setup();
  channel.wake(SID);
  channel.wake('00000000-0000-4000-8000-000000000002');
  assert.equal(channel.wakers.size, 0);
  assert.equal((await channel.send(SID, 'hello', { clientId: 'm1' })).status, 'sent');
  assert.equal(channel.wakers.size, 0, 'every nap removed itself');
  channel.dispose();
});

/** A virtual clock whose sleeps end only when the test moves time forward, so a race between a sleep and a signal can be seen. */
function virtualTime(clock) {
  const pending = [];
  return {
    sleep: (ms) => new Promise((resolve) => pending.push({ at: clock.t + ms, resolve })),
    async run(to) {
      for (let guard = 0; guard < 1000; guard += 1) {
        await new Promise((resolve) => setImmediate(resolve));
        pending.sort((a, b) => a.at - b.at);
        if (!pending.length || pending[0].at > to) break;
        const next = pending.shift();
        clock.t = Math.max(clock.t, next.at);
        next.resolve();
      }
      clock.t = Math.max(clock.t, to);
    },
  };
}

async function firstWrite({ ready }) {
  const { channel, clock, log } = setup({ ready });
  const time = virtualTime(clock);
  channel.sleep = time.sleep;
  const opened = clock.t;
  const sending = channel.send(SID, 'hello', { clientId: 'm1' });
  await time.run(opened + 5000);
  channel.dispose();
  await sending.catch(() => undefined);
  return log.at[0] - opened;
}

test('a readiness signal from the terminal lets the first byte go out after READY_FLOOR_MS instead of SETTLE_MS', async () => {
  const elapsed = await firstWrite({ ready: Promise.resolve() });
  assert.ok(elapsed >= READY_FLOOR_MS, `waited the floor (${elapsed} ms)`);
  assert.ok(elapsed < SETTLE_MS, `did not wait the full settle (${elapsed} ms)`);
});

test('a signal that never comes, or fails, leaves the full SETTLE_MS in force', async () => {
  for (const make of [() => new Promise(() => undefined), () => Promise.reject(new Error('watch failed')), () => undefined]) {
    const elapsed = await firstWrite({ ready: make() });
    assert.ok(elapsed >= SETTLE_MS, `settled for ${elapsed} ms`);
  }
});

test('a signal that comes after the floor is waited for, never past SETTLE_MS', async () => {
  let release;
  const ready = new Promise((resolve) => { release = resolve; });
  const { channel, clock, log } = setup({ ready });
  const time = virtualTime(clock);
  channel.sleep = time.sleep;
  const opened = clock.t;
  const sending = channel.send(SID, 'hello', { clientId: 'm1' });
  await time.run(opened + READY_FLOOR_MS + 100);
  assert.equal(log.writes.length, 0, 'nothing written before the signal');
  release();
  await time.run(opened + 5000);
  assert.ok(log.at[0] - opened >= READY_FLOOR_MS + 100 && log.at[0] - opened < SETTLE_MS, `written at ${log.at[0] - opened} ms`);
  channel.dispose();
  await sending.catch(() => undefined);
});

// ---------- bug "sent twice": a delivered message replaces its bubble exactly once ----------

const imageRecord = (t, text) => ({ type: 'user', timestamp: iso(t), message: { role: 'user', content: [{ type: 'text', text }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] } });
const pictureOnly = (t) => ({ type: 'user', timestamp: iso(t), message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] } });
const sentIds = (log) => log.deliveries.filter(([, s]) => s === 'sent').map(([id]) => id);

test('a queued message with a picture becomes Sent once, when its record shows (a text plus picture record, a picture-only record)', async () => {
  for (const make of [(t) => imageRecord(t, 'look [Image #1]\n@/x/attachments/paste-0123456789abcdef.png'), pictureOnly]) {
    const { channel, log, world, clock } = setup({ state: 'working' });
    world.accept = () => false;
    await channel.send(SID, 'look [Image #1]\n@/x/attachments/paste-0123456789abcdef.png', { clientId: 'p1' });
    await channel.poll();
    assert.deepEqual(sentIds(log), [], 'still Queued while the CLI has not started on it');
    clock.t += 1000;
    world.records.push(make(clock.t));
    await channel.poll();
    await channel.poll();
    assert.deepEqual(sentIds(log), ['p1']);
    assert.equal(channel.tracking, false, 'nothing is left to show');
    channel.dispose();
  }
});

test('an idle message with a picture is confirmed by its record and written once, whatever the record holds', async () => {
  for (const make of [(t) => imageRecord(t, 'x [Image #1]'), pictureOnly]) {
    const { channel, log, world, clock } = setup();
    world.accept = () => {
      world.records.push(make(clock.t));
      return false;
    };
    const result = await channel.send(SID, 'x [Image #1]\n@/x/paste.png', { clientId: 'i1' });
    assert.equal(result.status, 'sent');
    assert.equal(log.writes.filter((w) => w.startsWith(`${ESC}[200~`)).length, 1, 'one paste');
    assert.deepEqual(sentIds(log), ['i1']);
    channel.dispose();
  }
});

test('two identical messages sent on purpose both stay until each has its own record', async () => {
  const { channel, log, world, clock } = setup({ state: 'working' });
  world.accept = () => false;
  await channel.send(SID, 'same', { clientId: 'a' });
  await channel.send(SID, 'same', { clientId: 'b' });
  clock.t += 1000;
  world.records.push({ type: 'user', timestamp: iso(clock.t), message: { content: 'same' } });
  await channel.poll();
  await channel.poll();
  assert.deepEqual(sentIds(log), ['a']);
  clock.t += 1000;
  world.records.push({ type: 'user', timestamp: iso(clock.t), message: { content: 'same' } });
  await channel.poll();
  assert.deepEqual(sentIds(log), ['a', 'b']);
  channel.dispose();
});

test('a message the CLI edited (trailing whitespace trimmed, picture token added) still matches its bubble', async () => {
  const { channel, log, world, clock } = setup({ state: 'working' });
  world.accept = () => false;
  await channel.send(SID, 'edited   \n\n', { clientId: 'e1' });
  clock.t += 1000;
  world.records.push({ type: 'user', timestamp: iso(clock.t), message: { content: 'edited' } });
  await channel.poll();
  assert.deepEqual(sentIds(log), ['e1']);
  channel.dispose();
});

test('a message stuck in front does not take the record of a newer one: the newest text-only message is Sent by its own text', async () => {
  const { channel, log, world, clock } = setup({ state: 'working' });
  world.accept = () => false;
  await channel.send(SID, 'old [Image #1]\n@/x/attachments/paste-0123456789abcdef.png', { clientId: 'old' });
  clock.t += 1000;
  await channel.send(SID, '> butir 2 sampai 4. apa aja?', { clientId: 'newest' });
  clock.t += 1000;
  world.records.push({ type: 'user', timestamp: iso(clock.t), message: { content: '> butir 2 sampai 4. apa aja?' } });
  await channel.poll();
  assert.deepEqual(sentIds(log), ['newest']);
  assert.deepEqual(channel.delivery.queuedOf(SID).map((q) => q.clientId), ['old']);
  channel.dispose();
});

test('a record is matched once; the picture token and the image line do not stop a record with the same words from matching', async () => {
  const { channel, log, world, clock } = setup({ state: 'working' });
  world.accept = () => false;
  await channel.send(SID, '[Image #1] berkali2\n@/x/attachments/paste-0123456789abcdef.png', { clientId: 'a' });
  clock.t += 1000;
  world.records.push({ type: 'user', timestamp: iso(clock.t), message: { content: [{ type: 'image', source: { data: 'AA' } }, { type: 'text', text: ' berkali2 ' }] } });
  await channel.poll();
  await channel.poll();
  assert.deepEqual(sentIds(log), ['a']);
  channel.dispose();
});

test('a Queued message of a session that no longer works is Not sent after 15 s, never dropped silently; a record that shows later still makes it Sent', async () => {
  const { channel, log, world, clock } = setup({ state: 'working' });
  world.accept = () => false;
  await channel.send(SID, 'gone', { clientId: 'g1' });
  clock.t += 20000;
  await channel.poll();
  assert.deepEqual(sentIds(log), [], 'the agent still works: the queue may hold it');
  world.row.state = 'done';
  clock.t -= 19000;
  await channel.poll();
  assert.deepEqual(sentIds(log), [], 'younger than 15 s');
  clock.t += 19000;
  await channel.poll();
  assert.deepEqual(sentIds(log), []);
  assert.deepEqual(log.deliveries.at(-1), ['g1', 'failed']);
  world.records.push({ type: 'user', timestamp: iso(clock.t), message: { content: 'gone' } });
  await channel.poll();
  assert.deepEqual(sentIds(log), ['g1']);
  assert.equal(channel.tracking, false);
  channel.dispose();
});

// N-1: `send` removes invisible characters, so the folder checked would not be the folder added.
test('security: addDir refuses a folder that sanitize would turn into another one, and writes nothing', async () => {
  const { channel, log } = setup();
  for (const hidden of ['\u{E0001}', '\u{E007F}']) assert.deepEqual(await channel.addDir(SID, `${OUTSIDE}${hidden}`), { status: 'refused', reason: 'path' });
  assert.equal(log.writes.length, 0);
  channel.dispose();
});

test('a command whose screen writes no record (the real CLI) is typed once and the terminal is shown for it, not reported as failed', async () => {
  const { channel, log, world } = setup({ registry: new Set(['mcp']) });
  world.dialogNoRecord = true;
  world.closeDialogAfterPolls = 30;
  const result = await channel.send(SID, '/mcp', { clientId: 'm1' });
  assert.deepEqual([result.status, result.step], ['sent', 'terminal']);
  assert.deepEqual(log.writes, [paste('/mcp')]);
  assert.deepEqual([log.shown, log.screens], [1, ['/mcp']]);
  assert.equal(log.deliveries.at(-1)[1], 'sent');
  channel.dispose();
});

test('a dialog command that shows nothing is never typed a second time: a second paste would type into the screen as it opens', async () => {
  const { channel, log, world } = setup({ registry: new Set(['config']) });
  world.accept = () => false;
  assert.equal((await channel.send(SID, '/config')).status, 'failed');
  assert.deepEqual(log.writes, [paste('/config')]);
  assert.equal(log.shown, 0);
  channel.dispose();
});

test('a command the terminal takes only after its window is never typed a second time: /compact must not run twice', async () => {
  const { channel, log, world } = setup({ registry: new Set(['compact']) });
  world.accept = () => false;
  assert.equal((await channel.send(SID, '/compact')).status, 'failed');
  assert.deepEqual(log.writes, [paste('/compact')]);
  channel.dispose();
});

test('a message that shows while the box is cleared is not written again', async () => {
  const { channel, log, world, clock } = setup();
  world.accept = () => false;
  world.box = 'hello';
  const original = channel.deps.agentRow;
  channel.deps.agentRow = async (...args) => {
    if (log.writes.at(-1) === frames.KEYS.clearLine && !world.records.length) world.records.push({ type: 'user', timestamp: iso(clock.t), message: { role: 'user', content: 'hello' } });
    return original(...args);
  };
  assert.equal((await channel.send(SID, 'hello', { clientId: 'm1' })).status, 'sent');
  assert.deepEqual(log.writes, [paste('hello'), frames.KEYS.clearLine]);
  channel.dispose();
});

test('/clear moves the job to a new session id: it is accepted and not typed again', async () => {
  const { channel, log, world } = setup({ registry: new Set(['clear']) });
  world.accept = () => false;
  const original = channel.deps.agentRow;
  channel.deps.agentRow = async (...args) => (log.writes.length ? undefined : original(...args));
  assert.equal((await channel.send(SID, '/clear')).status, 'sent');
  assert.deepEqual(log.writes, [paste('/clear')]);
  channel.dispose();
});

test('a command queued behind a turn opens its screen when the turn ends, and the terminal is shown then', async () => {
  const { channel, log, world, timers } = setup({ state: 'working', registry: new Set(['usage']) });
  world.dialogNoRecord = true;
  const result = await channel.send(SID, '/usage', { clientId: 'm1' });
  assert.equal(result.status, 'queued');
  assert.equal(log.shown, 0);
  world.row.state = 'done';
  world.row.waitingFor = 'dialog open';
  world.closeDialogAfterPolls = 5;
  await fire(timers, WATCH);
  for (let i = 0; i < 50 && log.steps.length < 2; i += 1) await tick();
  assert.deepEqual(log.steps, ['shown', 'returned']);
  assert.equal(log.deliveries.at(-1)[1], 'sent');
  assert.deepEqual(log.writes, [paste('/usage')]);
  channel.dispose();
});

test('a queued command whose attach was ended with the reader at the turn end still shows its screen, through a new attach', async () => {
  const { channel, log, world, timers, terminal } = setup({ state: 'working', registry: new Set(['usage']) });
  world.dialogNoRecord = true;
  await channel.send(SID, '/usage');
  terminal.dispose();
  world.row.state = 'done';
  await fire(timers, WATCH);
  world.row.waitingFor = 'dialog open';
  world.closeDialogAfterPolls = 5;
  await fire(timers, WATCH);
  for (let i = 0; i < 50 && log.steps.length < 2; i += 1) await tick();
  assert.deepEqual(log.steps, ['shown', 'returned']);
  assert.equal(log.shown, 1);
  assert.deepEqual(log.screens, ['/usage'], 'the panel is told which command the screen belongs to');
  assert.equal(log.opened.length, 2, 'the ended attach is replaced, not written to again');
  assert.deepEqual(log.writes, [paste('/usage')]);
  channel.dispose();
});

test('the attach is marked in use while a message is written, so the reader\'s end cannot take it away mid-send', async () => {
  const { channel, log, terminal } = setup();
  const marks = [];
  terminal.inUse = (on) => marks.push([on, log.writes.length]);
  await channel.send(SID, 'held until the turn ended');
  assert.deepEqual(marks[0], [true, 0], 'marked before the first byte');
  assert.equal(marks.at(-1)[0], false, 'released when the send ends');
  assert.ok(marks.slice(0, -1).every(([on]) => on), 'never released in between');
  channel.dispose();
});

test('a queued command that opens no screen lets its terminal go after the turn', async () => {
  const { channel, log, world, timers } = setup({ state: 'working', registry: new Set(['usage']) });
  await channel.send(SID, '/usage');
  world.row.state = 'done';
  await fire(timers, WATCH);
  await fire(timers, WATCH);
  assert.equal(log.disposed, 1);
  assert.equal(log.shown, 0);
  channel.dispose();
});

test('a screen left open longer than the send limit keeps its terminal: the step is not cut off', async () => {
  const { channel, log, world, timers } = setup({ registry: new Set(['status']) });
  world.dialogNoRecord = true;
  world.closeDialogAfterPolls = 200;
  const onStep = channel.deps.onStep;
  // The send limit passes while the screen is open: every timer of that length fires.
  channel.deps.onStep = (...args) => {
    onStep(...args);
    for (const handle of [...timers.handles.values()]) if (handle.ms === SEND_MAX_MS) handle.fn();
  };
  const result = await channel.send(SID, '/status');
  assert.deepEqual([result.status, result.step], ['sent', 'terminal']);
  assert.equal(log.disposed, 1, 'disposed only after the screen closed');
  channel.dispose();
});

test('the first send after stopping a command clears the input line: the CLI puts it back there, and it would swallow the message', async () => {
  const { channel, log, world } = setup({ registry: new Set(['compact']) });
  world.onEsc = () => {
    world.row.state = 'done';
    world.box = '/compact  <optional custom summarization instructions>';
  };
  await channel.send(SID, '/compact');
  world.row.state = 'working';
  await channel.stop(SID);
  log.writes.length = 0;
  assert.equal((await channel.send(SID, 'hello')).status, 'sent');
  assert.deepEqual(log.writes, [frames.KEYS.clearLine, paste('hello')]);
  log.writes.length = 0;
  await channel.send(SID, 'again');
  assert.deepEqual(log.writes, [paste('again')], 'only the first one');
  channel.dispose();
});

test('a Stop after the reply began adds no key to the next send', async () => {
  const { channel, log, world, clock } = setup();
  world.onEsc = () => {
    world.row.state = 'done';
    world.records.push({ type: 'assistant', timestamp: iso(clock.t), message: { model: 'm' } }, { type: 'user', timestamp: iso(clock.t), message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } });
  };
  await channel.send(SID, 'hello');
  world.row.state = 'working';
  await channel.stop(SID);
  log.writes.length = 0;
  await channel.send(SID, 'again');
  assert.deepEqual(log.writes, [paste('again')]);
  channel.dispose();
});

test('a Stop before the first token puts the whole message back in the box (CLI 2.1.357): the next send clears all its lines, however soon it comes', async () => {
  const { channel, log, world } = setup();
  world.onEsc = () => {
    world.row.state = 'done';
    world.box = 'one\n  two\n  three';
  };
  await channel.send(SID, 'one\ntwo\nthree');
  world.row.state = 'working';
  await channel.stop(SID);
  log.writes.length = 0;
  assert.equal((await channel.send(SID, 'again')).status, 'sent');
  assert.deepEqual(log.writes, [frames.clearFrame('one\ntwo\nthree'), paste('again')]);
  log.writes.length = 0;
  world.records.push({ type: 'assistant', timestamp: iso(T0 + 60000), message: { model: 'm' } });
  await channel.send(SID, 'third');
  assert.deepEqual(log.writes, [paste('third')], 'only the first one');
  channel.dispose();
});

test('the restored message is cleared also when the listing still says working at the first look, and a stopped command after a message is remembered', async () => {
  const { channel, log, world } = setup({ registry: new Set(['compact']) });
  let restored = 'one\n  two';
  world.onEsc = () => {
    world.row.state = 'done';
    world.box = restored;
  };
  await channel.send(SID, 'one\ntwo');
  world.row.state = 'working';
  await channel.stop(SID);
  const real = channel.deps.agentRow;
  let looks = 0;
  channel.deps.agentRow = async (...args) => { looks += 1; return looks === 1 ? { ...(await real(...args)), state: 'working' } : real(...args); };
  log.writes.length = 0;
  await channel.send(SID, '/compact');
  assert.deepEqual(log.writes, [frames.clearFrame('one\ntwo'), paste('/compact')]);
  world.row.state = 'working';
  restored = '/compact';
  await channel.stop(SID);
  log.writes.length = 0;
  await channel.send(SID, 'again');
  assert.deepEqual(log.writes, [frames.KEYS.clearLine, paste('again')]);
  channel.dispose();
});

/** A channel whose message 'one\ntwo' was stopped before the first token, and which then holds `box`. */
async function stoppedWith(box) {
  const t = setup();
  t.world.onEsc = () => {
    t.world.row.state = 'done';
    t.world.box = box;
  };
  await t.channel.send(SID, 'one\ntwo');
  t.world.row.state = 'working';
  await t.channel.stop(SID);
  t.log.writes.length = 0;
  return t;
}

test('security: after a Stop a draft typed in a terminal is never cleared, alone or behind the restored message: nothing is typed and the send is refused', async () => {
  for (const draft of ['my own draft\n  of two lines', 'one\n  two and my draft']) {
    const { channel, log, world } = await stoppedWith(draft);
    assert.deepEqual(await channel.send(SID, 'again', { clientId: 'm2' }), { status: 'refused', reason: 'draft' });
    assert.deepEqual(log.writes, [], draft);
    assert.equal(world.box, draft);
    // Sent or cleared by the user: the same message goes out.
    world.box = '';
    assert.equal((await channel.send(SID, 'again', { clientId: 'm2' })).status, 'sent');
    assert.deepEqual(log.writes, [paste('again')]);
    channel.dispose();
  }
});

test('security: a draft over an unanswered prompt, without a Stop from here, is not cleared either', async () => {
  const { channel, log, world } = setup({ records: [{ type: 'user', timestamp: iso(T0 - 60000), message: { content: 'no reply yet' } }] });
  world.box = 'my draft';
  assert.equal((await channel.send(SID, 'again')).reason, 'draft');
  assert.deepEqual(log.writes, []);
  channel.dispose();
});

test('a box that cannot be read is not cleared: the message goes out and the result says so; an empty box gets no key', async () => {
  const blind = await stoppedWith(undefined);
  assert.deepEqual(await blind.channel.send(SID, 'again', { clientId: 'm2' }), { status: 'sent', boxUnread: true });
  assert.deepEqual(blind.log.writes, [paste('again')]);
  blind.channel.dispose();
  const failing = await stoppedWith('one\n  two');
  failing.channel.deps.readBox = async () => { throw new Error('no screen'); };
  assert.equal((await failing.channel.send(SID, 'again')).boxUnread, true);
  assert.deepEqual(failing.log.writes, [paste('again')]);
  failing.channel.dispose();
  const empty = await stoppedWith('');
  assert.deepEqual(await empty.channel.send(SID, 'again', { clientId: 'm2' }), { status: 'sent' });
  assert.deepEqual(empty.log.writes, [paste('again')]);
  empty.channel.dispose();
});

test('an unconfirmed message is written again only over its own text or an empty box, never over a draft or a box that cannot be read', async () => {
  for (const [box, again] of [['hello', [frames.KEYS.clearLine, paste('hello')]], ['', [paste('hello')]], ['my draft', []], [undefined, []]]) {
    const { channel, log, world } = setup();
    world.accept = () => false;
    world.box = box;
    assert.equal((await channel.send(SID, 'hello', { clientId: 'm1' })).status, 'failed');
    assert.deepEqual(log.writes, [paste('hello'), ...again], String(box));
    channel.dispose();
  }
});

test('Retry of a message whose Enter was lost looks at the box first: its own text or a restored one is cleared, a draft is not', async () => {
  const answered = [{ type: 'user', timestamp: iso(T0 - 60000), message: { content: 'old' } }, { type: 'assistant', timestamp: iso(T0 - 50000), message: { model: 'm' } }];
  for (const [box, status, writes] of [['hello', 'sent', [frames.KEYS.clearLine, paste('hello')]], ['hello and my draft', 'refused', []], ['', 'sent', [paste('hello')]]]) {
    const { channel, log, world } = setup({ records: answered });
    world.accept = () => false;
    world.box = undefined;
    assert.equal((await channel.send(SID, 'hello', { clientId: 'm1' })).status, 'failed');
    world.accept = () => true;
    world.box = box;
    log.writes.length = 0;
    assert.equal((await channel.retry('m1')).status, status, box);
    assert.deepEqual(log.writes, writes, box);
    channel.dispose();
  }
  const other = setup();
  other.world.accept = () => false;
  other.world.box = undefined;
  await other.channel.send(SID, 'hello', { clientId: 'm1' });
  other.world.accept = () => true;
  other.world.records.push({ type: 'user', timestamp: iso(other.clock.t - 5000), message: { content: 'a later message, stopped' } });
  other.world.box = 'a later message, stopped';
  other.log.writes.length = 0;
  assert.equal((await other.channel.retry('m1')).status, 'sent');
  assert.deepEqual(other.log.writes, [frames.clearFrame('a later message, stopped'), paste('hello')]);
  other.channel.dispose();
});

test('Send now of a message typed before, refused in between, still looks for the first copy: in the box and in the transcript', async () => {
  for (const reason of ['draft', 'waiting']) {
    for (const copy of ['box', 'transcript']) {
      const { channel, log, world, clock } = setup();
      world.accept = () => false;
      world.box = undefined;
      assert.equal((await channel.send(SID, 'hello', { clientId: 'm1' })).status, 'failed');
      const typedAt = clock.t;
      log.writes.length = 0;
      world.box = 'hello and my draft';
      if (reason === 'waiting') world.row.waitingFor = 'permission prompt';
      assert.deepEqual(await channel.send(SID, 'hello', { clientId: 'm1' }), { status: 'refused', reason });
      assert.deepEqual(log.deliveries.at(-1), ['m1', 'failed']);
      assert.equal(channel.tracking, false);
      world.row.waitingFor = undefined;
      world.accept = () => true;
      world.box = copy === 'box' ? 'hello' : '';
      if (copy === 'transcript') world.records.push({ type: 'user', timestamp: iso(typedAt), message: { role: 'user', content: 'hello' } }, { type: 'assistant', timestamp: iso(typedAt), message: { model: 'm' } });
      assert.equal((await channel.send(SID, 'hello', { clientId: 'm1' })).status, 'sent');
      assert.deepEqual(log.writes, copy === 'box' ? [frames.KEYS.clearLine, paste('hello')] : [], `${reason}, ${copy}`);
      channel.dispose();
    }
  }
});

test('a message of several lines that is not confirmed is cleared whole before it is written again', async () => {
  const { channel, log, world } = setup();
  world.accept = (_text, writeNumber) => writeNumber >= 3;
  world.box = 'one\n  two';
  assert.equal((await channel.send(SID, 'one\ntwo', { clientId: 'm1' })).status, 'sent');
  assert.deepEqual(log.writes, [paste('one\ntwo'), frames.clearFrame('one\ntwo'), paste('one\ntwo')]);
  channel.dispose();
});

test('the page is told which message an item holds every time it is given the item, and the message is Sent once, after the page was told', async () => {
  const { channel, log, clock } = setup({ state: 'working' });
  channel.track('k1', { text: 'hello', queued: true, sessionId: SID });
  const inputs = [{ id: 'a1', at: clock.t + 3, record: typed('a1', 'hello', clock.t - 164) }];
  const { ids, done } = channel.drawn(SID, inputs);
  assert.deepEqual(ids, ['k1']);
  assert.deepEqual(log.deliveries, [['k1', 'queued']], 'nothing is said before the page has the item');
  done();
  assert.deepEqual(log.deliveries, [['k1', 'queued'], ['k1', 'sent']]);
  assert.deepEqual(channel.drawn(SID, inputs, { fresh: true }).ids, ['k1'], 'a page that lost the message hears it again');
  assert.equal(log.deliveries.length, 2);
  channel.dispose();
});

test('a message the poll saw first still has its bubble taken when the transcript draws it', async () => {
  const { channel, world, clock } = setup();
  channel.track('k1', { text: 'hello', queued: true, sessionId: SID });
  world.records.push({ type: 'user', uuid: 'u1', timestamp: iso(clock.t), message: { content: 'hello' } });
  await channel.reconcile(SID);
  assert.equal(channel.tracking, false);
  assert.deepEqual(draw(channel, SID, [typed('u1', 'hello', clock.t)]), ['k1']);
  channel.dispose();
});

test('a task notification leaves a waiting message waiting', async () => {
  const { channel, world, clock, log } = setup();
  channel.track('k1', { text: 'hello', queued: true, sessionId: SID });
  world.records.push({ type: 'user', uuid: 'n1', timestamp: iso(clock.t), origin: { kind: 'task-notification' }, promptSource: 'system', message: { content: '<task-notification></task-notification>' } });
  await channel.poll();
  assert.deepEqual(log.deliveries, [['k1', 'queued']]);
  channel.dispose();
});

test('a poll that is still reading is not joined by a second one, and only messages that may still show keep the poll', async () => {
  const { channel, world } = setup();
  let reads = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  channel.deps.probe = async () => {
    reads += 1;
    await gate;
    return world.records;
  };
  channel.track('k1', { text: 'hello', sessionId: SID });
  const first = channel.poll();
  await channel.poll();
  release();
  await first;
  assert.equal(reads, 1);
  channel.delivery.failed('k1');
  assert.equal(channel.tracking, false);
  channel.dispose();
});

test('a long message is waited for while the editor is still writing it (VS Code 1.94 feeds a terminal 50 characters at a time): one write, no Ctrl+U, Sent', async () => {
  const { channel, log, world, clock } = setup();
  const text = 'x'.repeat(100000);
  world.accept = () => false;
  // The transcript shows it when the last piece is out: 100,000 characters at 10 a millisecond.
  let shownAt;
  const sleep = channel.sleep;
  channel.sleep = async (ms) => {
    await sleep(ms);
    if (shownAt === undefined && log.writes.length) shownAt = log.at[0] + 10000;
    if (shownAt !== undefined && clock.t >= shownAt && !world.records.length) world.records.push({ type: 'user', timestamp: iso(clock.t), message: { role: 'user', content: text } });
  };
  assert.equal((await channel.send(SID, text, { clientId: 'm1' })).status, 'sent');
  assert.equal(log.writes.join(''), paste(text));
  assert.deepEqual(log.deliveries, [['m1', 'sending'], ['m1', 'sent']]);
  channel.dispose();
});

// A terminal exists before its process does: what is sent then is kept by the editor and delivered when the process starts, after every check
// that allowed it and before the CLI reads raw input. Nothing is written until the process is there, and the checks run after that wait.
const later = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const turns = async (n = 50) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };

test('nothing is written before the terminal process exists, the terminal is held in use meanwhile, and the waiting check runs after it', async () => {
  const started = later();
  const { channel, log, world } = setup({ started: started.promise });
  const sent = channel.send(SID, 'hello', { clientId: 'p1' });
  await turns();
  assert.deepEqual(log.writes, []);
  assert.deepEqual(log.inUse, [true], 'another attach that ends meanwhile must not take this one with it');
  world.row.waitingFor = 'permission prompt';
  started.resolve(4242);
  assert.equal((await sent).status, 'refused');
  assert.deepEqual(log.writes, []);
  channel.dispose();
});

test('once the process exists the message goes out, after the settle time counted from then', async () => {
  const started = later();
  const { channel, log, clock } = setup({ started: started.promise });
  const sent = channel.send(SID, 'hello', { clientId: 'p2' });
  await turns();
  clock.t += 2000;
  const at = clock.t;
  started.resolve(4242);
  assert.equal((await sent).status, 'sent');
  assert.deepEqual(log.writes, [paste('hello')]);
  assert.ok(log.at[0] - at >= SETTLE_MS);
  channel.dispose();
});

test('a terminal whose process did not start is a failed open: nothing is written and it is disposed', async () => {
  const { channel, log } = setup({ started: Promise.resolve(undefined) });
  assert.equal((await channel.send(SID, 'hello', { clientId: 'p3' })).status, 'failed');
  assert.deepEqual(log.writes, []);
  assert.ok(log.disposed >= 1);
  channel.dispose();
});

test('a process that never starts is bounded by the open timeout, and the terminal is disposed', async () => {
  const { channel, log, timers } = setup({ started: new Promise(() => {}) });
  const sent = channel.send(SID, 'hello', { clientId: 'p4' });
  await turns();
  for (const handle of [...timers.handles.values()]) if (handle.ms === OPEN_MS) handle.fn();
  assert.equal((await sent).status, 'failed');
  assert.deepEqual(log.writes, []);
  assert.ok(log.disposed >= 1);
  channel.dispose();
});

// ---------- the plugin panel ----------

const SHUT = { blocks: [], shut: 'keys' };
const SHOWN = { blocks: [{ kind: 'text', text: 'a mod' }] };
/** A session at rest, as the CLI lists it: the only one in which anything is clicked. */
function resting(options) {
  const t = setup(options);
  t.world.row.row = { status: 'idle' };
  return t;
}

test('show panel: the two keys once, in one write, where the CLI says it is hidden; also while a turn runs', async () => {
  for (const state of ['idle', 'working']) {
    const { channel, log } = setup({ state });
    const look = async () => (log.writes.length ? SHOWN : SHUT);
    assert.deepEqual(await channel.showPanel(SID, look), { result: 'shown', panel: SHOWN });
    assert.deepEqual(log.writes, ['\u0018\u0001']);
    channel.dispose();
  }
});

test('show panel: nothing is written where it shows, where other keys are named, where the screen cannot be read or an answer is waited for', async () => {
  const cases = [
    ['shown', SHOWN], ['shown', null], ['working', { blocks: [], shut: 'other' }], ['failed', { blocks: [], shut: 'other' }, { row: { status: 'idle' } }], ['failed', undefined],
    ['waiting', SHUT, { waitingFor: 'permission prompt' }], ['waiting', SHUT, { waitingFor: 'dialog open' }], ['waiting', SHUT, { needs: 'approve Bash: ls' }], ['failed', SHUT, { needs: new Error('gone') }],
  ];
  for (const [want, panel, { needs, ...row } = {}] of cases) {
    const { channel, world, log } = setup();
    Object.assign(world.row, row);
    world.needs = needs;
    assert.equal((await channel.showPanel(SID, async () => panel)).result, want, JSON.stringify([panel, row]));
    assert.deepEqual(log.writes, []);
    channel.dispose();
  }
  const gone = setup();
  gone.world.row = undefined;
  assert.deepEqual(await gone.channel.showPanel(SID, async () => SHUT), { result: 'noLive' });
  gone.channel.dispose();
});

test('show panel: a row that names other keys is clicked, its keys are never written', async () => {
  const { channel, log } = resting();
  const look = async () => (log.writes.length ? SHOWN : { blocks: [], shut: 'other', at: { col: 5, row: 20 } });
  assert.equal((await channel.showPanel(SID, look)).result, 'shown');
  assert.deepEqual(log.writes, ['\u001b[<0;5;20M\u001b[<0;5;20m']);
  channel.dispose();
  const busy = resting();
  busy.world.row.row.status = 'busy';
  assert.equal((await busy.channel.showPanel(SID, async () => ({ blocks: [], shut: 'other', at: { col: 5, row: 20 } }))).result, 'working');
  assert.deepEqual(busy.log.writes, []);
  busy.channel.dispose();
});

test('press a plugin button: one click where it is found right before, then the panel as the plugin left it', async () => {
  const { channel, log } = resting();
  const after = { blocks: [{ kind: 'text', text: 'pressed' }] };
  const look = async () => (log.writes.length ? { panel: after } : { panel: SHOWN, button: { col: 7, row: 9 } });
  assert.deepEqual(await channel.pressPanel(SID, look), { result: 'pressed', panel: after });
  assert.deepEqual(log.writes, ['\u001b[<0;7;9M\u001b[<0;7;9m']);
  channel.dispose();
});

test('press a plugin button: a second press while one is on its way writes nothing, a later one does', async () => {
  const { channel, log } = resting();
  const look = async () => ({ panel: SHOWN, button: { col: 7, row: 9 } });
  const both = await Promise.all([channel.pressPanel(SID, look), channel.pressPanel(SID, look)]);
  assert.deepEqual([both.map((one) => one.result), log.writes.length], [['pressed', 'busy'], 1]);
  assert.equal((await channel.pressPanel(SID, look)).result, 'pressed');
  assert.equal(log.writes.length, 2);
  channel.dispose();
});

test('press a plugin button: nothing is written when it is gone, the screen cannot be read or an answer is waited for', async () => {
  const there = { panel: SHOWN, button: { col: 7, row: 9 } };
  for (const [want, seen, row = {}] of [['gone', { panel: SHOWN }], ['working', there, { row: { status: 'busy' } }], ['working', there, { state: 'working', row: undefined }], ['failed', { panel: SHOWN, button: null }], ['failed', undefined], ['waiting', there, { waitingFor: 'permission prompt' }]]) {
    const { channel, world, log } = resting();
    Object.assign(world.row, row);
    assert.equal((await channel.pressPanel(SID, async () => seen)).result, want);
    assert.deepEqual(log.writes, []);
    channel.dispose();
  }
});

test('show panel: a panel that stays hidden is not pressed again', async () => {
  const { channel, log } = setup();
  assert.deepEqual(await channel.showPanel(SID, async () => SHUT), { result: 'unconfirmed' });
  assert.equal(log.writes.length, 1);
  channel.dispose();
});

// ---------- closing a screen ----------

const openScreen = (world) => { world.row.waitingFor = 'dialog open'; };
/** Each Esc closes one level; the screen goes after `levels` of them. */
const levelled = (world, levels) => { let left = levels; world.onEsc = () => { left -= 1; if (!left) world.row.waitingFor = undefined; }; };

test('close screen: Esc only while the screen is verified, once per level', async () => {
  for (const levels of [1, 2]) {
    const { channel, world, log } = setup();
    openScreen(world);
    levelled(world, levels);
    assert.equal(await channel.closeScreen(SID, async () => true), 'closed');
    assert.deepEqual(log.writes, Array(levels).fill(ESC));
    channel.dispose();
  }
});

test('close screen: nothing is written for a prompt, a working turn, an approval or a screen that is not read', async () => {
  const cases = [
    ['unverified', { waitingFor: 'permission prompt' }],
    ['unverified', { waitingFor: 'input needed' }],
    ['busy', { waitingFor: 'dialog open', state: 'working' }],
    ['unverified', { waitingFor: 'dialog open', needs: 'approve Bash: rm -r x' }],
    ['unverified', { waitingFor: 'dialog open', seen: false }],
    ['none', {}],
  ];
  for (const [want, { seen = true, needs, ...row }] of cases) {
    const { channel, world, log } = setup();
    Object.assign(world.row, row);
    world.needs = needs;
    assert.equal(await channel.closeScreen(SID, async () => seen), want, JSON.stringify(row));
    assert.deepEqual(log.writes, []);
    channel.dispose();
  }
});

test('close screen: a screen that stays gets at most three keys; a job file that cannot be read gets none', async () => {
  const stays = setup();
  openScreen(stays.world);
  assert.equal(await stays.channel.closeScreen(SID, async () => true), 'unconfirmed');
  assert.deepEqual(stays.log.writes, [ESC, ESC, ESC]);
  stays.channel.dispose();
  const unreadable = setup();
  openScreen(unreadable.world);
  unreadable.world.needs = new Error('gone');
  assert.equal(await unreadable.channel.closeScreen(SID, async () => true), 'failed');
  assert.deepEqual(unreadable.log.writes, []);
  unreadable.channel.dispose();
});

// ---------- the user's own attach (the terminal that shrank, 2026-12-25) ----------

/** `showAttach` as the extension gives it: the user's own attach terminal, recorded; `closeAfter` reads of the row close it. */
function withOwn(options = {}) {
  const t = setup(options);
  const own = { shown: [], closed: false };
  t.channel.deps.showAttach = async (target) => {
    own.shown.push({ jobId: target.jobId, cwd: target.cwd, hidden: t.channel.sessions.has(SID) });
    return { isClosed: () => own.closed };
  };
  return { ...t, own };
}

test('Open in terminal shows the user\'s own attach, never the hidden one locked at the session\'s old size, and ends the hidden one first', async () => {
  const { channel, log, own } = withOwn();
  const show = channel.deps.showAttach;
  // A hidden attach that stays (a terminal step left it for the user, as before this change).
  channel.deps.showAttach = undefined;
  assert.equal(await channel.reveal(SID), 'shown');
  assert.equal(log.shown, 1);
  channel.deps.showAttach = show;
  assert.equal(await channel.reveal(SID), 'shown');
  assert.deepEqual(own.shown, [{ jobId: 'aa000001', cwd: CWD, hidden: false }], 'the hidden attach went before the user\'s came');
  assert.equal(log.shown, 1, 'the hidden terminal is not shown again');
  assert.equal(log.disposed, 1);
  channel.dispose();
});

test('Open in terminal: no live job is noLive, nothing opens; an own attach that cannot open is failed', async () => {
  const none = withOwn();
  none.world.row = undefined;
  assert.equal(await none.channel.reveal(SID), 'noLive');
  assert.equal(none.own.shown.length, 0);
  none.channel.dispose();
  const broken = setup();
  broken.channel.deps.showAttach = async () => undefined;
  assert.equal(await broken.channel.reveal(SID), 'failed');
  assert.equal(broken.log.shown, 0);
  broken.channel.dispose();
});

test('a dialog of a send is shown in the user\'s own attach; the hidden one the send holds is left to it, and the step ends when the user closes theirs', async () => {
  const { channel, log, world, own } = withOwn();
  world.dialogOnPaste = true;
  let reads = 0;
  const original = channel.deps.agentRow;
  channel.deps.agentRow = async (...args) => {
    reads += 1;
    if (reads === 12) own.closed = true;
    return original(...args);
  };
  const result = await channel.send(SID, '/status');
  assert.equal(result.step, 'terminal');
  assert.deepEqual(log.steps, ['shown', 'returned']);
  assert.equal(own.shown.length, 1);
  assert.equal(own.shown[0].hidden, true, 'the send still holds its attach');
  assert.equal(log.shown, 0);
  assert.ok(reads < 30);
  channel.dispose();
});

// ---------- commands the CLI runs during a turn without a record (owner's report, 2026-12-25) ----------

test('a command the CLI runs at once during a turn (/rename, /color, /effort, /model) is Unrecorded at once: it never stays waiting', async () => {
  for (const text of ['/rename familiar-vscode-paste', '/rename dev/vk/familiar-vscode-paste', '/color red', '/effort high', '/model sonnet']) {
    const { channel, log, world, clock } = setup({ state: 'working', registry: new Set(['color', 'effort', 'model']) });
    world.runsAtOnce = true;
    const result = await channel.send(SID, text, { clientId: 'r1' });
    assert.equal(result.status, 'sent', text);
    assert.deepEqual(log.deliveries, [['r1', 'sending'], ['r1', 'queued'], ['r1', 'unrecorded']], text);
    assert.deepEqual(log.writes, [paste(text)], `${text}: written once`);
    assert.equal(channel.tracking, false, `${text}: no poll is kept for it`);
    // The reminder the CLI writes at the end of the turn is no item of the user: nothing settles twice.
    world.records.push({ type: 'user', isMeta: true, rowSource: 'local', timestamp: iso(clock.t), message: { content: '<system-reminder>named</system-reminder>' } });
    await channel.poll();
    assert.deepEqual(draw(channel, SID, [typed('n1', `<command-name>${text.split(' ')[0]}</command-name><command-args>${text.split(' ').slice(1).join(' ')}</command-args>`, clock.t)]), [], `${text}: no drawn item claims it`);
    assert.equal(log.deliveries.length, 3, text);
    channel.dispose();
  }
});

test('a command the CLI queues behind the turn stays Queued while the turn runs, and its record at the end of the turn makes it Sent', async () => {
  const { channel, log, world, clock } = setup({ state: 'working' });
  assert.equal((await channel.send(SID, '/compact', { clientId: 'c1' })).status, 'queued');
  assert.deepEqual(log.deliveries, [['c1', 'sending'], ['c1', 'queued']]);
  world.row.row = { state: 'working', status: 'busy' };
  clock.t += 60000;
  await channel.poll();
  assert.deepEqual(log.deliveries.at(-1), ['c1', 'queued'], 'still in the CLI\'s queue while the turn runs');
  world.records.push({ type: 'system', subtype: 'local_command', uuid: 'l1', timestamp: iso(clock.t), content: '<command-name>/compact</command-name><command-args></command-args>' });
  await channel.poll();
  assert.deepEqual(log.deliveries.at(-1), ['c1', 'sent']);
  assert.equal(channel.tracking, false);
  channel.dispose();
});

test('once the turn ends, background agents that keep the job busy do not keep a Queued message: a message is Not sent, a command Unrecorded', async () => {
  const { channel, log, world, clock } = setup({ state: 'working' });
  world.accept = () => false;
  assert.equal((await channel.send(SID, 'later', { clientId: 'q1' })).status, 'queued');
  assert.equal((await channel.send(SID, '/compact', { clientId: 'c1' })).status, 'queued');
  // The turn ended; two background agents still run, so the listing reads busy and the panel's state says working.
  world.row.row = { state: 'done', status: 'busy' };
  clock.t += 10000;
  await channel.poll();
  assert.deepEqual(log.deliveries.filter(([, state]) => state !== 'sending' && state !== 'queued'), [], 'not before QUEUE_STALE_MS');
  clock.t += 10000;
  await channel.poll();
  assert.deepEqual(log.deliveries.slice(-2), [['q1', 'failed'], ['c1', 'unrecorded']]);
  assert.equal(channel.tracking, false);
  assert.equal((await channel.retry('c1')).status, 'unknown', 'a command is never written a second time');
  channel.dispose();
});

test('a message adopted after a reload settles the same way: by its record, or once the turn has ended', async () => {
  const { channel, log, world, clock } = setup({ state: 'working' });
  world.row.row = { state: 'working', status: 'busy' };
  channel.adopt(SID, 'a1', '/rename x', clock.t - 60000);
  channel.adopt(SID, 'a2', '/model sonnet', clock.t - 60000);
  await channel.poll();
  assert.deepEqual(log.deliveries, [['a1', 'queued'], ['a2', 'queued']], 'kept while the turn runs');
  world.records.push({ type: 'system', subtype: 'local_command', uuid: 'l2', timestamp: iso(clock.t), content: '<command-name>/model</command-name><command-args>sonnet</command-args>' });
  await channel.poll();
  assert.deepEqual(log.deliveries.at(-1), ['a2', 'sent']);
  world.row.row = { state: 'done', status: 'busy' };
  await channel.poll();
  assert.deepEqual(log.deliveries.at(-1), ['a1', 'unrecorded']);
  assert.equal(channel.tracking, false);
  channel.dispose();
});

test('turnRunning: an idle process has no turn running, whatever the job state says', () => {
  const { turnRunning } = require('../../src/core/input-channel');
  const of = (state, status) => turnRunning({ state: 'done', row: { state, status } });
  assert.equal(of('working', 'idle'), false);
  assert.equal(of('working', 'busy'), true);
  assert.equal(of('working', undefined), true);
  assert.equal(of('done', 'busy'), false);
});

// ---------- the clock of a message that waits for another ----------

/** Two sends of a session whose listing hangs until `release()`; `late` ms pass on the panel's clock meanwhile, then one poll. */
async function behindSlow(late) {
  const t = setup();
  let release;
  t.world.gate = new Promise((resolve) => { release = resolve; });
  const sends = [t.channel.send(SID, 'first', { clientId: 'm1' }), t.channel.send(SID, 'second', { clientId: 'm2' })];
  await new Promise((resolve) => setImmediate(resolve));
  t.clock.t += late;
  t.channel.delivery.tick();
  return { ...t, sends, release: () => { t.world.gate = undefined; release(); } };
}

test('a message that waits behind a slow one is not called Not sent while it waits: it is typed once and is Sent', async () => {
  const { channel, log, sends, release } = await behindSlow(SENDING_TIMEOUT_MS + 1000);
  assert.ok(!log.deliveries.some(([id, state]) => id === 'm2' && state === 'failed'), 'its own turn has not come');
  release();
  const results = await Promise.all(sends);
  assert.deepEqual(log.writes, [paste('second')], 'the first was called Not sent, so it is not typed after that');
  assert.deepEqual(results, [{ status: 'failed', wrote: false }, { status: 'sent' }]);
  assert.deepEqual(log.deliveries, [['m1', 'sending'], ['m2', 'sending'], ['m1', 'failed'], ['m2', 'sent']]);
  channel.dispose();
});

test('control: a slow listing that answers in time costs nothing, both are typed in order', async () => {
  const { channel, log, sends, release } = await behindSlow(SENDING_TIMEOUT_MS - 1);
  release();
  assert.deepEqual((await Promise.all(sends)).map((r) => r.status), ['sent', 'sent']);
  assert.deepEqual(log.writes, [paste('first'), paste('second')]);
  channel.dispose();
});

test('sending a message again while its first try still hangs types it once', async () => {
  const { channel, log, sends, release } = await behindSlow(SENDING_TIMEOUT_MS + 1000);
  const again = channel.send(SID, 'first', { clientId: 'm1' });
  release();
  assert.deepEqual((await Promise.all([...sends, again])).map((r) => r.status), ['replaced', 'sent', 'sent']);
  assert.equal(log.writes.filter((w) => w === paste('first')).length, 1);
  assert.deepEqual(log.deliveries.filter(([id]) => id === 'm1').map(([, state]) => state), ['sending', 'failed', 'sending', 'sent'], 'the late try does not mark the new one');
  channel.dispose();
});

// ---------- /clear: the job goes on under a new session id ----------

test('messages still waiting when the session id changes go along: what the old transcript shows is Sent, the rest settles under the new id', async () => {
  const { channel, clock, world, log } = setup();
  const NEXT = '00000000-0000-4000-8000-000000000002';
  const reports = [];
  channel.deps.onDelivery = (sessionId, clientId, state) => reports.push([sessionId === NEXT ? 'new' : 'old', clientId, state]);
  for (const [id, text] of [['m1', 'in the old one'], ['m2', 'in the new one'], ['m3', 'nowhere']]) channel.track(id, { text, queued: true, sessionId: SID });
  channel.track('x', { text: 'of another session', queued: true, sessionId: '00000000-0000-4000-8000-000000000003' });
  reports.length = 0;
  const records = { [SID]: [{ type: 'user', timestamp: iso(clock.t), message: { content: 'in the old one' } }], [NEXT]: [] };
  channel.deps.probe = async (sessionId) => records[sessionId] || [];
  await channel.moved(SID, NEXT);
  assert.deepEqual(reports, [['new', 'm1', 'sent']]);
  records[NEXT].push(typed('n0', 'in the new one', clock.t));
  await channel.poll();
  assert.deepEqual(reports.slice(1), [['new', 'm2', 'sent']]);
  clock.t += 15000;
  world.row.state = 'done';
  await channel.poll();
  assert.ok(reports.some((r) => r.join() === 'new,m3,failed'), 'never seen: the user hears of it');
  assert.deepEqual(draw(channel, NEXT, records[NEXT]), ['m2'], 'and its bubble goes when it is drawn');
  assert.deepEqual(draw(channel, NEXT, [typed('n1', 'in the old one', clock.t)]), [], 'what was in the old one waits for no item of the new one');
  assert.deepEqual(log.writes, [], 'nothing is typed again');
  channel.dispose();
});

/**
 * A first try whose copy is typed 14 s into its clock and whose record comes late: at 15 s it is called Not sent, `onFailed` plays what happens then,
 * and at 15.3 s the record is there. Resolves the setup and the first try's result.
 */
async function typedLate(onFailed) {
  const t = setup();
  const { channel, clock, world } = t;
  world.accept = () => false;
  const row = channel.deps.agentRow;
  channel.deps.agentRow = async (...args) => { if (clock.t === T0) clock.t += 13600; return row(...args); };
  let failedAt;
  let typedAt;
  channel.sleep = async (ms) => {
    clock.t += ms;
    if (typedAt === undefined && t.log.writes.length) typedAt = t.log.at[0];
    if (failedAt === undefined && clock.t - T0 >= SENDING_TIMEOUT_MS) {
      channel.delivery.tick();
      failedAt = clock.t;
      onFailed(t);
    } else if (failedAt !== undefined && !world.records.length && clock.t >= failedAt + 300) world.records.push({ type: 'user', timestamp: iso(typedAt), message: { role: 'user', content: 'first' } });
  };
  const result = await channel.send(SID, 'first', { clientId: 'm1' });
  return { ...t, result };
}

test('a message typed late and sent again on Not sent is typed once: the first copy showing settles both', async () => {
  let again;
  const { channel, log } = await typedLate((t) => { again = t.channel.send(SID, 'first', { clientId: 'm1' }); });
  assert.equal((await again).status, 'sent');
  assert.deepEqual(log.writes, [paste('first')]);
  assert.deepEqual(log.deliveries.map(([, state]) => state), ['sending', 'failed', 'sending', 'sent']);
  channel.dispose();
});

test('the same when the poll finds the first copy while a Retry waits', async () => {
  let again;
  const { channel, log } = await typedLate((t) => {
    again = t.channel.retry('m1');
    const { probe } = t.channel.deps;
    t.channel.deps.probe = async (...args) => { const records = await probe(...args); if (records.length) t.channel.delivery.seen('m1'); return records; };
  });
  assert.equal((await again).status, 'sent');
  assert.deepEqual(log.writes, [paste('first')]);
  channel.dispose();
});

test('a resend long after the first copy was typed looks for that copy first; another message that only holds the words does not count', async () => {
  for (const [late, writes] of [['ok', 0], ['look at it', 1]]) {
    const { channel, clock, world, log } = setup();
    world.accept = () => false;
    const typedAt = clock.t + SETTLE_MS;
    assert.equal((await channel.send(SID, 'ok', { clientId: 'm1' })).status, 'failed');
    clock.t += 60000;
    world.records.push({ type: 'user', timestamp: iso(typedAt), message: { role: 'user', content: late } }, { type: 'assistant', timestamp: iso(typedAt + 1000), message: { model: 'm' } });
    world.accept = () => true;
    log.writes.length = 0;
    assert.equal((await channel.send(SID, 'ok', { clientId: 'm1' })).status, 'sent');
    assert.equal(log.writes.length, writes, late);
    assert.deepEqual(log.deliveries.at(-1), ['m1', 'sent']);
    channel.dispose();
  }
});

test('a first try that typed nothing is not taken for sent because another message says the same', async () => {
  const { channel, world, clock, log } = setup();
  world.gate = new Promise(() => {});
  const first = channel.send(SID, 'ok', { clientId: 'm1' });
  await new Promise((resolve) => setImmediate(resolve));
  channel.delivery.failed('m1');
  world.gate = undefined;
  for (const handle of [...channel.timers.handles.values()]) handle.fn();
  await first;
  clock.t += 5000;
  world.records.push({ type: 'user', timestamp: iso(clock.t), message: { role: 'user', content: 'ok' } }, { type: 'assistant', timestamp: iso(clock.t), message: { model: 'm' } });
  assert.equal((await channel.send(SID, 'ok', { clientId: 'm1' })).status, 'sent');
  assert.deepEqual(log.writes, [paste('ok')]);
  channel.dispose();
});

test('a Stop before the first token while background agents run: the box is cleared, and the next message is typed as at an idle prompt', async () => {
  const { channel, log, world } = setup();
  await channel.send(SID, 'one\ntwo');
  Object.assign(world.row, { state: 'working', row: { state: 'working', status: 'busy' } });
  world.onEsc = () => { world.row.row = { state: 'done', status: 'busy' }; };
  world.box = 'one\n  two';
  assert.equal(await channel.stop(SID), 'stopped');
  log.writes.length = 0;
  assert.equal((await channel.send(SID, 'again', { clientId: 'm2' })).status, 'sent');
  assert.deepEqual(log.writes, [frames.clearFrame('one\ntwo'), paste('again')]);
  assert.ok(!log.deliveries.some(([id, state]) => id === 'm2' && state === 'queued'));
  channel.dispose();
});

test('a Stop before the first token while the listing goes on saying working: what the stop put back is cleared before the next message', async () => {
  const { channel, log, world } = setup();
  await channel.send(SID, 'one');
  Object.assign(world.row, { state: 'working', row: { state: 'working', status: 'busy' } });
  world.box = 'one';
  await channel.stop(SID);
  log.writes.length = 0;
  assert.equal((await channel.send(SID, 'again', { clientId: 'm2' })).status, 'queued');
  assert.deepEqual(log.writes, [frames.KEYS.clearLine, paste('again')]);
  channel.dispose();
});

test('the same when it was stopped elsewhere (a terminal, the phone); a draft there refuses the send, and a turn that has replied is not looked at', async () => {
  const unanswered = { type: 'user', timestamp: iso(T0 - 5000), message: { content: 'one' } };
  for (const [box, status, writes] of [['one', 'queued', [frames.KEYS.clearLine, paste('again')]], ['', 'queued', [paste('again')]], ['my draft', 'refused', []]]) {
    const { channel, log, world } = setup({ state: 'working', records: [unanswered] });
    world.box = box;
    assert.equal((await channel.send(SID, 'again', { clientId: 'm2' })).status, status, box);
    assert.deepEqual(log.writes, writes, box);
    channel.dispose();
  }
  const { channel, log } = setup({ state: 'working', records: [unanswered, { type: 'assistant', timestamp: iso(T0 - 1000), message: { model: 'm' } }] });
  const blind = setup({ state: 'working', records: [unanswered] });
  blind.world.box = undefined;
  assert.deepEqual(await blind.channel.send(SID, 'again', { clientId: 'm2' }), { status: 'queued' }, 'a box that cannot be read (Windows) is no warning for an ordinary send during a turn');
  blind.channel.dispose();
  let looks = 0;
  channel.deps.readBox = async () => { looks += 1; return 'my draft'; };
  await channel.send(SID, 'again', { clientId: 'm2' });
  assert.deepEqual([looks, log.writes], [0, [paste('again')]]);
  channel.dispose();
});

test('a message that a later one passed is Not confirmed while the turn still runs, and Sent when its record comes after all', async () => {
  const { channel, log, world, clock } = setup({ state: 'working' });
  world.accept = () => false;
  const last = (id) => log.deliveries.findLast(([name]) => name === id)[1];
  await channel.send(SID, 'lost one', { clientId: 'a' });
  clock.t += 20000;
  await channel.poll();
  assert.equal(last('a'), 'queued', 'a long turn alone says nothing');
  await channel.send(SID, 'next', { clientId: 'b' });
  world.records.push({ type: 'user', uuid: 'r1', timestamp: iso(clock.t), message: { content: 'next' } });
  await channel.poll();
  assert.deepEqual([last('a'), last('b')], ['failed', 'sent']);
  world.records.push({ type: 'user', uuid: 'r2', timestamp: iso(clock.t + 1), message: { content: 'lost one' } });
  await channel.poll();
  assert.equal(last('a'), 'sent');
  channel.dispose();
});

test('expect: a message that is followed already keeps the words that were typed; a page knows only those of its box', async () => {
  const { channel, world } = setup({ state: 'working' });
  const full = '@/w/report.csv';
  channel.track('m', { text: full, queued: true, sessionId: SID });
  channel.expect(SID, [{ clientId: 'm', text: '', sentAt: T0 - 5 }]);
  assert.deepEqual(draw(channel, SID, [typed('u1', full, T0 + 10)]), ['m']);
  assert.equal(world.records.length, 0);
  channel.dispose();
});

test('leave: nothing is kept of a session that is gone; `/clear` leaves the old one', async () => {
  const { channel } = setup({ state: 'working' });
  draw(channel, SID, [typed('u1', 'x', T0)]);
  channel.expect(SID, [{ clientId: 'm', text: 'x', sentAt: T0 }]);
  channel.leave(SID);
  assert.equal(channel.ledgers.size + channel.given.size, 0);
  draw(channel, SID, [typed('u1', 'x', T0)]);
  channel.track('n', { text: 'y', queued: true, sessionId: SID });
  await channel.moved(SID, 'next');
  assert.deepEqual([[...channel.ledgers.keys()], [...channel.given.keys()]], [['next'], []]);
  assert.equal(channel.ledgerOf('next').isWaiting('n'), true);
  channel.dispose();
});

// ---------- the mode walk ----------

/** A walk lock shared by two channels, as core/lock.js gives one to two windows. */
function sharedLock() {
  let held = false;
  return async () => {
    if (held) return undefined;
    held = true;
    return async () => { held = false; };
  };
}

const gate = () => {
  let open;
  const closed = new Promise((resolve) => { open = resolve; });
  return { open, closed };
};
const PRESS = frames.KEYS.cycleMode;
const walkOf = (channel, wait) => channel.exclusive(SID, async () => {
  await channel.pressMode(SID);
  await wait;
  await channel.pressMode(SID);
  return { result: 'done' };
}, 60000);

test('a send waits for the walk that has the session: it is written after the last press', async () => {
  const { channel, log } = setup();
  const middle = gate();
  const walk = walkOf(channel, middle.closed);
  const sent = channel.send(SID, 'hello', { clientId: 'm1' });
  for (let i = 0; i < 50; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(log.writes, [PRESS], 'nothing is written while the walk stands half-way');
  middle.open();
  assert.deepEqual([(await walk).result, (await sent).status], ['done', 'sent']);
  assert.deepEqual(log.writes, [PRESS, PRESS, paste('hello')]);
  channel.dispose();
});

test('a walk that does not end in its time is given up: it is told to press no more, and the next send goes', async () => {
  const { channel, log, timers } = setup();
  let job;
  const walk = channel.exclusive(SID, (given) => { job = given; return new Promise(() => {}); }, 45000);
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  for (const { fn, ms } of [...timers.handles.values()]) if (ms === 45000) fn();
  assert.equal((await walk).status, 'failed');
  assert.equal(job.cancelled, true);
  assert.equal((await channel.send(SID, 'hello', { clientId: 'm1' })).status, 'sent');
  assert.deepEqual(log.writes, [paste('hello')]);
  channel.dispose();
});

for (const [what, outcome] of [['stops in a looser mode', async () => ({ result: 'stuck', mayBeLooser: true })], ['breaks', async () => { throw new Error('screen gone'); }]]) {
  test(`a message that waits behind a walk that ${what} is not sent, once: the one sent after the walk is written`, async () => {
    const { channel, log } = setup();
    const middle = gate();
    const walk = channel.exclusive(SID, async () => { await middle.closed; return outcome(); }, 60000);
    const waiting = channel.send(SID, 'waits', { clientId: 'm1' });
    for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
    middle.open();
    await walk;
    assert.deepEqual(await waiting, { status: 'failed', reason: 'looser', wrote: false });
    assert.deepEqual(log.writes, []);
    assert.equal((await channel.send(SID, 'after', { clientId: 'm2' })).status, 'sent');
    assert.deepEqual(log.writes, [paste('after')]);
    channel.dispose();
  });
}

test('a message that waits behind a walk that ends well is written', async () => {
  const { channel, log } = setup();
  const walk = channel.exclusive(SID, async () => ({ result: 'done', mayBeLooser: false }), 60000);
  const waiting = channel.send(SID, 'waits', { clientId: 'm1' });
  await walk;
  assert.equal((await waiting).status, 'sent');
  assert.deepEqual(log.writes, [paste('waits')]);
  channel.dispose();
});

test('a press whose walk has run out of time is not written', async () => {
  const { channel, log } = setup();
  assert.equal(await channel.pressMode(SID, () => false), 'failed');
  assert.deepEqual(log.writes, []);
  channel.dispose();
});

test('two windows: a walk takes the walk lock once; while the other window walks it says locked and nothing runs, and no send asks for it', async () => {
  const lock = sharedLock();
  const here = setup();
  const there = setup();
  here.channel.deps.acquireWalkLock = lock;
  there.channel.deps.acquireWalkLock = lock;
  const middle = gate();
  const walk = here.channel.exclusive(SID, async () => { await middle.closed; return { result: 'done' }; }, 60000);
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(await there.channel.exclusive(SID, () => assert.fail('never run'), 45000), { status: 'locked' });
  assert.equal((await there.channel.send(SID, 'hello', { clientId: 'm1' })).status, 'sent');
  middle.open();
  await walk;
  assert.equal((await there.channel.exclusive(SID, async () => ({ result: 'done' }), 45000)).result, 'done', 'free again');
  here.channel.dispose();
  there.channel.dispose();
});

test('a message just typed counts as a turn starting until the end of its turn is on record, for a few seconds at most', async () => {
  const { channel, clock, world } = setup();
  const answered = (reason = 'end_turn') => world.records.push({ type: 'assistant', timestamp: iso(clock.t), message: { model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'ok' }], stop_reason: reason, usage: { input_tokens: 1 } } });
  assert.equal(await channel.turnStarting(SID), false);
  answered();
  clock.t += 1;
  await channel.send(SID, 'hello', { clientId: 'm1' });
  assert.equal(await channel.turnStarting(SID), true, 'the reply before it does not count');
  clock.t += 7999;
  assert.equal(await channel.turnStarting(SID), true);
  clock.t += 1;
  assert.equal(await channel.turnStarting(SID), false);
  await channel.send(SID, 'again', { clientId: 'm2' });
  for (const reason of ['tool_use', null]) {
    answered(reason);
    assert.equal(await channel.turnStarting(SID), true, `the turn goes on after ${reason}`);
  }
  answered();
  assert.equal(await channel.turnStarting(SID), false, 'answered');
  await channel.send(SID, 'more', { clientId: 'm3' });
  clock.t += 1;
  world.records.push({ type: 'user', timestamp: iso(clock.t), message: { role: 'user', content: '[Request interrupted by user]' } });
  assert.equal(await channel.turnStarting(SID), false, 'stopped');
  channel.dispose();
});

test('a transcript that cannot be read keeps a message just typed counting as a turn', async () => {
  const { channel } = setup();
  await channel.send(SID, 'hello', { clientId: 'm1' });
  channel.deps.probe = async () => { throw new Error('unreadable'); };
  assert.equal(await channel.turnStarting(SID), true);
  channel.dispose();
});

for (const [text, starts] of [['/model sonnet', false], ['/context', false], ['/compact', false], ['/review the diff', true], ['/goal fix the tests', true], ['!ls', true]]) {
  test(`typing ${text} ${starts ? 'opens' : 'does not open'} the window of a turn starting`, async () => {
    const { channel } = setup();
    channel.deps.checkText = async (sessionId, typed) => cmd.check(typed);
    await channel.send(SID, text);
    assert.equal(channel.typedAt.has(SID), starts);
    channel.dispose();
  });
}
