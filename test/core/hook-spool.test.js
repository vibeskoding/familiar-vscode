'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const hook = require('../../src/core/hook-protocol');
const { HookSpool, ensureFolder, STALE_MS } = require('../../src/core/hook-spool');

const started = [];
test.after(() => {
  for (const spool of started) spool.stop();
  h.cleanup();
});

const SID = '11111111-1111-4111-8111-111111111111';
const ID = (n) => `17660000000000${String(n).padStart(6, '0')}-${1000 + n}`;
const body = (extra = {}) => JSON.stringify({ session_id: SID, cwd: path.resolve('/w/p'), tool_name: 'Bash', tool_input: { command: 'ls' }, ...extra });
const ALLOW = hook.buildDecision('permission', { toolName: 'Bash', toolInput: {} }, { choice: 'once' });
const eventLine = (o) => `${JSON.stringify({ v: 1, t: 1766000000000000000, id: '-', pid: 1, ev: 'PostToolUse', what: 'state', ...o })}\n`;

/** A started spool that records what it reports; no timers fire on their own (`scanMs` and `renewMs` are huge). */
async function open(options = {}) {
  const dir = path.join(h.tempDir('test-spool-'), 'spool');
  const seen = { requests: [], resolved: [], events: [] };
  const spool = new HookSpool(dir, {
    onRequest: (r) => seen.requests.push(r), onResolved: (id) => seen.resolved.push(id), onEvent: (e) => seen.events.push(e),
    scanMs: 3600000, renewMs: 3600000, ...options,
  });
  await spool.start();
  started.push(spool);
  return { dir, spool, seen, paths: spool.paths };
}

test('start: makes the folders with mode 0700 and writes a fresh lease; stop takes the lease away', async () => {
  const { dir, spool, paths } = await open({ leaseSeconds: 15, now: () => 1766000000000 });
  for (const sub of ['', 'req', 'dec', 'cancel']) assert.ok(fs.statSync(path.join(dir, sub)).isDirectory());
  if (process.platform !== 'win32') assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.readFileSync(paths.lease, 'utf8').trim(), String(1766000000 + 15));
  await spool.stop();
  assert.equal(fs.existsSync(paths.lease), false);
  await spool.stop();
});

test('ensureFolder: refuses a link, a file, and (where users exist) a folder that is open to others after one tightening', { skip: process.platform === 'win32' }, async () => {
  const base = h.tempDir('test-spool-');
  const real = path.join(base, 'real');
  fs.mkdirSync(real, { mode: 0o700 });
  fs.symlinkSync(real, path.join(base, 'link'));
  await assert.rejects(ensureFolder(path.join(base, 'link')), /not a real folder/);
  fs.writeFileSync(path.join(base, 'file'), '');
  await assert.rejects(ensureFolder(path.join(base, 'file')));
  const open777 = path.join(base, 'open');
  fs.mkdirSync(open777);
  fs.chmodSync(open777, 0o777);
  await ensureFolder(open777);
  assert.equal(fs.statSync(open777).mode & 0o777, 0o700, 'tightened');
  // A folder that cannot be tightened (a fake fs that ignores chmod) is refused.
  const stuck = { ...fs.promises, chmod: async () => {} };
  const loose = path.join(base, 'loose');
  fs.mkdirSync(loose);
  fs.chmodSync(loose, 0o755);
  await assert.rejects(ensureFolder(loose, stuck), /open to other users/);
});

test('ensureFolder: a folder owned by someone else is refused', { skip: process.platform === 'win32' }, async () => {
  const dir = h.tempDir('test-spool-');
  const foreign = { ...fs.promises, lstat: async (file) => { const st = await fs.promises.lstat(file); return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { uid: process.getuid() + 1 }); } };
  await assert.rejects(ensureFolder(dir, foreign), /not owned/);
});

test('scan: a request is reported once, as a clean request; its removal is reported once', async () => {
  const { spool, seen, paths } = await open();
  fs.writeFileSync(paths.req(ID(1)), body());
  fs.writeFileSync(path.join(paths.reqDir, `.${ID(2)}.tmp`), body());
  fs.writeFileSync(path.join(paths.reqDir, 'notes.txt'), 'x');
  await spool.scan();
  await spool.scan();
  assert.equal(seen.requests.length, 1, 'a temporary file and a stray file are not requests');
  assert.equal(seen.requests[0].id, ID(1));
  assert.equal(seen.requests[0].request.toolName, 'Bash');
  fs.unlinkSync(paths.req(ID(1)));
  await spool.scan();
  await spool.scan();
  assert.deepEqual(seen.resolved, [ID(1)]);
});

test('scan: a request that is too large, malformed, or not a regular file is reported as invalid, never parsed into a card', async () => {
  const { spool, seen, paths } = await open();
  fs.writeFileSync(paths.req(ID(1)), 'x'.repeat(hook.LIMITS.REQUEST_BYTES + 1));
  fs.writeFileSync(paths.req(ID(2)), '{not json');
  fs.writeFileSync(paths.req(ID(3)), body({ session_id: 'nope' }));
  fs.mkdirSync(paths.req(ID(4)));
  await spool.scan();
  const byId = Object.fromEntries(seen.requests.map((r) => [r.id, r.invalid]));
  assert.deepEqual(byId, { [ID(1)]: 'size', [ID(2)]: 'json', [ID(3)]: 'session', [ID(4)]: 'shape' });
  assert.ok(seen.requests.every((r) => !r.request));
});

test('scan: a request file that is a link is not followed', { skip: process.platform === 'win32' }, async () => {
  const { spool, seen, paths } = await open();
  const outside = path.join(h.tempDir('test-spool-'), 'secret.json');
  fs.writeFileSync(outside, body());
  fs.symlinkSync(outside, paths.req(ID(1)));
  await spool.scan();
  assert.deepEqual(seen.requests.map((r) => r.invalid), ['shape']);
});

test('scan: a flood of request files is cut at MAX_REQUESTS', async () => {
  const { spool, seen, paths } = await open();
  for (let i = 0; i < hook.LIMITS.MAX_REQUESTS + 25; i += 1) fs.writeFileSync(paths.req(ID(i)), body());
  await spool.scan();
  assert.equal(seen.requests.length, hook.LIMITS.MAX_REQUESTS);
});

test('events: complete lines are read once, a torn last line waits for its end, multi-byte text keeps the offset right', async () => {
  const { spool, seen, paths } = await open();
  fs.appendFileSync(paths.events, eventLine({ tool: 'Bäsh' }) + eventLine({ tool: 'Write' }).slice(0, 30));
  await spool.scan();
  assert.deepEqual(seen.events.map((e) => e.tool), ['Bäsh']);
  fs.appendFileSync(paths.events, eventLine({ tool: 'Write' }).slice(30) + eventLine({ tool: 'Edit' }));
  await spool.scan();
  await spool.scan();
  assert.deepEqual(seen.events.map((e) => e.tool), ['Bäsh', 'Write', 'Edit']);
});

test('events: history before start is ignored; garbage lines are skipped; a truncated file is read again from its start', async () => {
  const dir = path.join(h.tempDir('test-spool-'), 'spool');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), eventLine({ tool: 'Old' }));
  const seen = [];
  const spool = new HookSpool(dir, { onEvent: (e) => seen.push(e), scanMs: 3600000, renewMs: 3600000 });
  await spool.start();
  fs.appendFileSync(spool.paths.events, `garbage\n${eventLine({ ev: 'Evil' })}${eventLine({ tool: 'New' })}`);
  await spool.scan();
  assert.deepEqual(seen.map((e) => e.tool), ['New']);
  fs.writeFileSync(spool.paths.events, eventLine({ tool: 'Rotated' }));
  await spool.scan();
  assert.deepEqual(seen.map((e) => e.tool), ['New', 'Rotated']);
  await spool.stop();
});

test('events: one scan pass reads at most EVENTS_SCAN_BYTES, the rest comes with the next', async () => {
  // No watcher: a change event would owe a second pass to the same scan() call and hide the bound being tested.
  const { spool, seen, paths } = await open({ watchFs: { watch() { throw new Error('no watcher'); } } });
  const line = eventLine({ tool: 'Bash' });
  const count = Math.ceil((hook.LIMITS.EVENTS_SCAN_BYTES * 1.5) / line.length);
  fs.appendFileSync(paths.events, line.repeat(count));
  await spool.scan();
  const first = seen.events.length;
  assert.ok(first > 0 && first < count, `${first} of ${count}`);
  await spool.scan();
  await spool.scan();
  assert.equal(seen.events.length, count);
});

test('answer: the first writer wins, the second is told it lost, and the file holds the first decision', async () => {
  const { spool, paths } = await open();
  const other = new HookSpool(path.dirname(paths.lease));
  const DENY = hook.buildDecision('permission', { toolName: 'Bash', toolInput: {} }, { choice: 'no' });
  assert.equal(await spool.answer(ID(1), ALLOW), 'written');
  assert.equal(await other.answer(ID(1), DENY), 'lost');
  assert.equal(fs.readFileSync(paths.dec(ID(1)), 'utf8'), ALLOW);
  assert.ok(spool.wrote(ID(1)) && !other.wrote(ID(1)));
  assert.deepEqual(fs.readdirSync(paths.decDir), [ID(1)], 'no temporary file is left');
});

test('answer: many writers at once, exactly one wins', async () => {
  const { paths } = await open();
  const writers = Array.from({ length: 12 }, () => new HookSpool(path.dirname(paths.lease)));
  const results = await Promise.all(writers.map(async (w) => w.answer(ID(7), ALLOW)));
  assert.equal(results.filter((r) => r === 'written').length, 1);
  assert.equal(results.filter((r) => r === 'lost').length, 11);
});

test('answer: refuses what is not a decision or not a card id, and writes nothing', async () => {
  const { spool, paths } = await open();
  await assert.rejects(spool.answer(ID(1), 'rm -rf /'), /not a valid decision/);
  await assert.rejects(spool.answer('../lease', ALLOW), /not a card id/);
  assert.deepEqual(fs.readdirSync(paths.decDir), []);
});

test('cancel: writes the cancel file for that request only', async () => {
  const { spool, paths } = await open();
  await spool.cancel(ID(1));
  assert.deepEqual(fs.readdirSync(paths.cancelDir), [ID(1)]);
  await assert.rejects(spool.cancel('../x'), /not a card id/);
});

test('start sweeps files of a crashed run, and only the old ones', async () => {
  const dir = path.join(h.tempDir('test-spool-'), 'spool');
  for (const sub of ['req', 'dec', 'cancel']) fs.mkdirSync(path.join(dir, sub), { recursive: true, mode: 0o700 });
  const old = path.join(dir, 'dec', ID(1));
  const fresh = path.join(dir, 'dec', ID(2));
  fs.writeFileSync(old, ALLOW);
  fs.writeFileSync(fresh, ALLOW);
  const past = (Date.now() - STALE_MS - 60000) / 1000;
  fs.utimesSync(old, past, past);
  const swept = new HookSpool(dir, { scanMs: 3600000, renewMs: 3600000 });
  await swept.start();
  started.push(swept);
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(fresh), true);
});

test('timers: the scan timer finds a request on its own and the lease is renewed; stop closes everything', async () => {
  const dir = path.join(h.tempDir('test-spool-'), 'spool');
  const seen = [];
  const spool = new HookSpool(dir, { onRequest: (r) => seen.push(r), scanMs: 20, renewMs: 20 });
  await spool.start();
  const first = fs.readFileSync(spool.paths.lease, 'utf8');
  fs.writeFileSync(spool.paths.req(ID(1)), body());
  const end = Date.now() + 3000;
  while (!seen.length && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  assert.equal(seen.length, 1);
  assert.ok(Number(fs.readFileSync(spool.paths.lease, 'utf8')) >= Number(first));
  await spool.stop();
  fs.writeFileSync(spool.paths.req(ID(2)), body());
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(seen.length, 1, 'nothing is reported after stop');
  assert.equal(spool.timers.length + spool.watchers.length, 0);
});

test('a folder that is not safe is not started: no lease is written', { skip: process.platform === 'win32' }, async () => {
  const base = h.tempDir('test-spool-');
  const real = path.join(base, 'real');
  fs.mkdirSync(real, { mode: 0o700 });
  fs.symlinkSync(real, path.join(base, 'link'));
  const spool = new HookSpool(path.join(base, 'link'));
  await assert.rejects(spool.start());
  assert.equal(fs.existsSync(path.join(real, 'lease')), false);
});

test('scan never overlaps itself: calls during a running scan share it and owe one more pass, so a request written meanwhile is seen', async () => {
  const { spool, seen, paths } = await open({ watchFs: { watch() { throw new Error('no watcher'); } } });
  let running = 0;
  let peak = 0;
  const original = spool.scanRequests.bind(spool);
  spool.scanRequests = async () => { running += 1; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 15)); await original(); running -= 1; };
  const first = spool.scan();
  const second = spool.scan();
  assert.equal(first, second, 'one shared promise');
  fs.writeFileSync(paths.req(ID(1)), body());
  const third = spool.scan();
  await Promise.all([first, second, third]);
  assert.equal(peak, 1, 'never two scans at once');
  assert.equal(seen.requests.length, 1, 'the request written during the scan was seen by the owed pass');
});

test('a failing disk never rejects out of a timer: a scan that fails is retried by the next tick', async () => {
  const flaky = { ...fs.promises, readdir: async (...args) => { if (flaky.fail) throw new Error('disk gone'); return fs.promises.readdir(...args); }, fail: false };
  const dir = path.join(h.tempDir('test-spool-'), 'spool');
  const seen = [];
  const spool = new HookSpool(dir, { fs: flaky, onRequest: (r) => seen.push(r), scanMs: 15, renewMs: 3600000 });
  await spool.start();
  started.push(spool);
  flaky.fail = true;
  fs.writeFileSync(spool.paths.req(ID(1)), body());
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(seen.length, 0);
  flaky.fail = false;
  const end = Date.now() + 3000;
  while (!seen.length && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  assert.equal(seen.length, 1);
});
