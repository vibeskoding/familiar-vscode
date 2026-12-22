'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const hook = require('../../src/core/hook-protocol');
const { HookSpool, ensureFolder, STALE_MS } = require('../../src/core/hook-spool');
const spoolAuth = require('../../src/core/spool-auth');

const KEYS = spoolAuth.generateKeys();
const SIGNER = spoolAuth.signerOf(KEYS);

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
function open(options = {}) {
  const dir = path.join(h.tempDir('test-spool-'), 'spool');
  const seen = { requests: [], resolved: [], events: [] };
  const spool = new HookSpool(dir, {
    onRequest: (r) => seen.requests.push(r), onResolved: (id) => seen.resolved.push(id), onEvent: (e) => seen.events.push(e),
    signer: SIGNER, scanMs: 3600000, renewMs: 3600000, ...options,
  });
  spool.start();
  started.push(spool);
  return { dir, spool, seen, paths: spool.paths };
}

test('start: makes the folders with mode 0700 and writes this window\'s lease; stop ends it now and keeps the file as the time of stopping', () => {
  let clock = 1766000000000;
  const { dir, spool, paths } = open({ leaseSeconds: 15, windowId: 'win1', now: () => clock });
  for (const sub of ['', 'req', 'dec', 'cancel', 'lease']) assert.ok(fs.statSync(path.join(dir, sub)).isDirectory());
  if (process.platform !== 'win32') assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(paths.leaseFile, path.join(dir, 'lease', 'win1'));
  assert.equal(fs.readFileSync(paths.leaseFile, 'utf8').trim(), String(1766000000 + 15));
  clock += 4000;
  spool.stop();
  assert.equal(fs.readFileSync(paths.leaseFile, 'utf8').trim(), String(1766000004), 'the lease ends when the window stopped, so a hook sees a window that listened a moment ago');
  spool.stop();
});

test('two windows have two lease files in one spool; a window id that could leave the folder is refused', () => {
  const dir = path.join(h.tempDir('test-spool-'), 'spool');
  const a = new HookSpool(dir, { windowId: 'a', scanMs: 3600000, renewMs: 3600000 });
  const b = new HookSpool(dir, { windowId: 'b', scanMs: 3600000, renewMs: 3600000 });
  a.start();
  b.start();
  started.push(a, b);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'lease')).sort(), ['a', 'b']);
  for (const windowId of ['', '../x', 'a/b', 'a.b', 'x'.repeat(65)]) assert.throws(() => new HookSpool(dir, { windowId }), /window id/, windowId);
});

test('ensureFolder: refuses a link, a file, and (where users exist) a folder that is open to others after one tightening', { skip: process.platform === 'win32' }, () => {
  const base = h.tempDir('test-spool-');
  const real = path.join(base, 'real');
  fs.mkdirSync(real, { mode: 0o700 });
  fs.symlinkSync(real, path.join(base, 'link'));
  assert.throws(() => ensureFolder(path.join(base, 'link')), /not a real folder/);
  fs.writeFileSync(path.join(base, 'file'), '');
  assert.throws(() => ensureFolder(path.join(base, 'file')));
  const open777 = path.join(base, 'open');
  fs.mkdirSync(open777);
  fs.chmodSync(open777, 0o777);
  ensureFolder(open777);
  assert.equal(fs.statSync(open777).mode & 0o777, 0o700, 'tightened');
  // A folder that cannot be tightened (a fake fs that ignores chmod) is refused.
  const stuck = { ...fs, chmodSync: () => {} };
  const loose = path.join(base, 'loose');
  fs.mkdirSync(loose);
  fs.chmodSync(loose, 0o755);
  assert.throws(() => ensureFolder(loose, stuck), /open to other users/);
});

test('ensureFolder: a folder owned by someone else is refused', { skip: process.platform === 'win32' }, () => {
  const dir = h.tempDir('test-spool-');
  const realLstat = fs.lstatSync;
  const foreign = { ...fs, lstatSync: (file) => Object.assign(Object.create(Object.getPrototypeOf(realLstat(file))), realLstat(file), { uid: process.getuid() + 1 }) };
  assert.throws(() => ensureFolder(dir, foreign), /not owned/);
});

test('scan: a request is reported once, as a clean request; its removal is reported once', () => {
  const { spool, seen, paths } = open();
  fs.writeFileSync(paths.req(ID(1)), body());
  fs.writeFileSync(path.join(paths.reqDir, `.${ID(2)}.tmp`), body());
  fs.writeFileSync(path.join(paths.reqDir, 'notes.txt'), 'x');
  spool.scan();
  spool.scan();
  assert.equal(seen.requests.length, 1, 'a temporary file and a stray file are not requests');
  assert.equal(seen.requests[0].id, ID(1));
  assert.equal(seen.requests[0].request.toolName, 'Bash');
  fs.unlinkSync(paths.req(ID(1)));
  spool.scan();
  spool.scan();
  assert.deepEqual(seen.resolved, [ID(1)]);
});

test('scan: a request that is too large, malformed, or not a regular file is reported as invalid, never parsed into a card', () => {
  const { spool, seen, paths } = open();
  fs.writeFileSync(paths.req(ID(1)), 'x'.repeat(hook.LIMITS.REQUEST_BYTES + 1));
  fs.writeFileSync(paths.req(ID(2)), '{not json');
  fs.writeFileSync(paths.req(ID(3)), body({ session_id: 'nope' }));
  fs.mkdirSync(paths.req(ID(4)));
  spool.scan();
  const byId = Object.fromEntries(seen.requests.map((r) => [r.id, r.invalid]));
  assert.deepEqual(byId, { [ID(1)]: 'size', [ID(2)]: 'json', [ID(3)]: 'session', [ID(4)]: 'shape' });
  assert.ok(seen.requests.every((r) => !r.request));
});

test('scan: a request file that is a link is not followed', { skip: process.platform === 'win32' }, () => {
  const { spool, seen, paths } = open();
  const outside = path.join(h.tempDir('test-spool-'), 'secret.json');
  fs.writeFileSync(outside, body());
  fs.symlinkSync(outside, paths.req(ID(1)));
  spool.scan();
  assert.deepEqual(seen.requests.map((r) => r.invalid), ['shape']);
});

test('scan: a flood of request files is cut at MAX_REQUESTS', () => {
  const { spool, seen, paths } = open();
  for (let i = 0; i < hook.LIMITS.MAX_REQUESTS + 25; i += 1) fs.writeFileSync(paths.req(ID(i)), body());
  spool.scan();
  assert.equal(seen.requests.length, hook.LIMITS.MAX_REQUESTS);
});

test('events: complete lines are read once, a torn last line waits for its end, multi-byte text keeps the offset right', () => {
  const { spool, seen, paths } = open();
  fs.appendFileSync(paths.events, eventLine({ tool: 'Bäsh' }) + eventLine({ tool: 'Write' }).slice(0, 30));
  spool.scan();
  assert.deepEqual(seen.events.map((e) => e.tool), ['Bäsh']);
  fs.appendFileSync(paths.events, eventLine({ tool: 'Write' }).slice(30) + eventLine({ tool: 'Edit' }));
  spool.scan();
  spool.scan();
  assert.deepEqual(seen.events.map((e) => e.tool), ['Bäsh', 'Write', 'Edit']);
});

test('events: history before start is ignored; garbage lines are skipped; a truncated file is read again from its start', () => {
  const dir = path.join(h.tempDir('test-spool-'), 'spool');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), eventLine({ tool: 'Old' }));
  const seen = [];
  const spool = new HookSpool(dir, { onEvent: (e) => seen.push(e), scanMs: 3600000, renewMs: 3600000 });
  spool.start();
  fs.appendFileSync(spool.paths.events, `garbage\n${eventLine({ ev: 'Evil' })}${eventLine({ tool: 'New' })}`);
  spool.scan();
  assert.deepEqual(seen.map((e) => e.tool), ['New']);
  fs.writeFileSync(spool.paths.events, eventLine({ tool: 'Rotated' }));
  spool.scan();
  assert.deepEqual(seen.map((e) => e.tool), ['New', 'Rotated']);
  spool.stop();
});

test('events: one scan reads at most EVENTS_SCAN_BYTES, the rest comes with the next', () => {
  const { spool, seen, paths } = open();
  const line = eventLine({ tool: 'Bash' });
  const count = Math.ceil((hook.LIMITS.EVENTS_SCAN_BYTES * 1.5) / line.length);
  fs.appendFileSync(paths.events, line.repeat(count));
  spool.scan();
  const first = seen.events.length;
  assert.ok(first > 0 && first < count, `${first} of ${count}`);
  spool.scan();
  spool.scan();
  assert.equal(seen.events.length, count);
});

test('answer: the first writer wins, the second is told it lost, and the file holds the first decision', () => {
  const { spool, paths } = open();
  const other = new HookSpool(paths.dir, { signer: SIGNER, windowId: 'other' });
  const DENY = hook.buildDecision('permission', { toolName: 'Bash', toolInput: {} }, { choice: 'no' });
  assert.equal(spool.answer(ID(1), ALLOW), 'written');
  assert.equal(other.answer(ID(1), DENY), 'lost');
  const written = spoolAuth.decodeDecisionFile(fs.readFileSync(paths.dec(ID(1)), 'utf8'));
  assert.equal(written.text, ALLOW, 'the file holds the first decision');
  assert.ok(spoolAuth.verify(KEYS.publicKey, ID(1), written.text, written.signature), 'signed for exactly this request');
  assert.equal(spoolAuth.verify(KEYS.publicKey, ID(2), written.text, written.signature), false, 'not valid for another request');
  assert.ok(spool.wrote(ID(1)) && !other.wrote(ID(1)));
  assert.deepEqual(fs.readdirSync(paths.decDir), [ID(1)], 'no temporary file is left');
});

test('answer: many writers at once, exactly one wins', async () => {
  const { paths } = open();
  const writers = Array.from({ length: 12 }, (_, i) => new HookSpool(paths.dir, { signer: SIGNER, windowId: `w${i}` }));
  const results = await Promise.all(writers.map(async (w) => w.answer(ID(7), ALLOW)));
  assert.equal(results.filter((r) => r === 'written').length, 1);
  assert.equal(results.filter((r) => r === 'lost').length, 11);
});

test('answer: refuses what is not a decision or not a card id, and writes nothing', () => {
  const { spool, paths } = open();
  assert.throws(() => spool.answer(ID(1), 'rm -rf /'), /not a valid decision/);
  assert.throws(() => spool.answer('../lease', ALLOW), /not a card id/);
  assert.deepEqual(fs.readdirSync(paths.decDir), []);
  const unsigned = new HookSpool(paths.dir);
  assert.throws(() => unsigned.answer(ID(1), ALLOW), /no signing key/, 'a spool with no key writes no decision the hook could print');
  assert.deepEqual(fs.readdirSync(paths.decDir), []);
});

test('cancel: writes the cancel file for that request only', () => {
  const { spool, paths } = open();
  spool.cancel(ID(1));
  assert.deepEqual(fs.readdirSync(paths.cancelDir), [ID(1)]);
  assert.throws(() => spool.cancel('../x'), /not a card id/);
});

test('start sweeps files of a crashed run, and only the old ones', () => {
  const dir = path.join(h.tempDir('test-spool-'), 'spool');
  for (const sub of ['req', 'dec', 'cancel', 'lease']) fs.mkdirSync(path.join(dir, sub), { recursive: true, mode: 0o700 });
  const old = path.join(dir, 'dec', ID(1));
  const fresh = path.join(dir, 'dec', ID(2));
  fs.writeFileSync(old, ALLOW);
  fs.writeFileSync(fresh, ALLOW);
  const staleLease = path.join(dir, 'lease', 'gone');
  fs.writeFileSync(staleLease, '1\n');
  const past = (Date.now() - STALE_MS - 60000) / 1000;
  fs.utimesSync(old, past, past);
  fs.utimesSync(staleLease, past, past);
  const swept = new HookSpool(dir, { scanMs: 3600000, renewMs: 3600000 });
  swept.start();
  started.push(swept);
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(staleLease), false, 'the lease of a window that crashed long ago is removed');
  assert.equal(fs.existsSync(fresh), true);
});

test('timers: the scan timer finds a request on its own and the lease is renewed; stop closes everything', async () => {
  const dir = path.join(h.tempDir('test-spool-'), 'spool');
  const seen = [];
  const spool = new HookSpool(dir, { onRequest: (r) => seen.push(r), scanMs: 20, renewMs: 20 });
  spool.start();
  const first = fs.readFileSync(spool.paths.leaseFile, 'utf8');
  fs.writeFileSync(spool.paths.req(ID(1)), body());
  const end = Date.now() + 3000;
  while (!seen.length && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  assert.equal(seen.length, 1);
  assert.ok(Number(fs.readFileSync(spool.paths.leaseFile, 'utf8')) >= Number(first));
  spool.stop();
  fs.writeFileSync(spool.paths.req(ID(2)), body());
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(seen.length, 1, 'nothing is reported after stop');
  assert.equal(spool.timers.length + spool.watchers.length, 0);
});

test('a folder that is not safe is not started: no lease is written', { skip: process.platform === 'win32' }, () => {
  const base = h.tempDir('test-spool-');
  const real = path.join(base, 'real');
  fs.mkdirSync(real, { mode: 0o700 });
  fs.symlinkSync(real, path.join(base, 'link'));
  const spool = new HookSpool(path.join(base, 'link'));
  assert.throws(() => spool.start());
  assert.deepEqual(fs.readdirSync(real), []);
});
