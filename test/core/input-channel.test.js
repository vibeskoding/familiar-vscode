'use strict';
// The input channel against a fake terminal, a fake transcript and a virtual clock: the rules of spikes/io/REPORT.md section 5
// (settle, one write, confirm and one retry, Esc to stop, Ctrl+U for a remaining draft, never a detaching key, dialogs, per-burst terminals).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { InputChannel, SETTLE_MS, CONFIRM_MS, IDLE_MS, STEP_MAX_MS } = require('../../src/core/input-channel');
const frames = require('../../src/core/input-frames');
const cmd = require('../../src/core/input-commands');

const SID = '00000000-0000-4000-8000-000000000001';
const CWD = path.resolve('work-docs');
const OUTSIDE = path.resolve('work-other');
const T0 = Date.parse('2026-12-22T10:00:00.000Z');
const { ESC, CR } = frames;
const paste = (text) => frames.pasteFrame(text);
const iso = (t) => new Date(t).toISOString();

/** A channel on fakes. `world` holds the pretend CLI: what a write does to the transcript and to the agent row. */
function setup({ state = 'done', records = [], registry = new Set(['context', 'status', 'add-dir', 'compact', 'model']) } = {}) {
  const clock = { t: T0 };
  const world = { records: [...records], row: { jobId: 'aa000001', cwd: CWD, state, waitingFor: undefined }, accept: () => true, dialogOnPaste: false, closeDialogAfterPolls: undefined, polls: 0, onEsc: undefined };
  const log = { writes: [], opened: [], shown: 0, hidden: 0, disposed: 0, steps: [], deliveries: [], at: [] };
  const timers = { handles: new Map(), n: 0, set(fn, ms) { this.n += 1; const id = this.n; this.handles.set(id, { fn: () => { this.handles.delete(id); fn(); }, ms }); return id; }, clear(h) { this.handles.delete(h); } };
  let closed = false;
  const terminal = {
    write(bytes) {
      log.writes.push(bytes);
      log.at.push(clock.t);
      if (bytes === ESC && world.onEsc) world.onEsc();
      if (bytes === frames.KEYS.enter) world.row.waitingFor = undefined;
      if (bytes.startsWith(`${ESC}[200~`)) {
        const text = bytes.slice(6, -(6 + 1));
        if (world.accept(text, log.writes.length)) world.records.push({ type: 'user', timestamp: iso(clock.t), message: { role: 'user', content: text.startsWith('/') ? `<command-name>${text.split(' ')[0]}</command-name>` : text } });
        if (world.dialogOnPaste && text.startsWith('/')) world.row.waitingFor = 'dialog open';
      }
    },
    show() { log.shown += 1; },
    hide() { log.hidden += 1; },
    dispose() { log.disposed += 1; closed = true; },
    isClosed: () => closed,
  };
  const channel = new InputChannel({
    openTerminal: async (target) => { log.opened.push({ ...target, at: clock.t }); closed = false; return terminal; },
    probe: async () => world.records,
    agentRow: async () => {
      if (world.row && world.row.waitingFor && world.closeDialogAfterPolls !== undefined) {
        world.polls += 1;
        if (world.polls > world.closeDialogAfterPolls) world.row.waitingFor = undefined;
      }
      return world.row && { ...world.row };
    },
    checkText: async (_id, text) => cmd.check(text, registry),
    onDelivery: (sessionId, clientId, deliveryState) => log.deliveries.push([clientId, deliveryState]),
    onStep: (sessionId, what) => log.steps.push(what),
    now: () => clock.t,
    sleep: async (ms) => { clock.t += ms; },
    timers,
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
  const { channel, log } = setup({ records: [{ type: 'user', timestamp: iso(T0 - 5000), message: { content: 'old essay request' } }] });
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
  assert.deepEqual(log.deliveries, [['q1', 'queued']]);
  assert.equal(channel.tracking, true);
  clock.t += 20000;
  await channel.poll();
  assert.deepEqual(log.deliveries, [['q1', 'queued']]);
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

test('nothing is written for empty text, over-long text, a blocked command or a command that is not in the session list', async () => {
  const { channel, log } = setup();
  assert.deepEqual(await channel.send(SID, ' \n\u0001'), { status: 'refused', reason: 'empty' });
  assert.deepEqual(await channel.send(SID, 'a'.repeat(102401)), { status: 'refused', reason: 'tooLong' });
  for (const text of ['/exit', '/quit', '/clear', '/stop', '/fork']) assert.deepEqual(await channel.send(SID, text), { status: 'refused', reason: 'blocked' }, text);
  assert.deepEqual(await channel.send(SID, '/access'), { status: 'refused', reason: 'unknown' });
  assert.equal(log.writes.length, 0);
  assert.equal(log.opened.length, 0);
  channel.dispose();
});

test('a message of exactly 102,400 bytes is written; 102,401 is not', async () => {
  const { channel, log } = setup();
  assert.equal((await channel.send(SID, 'a'.repeat(102400))).status, 'sent');
  assert.equal(log.writes.length, 1);
  assert.equal((await channel.send(SID, 'a'.repeat(102401))).status, 'refused');
  assert.equal(log.writes.length, 1);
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

test('Stop works even when a send is still in flight (it does not wait behind the write chain)', async () => {
  const { channel, log, world } = setup({ state: 'working' });
  world.onEsc = () => { world.row.state = 'done'; };
  const pending = channel.send(SID, 'later');
  assert.equal(await channel.stop(SID), 'stopped');
  await pending;
  assert.ok(log.writes.includes(ESC));
  channel.dispose();
});

test('mode: Shift+Tab once per step along the given order from the mode the transcript last showed; the result is sent, never set', async () => {
  const modes = ['default', 'acceptEdits', 'plan', 'auto'];
  const { channel, log } = setup({ records: [{ type: 'permission-mode', permissionMode: 'default' }] });
  assert.deepEqual(await channel.setMode(SID, 'plan', modes), { status: 'sent', steps: 2 });
  assert.equal(log.writes.filter((w) => w === frames.KEYS.cycleMode).length, 2);
  assert.ok(log.at[1] - log.at[0] >= 250, 'each press is drawn before the next');
  assert.deepEqual(await channel.setMode(SID, 'default', modes), { status: 'sent', steps: 0 });
  assert.equal(log.writes.length, 2, 'already there: no key');
  assert.deepEqual(await channel.setMode(SID, 'bypassPermissions', modes), { status: 'refused', reason: 'mode' });
  assert.deepEqual(await channel.setMode(SID, 'plan', undefined), { status: 'refused', reason: 'mode' });
  channel.dispose();
});

test('mode: the last prompt\'s mode counts (the transcript shows the mode on every prompt); wrapping goes around the order; an unknown mode is one press', async () => {
  const modes = ['default', 'acceptEdits', 'plan', 'auto'];
  const a = setup({ records: [{ type: 'user', timestamp: iso(T0 - 1000), permissionMode: 'auto', message: { content: 'hi' } }, { type: 'assistant', timestamp: iso(T0 - 500), message: { model: 'm' } }] });
  assert.deepEqual(await a.channel.setMode(SID, 'acceptEdits', modes), { status: 'sent', steps: 2 });
  a.channel.dispose();
  const b = setup();
  assert.deepEqual(await b.channel.setMode(SID, 'plan', modes), { status: 'sent', steps: 1 });
  b.channel.dispose();
  const c = setup();
  c.world.row = undefined;
  assert.deepEqual(await c.channel.setMode(SID, 'plan', modes), { status: 'noLive' });
  c.channel.dispose();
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
  assert.equal(log.hidden, 1);
  channel.dispose();
});

test('a command that opens a dialog reveals the terminal, waits until the dialog closes, then hides it and reports return (DV-3)', async () => {
  const { channel, log, world } = setup();
  world.dialogOnPaste = true;
  world.closeDialogAfterPolls = 30;
  const result = await channel.send(SID, '/status');
  assert.equal(result.status, 'sent');
  assert.equal(result.step, 'terminal');
  assert.deepEqual(log.steps, ['shown', 'returned']);
  assert.equal(log.shown, 1);
  assert.equal(log.hidden, 1);
  assert.deepEqual(log.writes, [paste('/status')]);
  channel.dispose();
});

test('the terminal step is bounded: the terminal is hidden again after at most 10 minutes', async () => {
  const { channel, log, world, clock } = setup();
  world.dialogOnPaste = true;
  const start = clock.t;
  await channel.send(SID, '/status');
  assert.equal(log.hidden, 1);
  assert.ok(clock.t - start <= STEP_MAX_MS + 10000);
  channel.dispose();
});

test('a command that opens no dialog does not reveal anything', async () => {
  const { channel, log } = setup();
  const result = await channel.send(SID, '/context');
  assert.equal(result.status, 'sent');
  assert.equal(log.shown, 0);
  channel.dispose();
});

test('Familiar cannot be made to write a key that detaches or ends the session', async () => {
  const { channel, terminal } = setup();
  const entry = { terminal };
  for (const bytes of ['/exit\r', '/quit', '\u0003', '\u0004', '\u001a', '\u001b[D', '2', `${ESC}[200~x\u0003${ESC}[201~${CR}`]) assert.throws(() => channel.write(entry, bytes), /not a known frame/, JSON.stringify(bytes));
  channel.dispose();
});

test('R1: the terminal is disposed after the session has been idle, but not while the agent works', async () => {
  const { channel, log, world, timers } = setup();
  await channel.send(SID, 'hi');
  assert.equal(timers.handles.size, 1);
  const [[, idle]] = [...timers.handles.entries()];
  assert.equal(idle.ms, IDLE_MS);
  world.row.state = 'working';
  idle.fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(log.disposed, 0);
  assert.equal(timers.handles.size, 1);
  world.row.state = 'done';
  [...timers.handles.values()][0].fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(log.disposed, 1);
  await channel.send(SID, 'again');
  assert.equal(log.opened.length, 2);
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

test('dispose ends sleeps and idle timers and disposes terminals; nothing is written afterwards', async () => {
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
