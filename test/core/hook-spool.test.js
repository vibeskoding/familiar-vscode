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
test.after(async () => {
  for (const spool of started) await spool.stop();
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
    signer: SIGNER, scanMs: 3600000, renewMs: 3600000, ...options,
  });
  await await spool.start();
  started.push(spool);
  return { dir, spool, seen, paths: spool.paths };
}

test('start: makes the folders with mode 0700 and writes this window\'s lease; stop ends it now and keeps the file as the time of stopping', async () => {
  let clock = 1766000000000;
  const { dir, spool, paths } = await open({ leaseSeconds: 15, windowId: 'win1', now: () => clock });
  for (const sub of ['', 'req', 'dec', 'cancel', 'lease']) assert.ok(fs.statSync(path.join(dir, sub)).isDirectory());
  if (process.platform !== 'win32') assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(paths.leaseFile, path.join(dir, 'lease', 'win1'));
  assert.equal(fs.readFileSync(paths.leaseFile, 'utf8').trim(), String(1766000000 + 15));
  clock += 4000;
  await spool.stop();
  assert.equal(fs.readFileSync(paths.leaseFile, 'utf8').trim(), String(1766000004), 'the lease ends when the window stopped, so a hook sees a window that listened a moment ago');
  await spool.stop();
});

test('two windows have two lease files in one spool; a window id that could leave the folder is refused', async () => {
  const dir = path.join(h.tempDir('test-spool-'), 'spool');
  const a = new HookSpool(dir, { windowId: 'a', scanMs: 3600000, renewMs: 3600000 });
  const b = new HookSpool(dir, { windowId: 'b', scanMs: 3600000, renewMs: 3600000 });
  await a.start();
  await b.start();
  started.push(a, b);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'lease')).sort(), ['a', 'b']);
  for (const windowId of ['', '../x', 'a/b', 'a.b', 'x'.repeat(65)]) assert.throws(() => new HookSpool(dir, { windowId }), /window id/, windowId);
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
  const stuck = { ...fs, promises: { ...fs.promises, chmod: async () => {} } };
  const loose = path.join(base, 'loose');
  fs.mkdirSync(loose);
  fs.chmodSync(loose, 0o755);
  await assert.rejects(ensureFolder(loose, stuck), /open to other users/);
});

test('ensureFolder: a folder owned by someone else is refused', { skip: process.platform === 'win32' }, async () => {
  const dir = h.tempDir('test-spool-');
  const realLstat = fs.promises.lstat;
  const foreign = { ...fs, promises: { ...fs.promises, lstat: async (file) => Object.assign(Object.create(Object.getPrototypeOf(await realLstat(file))), await realLstat(file), { uid: process.getuid() + 1 }) } };
  await assert.rejects(ensureFolder(dir, foreign), /not owned/);
});

test('scan: a request is reported once, as a clean request; its removal is reported once', async () => {
  const { spool, seen, paths } = await open();
  fs.writeFileSync(paths.req(ID(1)), body(), { mode: 0o600 });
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
  fs.writeFileSync(paths.req(ID(1)), 'x'.repeat(hook.LIMITS.REQUEST_BYTES + 1), { mode: 0o600 });
  fs.writeFileSync(paths.req(ID(2)), '{not json', { mode: 0o600 });
  fs.writeFileSync(paths.req(ID(3)), body({ session_id: 'nope' }), { mode: 0o600 });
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

test('scan: a flood of junk files does not hide a real request, and no valid request is ever dropped (F-6)', async () => {
  const { spool, seen, paths } = await open();
  for (let i = 0; i < 500; i += 1) fs.writeFileSync(paths.req(ID(1000 + i)), '{junk', { mode: 0o600 });
  for (let i = 0; i < 300; i += 1) fs.writeFileSync(path.join(paths.reqDir, `junk-${i}.json`), 'x', { mode: 0o600 });
  for (let i = 0; i < 250; i += 1) fs.writeFileSync(paths.req(ID(i)), body(), { mode: 0o600 });
  await spool.scan();
  assert.equal(seen.requests.filter((r) => r.request).length, 250, 'every valid request is reported');
  assert.equal(seen.requests.filter((r) => r.invalid).length, 500, 'each junk request is reported once as invalid, so the host cancels its wait');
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

test('events: one scan reads at most EVENTS_SCAN_BYTES, the rest comes with the next', async () => {
  const { spool, seen, paths } = await open({ fs: { ...fs, watch() { throw new Error('no watcher: only the scans of this test read'); } } });
  await spool.scan();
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

/** A request file as the hook writes it (mode 0600), read by the spool; resolves what the spool reported for it. */
async function shown(spool, paths, seen, id, text = body()) {
  fs.writeFileSync(paths.req(id), text, { mode: 0o600 });
  await spool.scan();
  return seen.requests.find((r) => r.id === id);
}

test('answer: the first writer wins, the second is told it lost, and the file holds the first decision, signed for exactly the request that was shown', async () => {
  const { spool, paths, seen } = await open();
  const other = new HookSpool(paths.dir, { signer: SIGNER, windowId: 'other' });
  const DENY = hook.buildDecision('permission', { toolName: 'Bash', toolInput: {} }, { choice: 'no' });
  const first = await shown(spool, paths, seen, ID(1));
  assert.equal(await spool.answer(ID(1), ALLOW, first.digest, first.stamp), 'written');
  assert.equal(await other.answer(ID(1), DENY, first.digest, first.stamp), 'lost');
  const written = spoolAuth.decodeDecisionFile(fs.readFileSync(paths.dec(ID(1)), 'utf8'));
  assert.equal(written.text, ALLOW, 'the file holds the first decision');
  assert.ok(spoolAuth.verify(KEYS.publicKey, ID(1), first.digest, written.text, written.signature), 'signed for exactly this request and its bytes');
  assert.equal(spoolAuth.verify(KEYS.publicKey, ID(2), first.digest, written.text, written.signature), false, 'not valid for another request id');
  assert.equal(spoolAuth.verify(KEYS.publicKey, ID(1), spoolAuth.digestOf(Buffer.from(body({ tool_input: { command: 'rm -rf /' } }))), written.text, written.signature), false, 'not valid for other request bytes (a replay on a request with the same id)');
  assert.ok(spool.wrote(ID(1)) && !other.wrote(ID(1)));
  assert.deepEqual(fs.readdirSync(paths.decDir), [ID(1)], 'no temporary file is left');
});

test('withdraw: takes back a decision this spool wrote and nobody read; one already read stays read; another writer\'s is left alone', async () => {
  const { spool, paths, seen } = await open();
  const other = new HookSpool(paths.dir, { signer: SIGNER, windowId: 'other' });
  const first = await shown(spool, paths, seen, ID(1));
  assert.equal(await spool.answer(ID(1), ALLOW, first.digest, first.stamp), 'written');
  assert.equal(await other.withdraw(ID(1)), true);
  assert.equal(fs.existsSync(paths.dec(ID(1))), true, 'not the other window\'s to remove');
  assert.equal(await spool.withdraw(ID(1)), true);
  assert.deepEqual([fs.existsSync(paths.dec(ID(1))), spool.wrote(ID(1))], [false, false]);
  assert.equal(await spool.answer(ID(1), ALLOW, first.digest, first.stamp), 'written', 'it can be written anew');
  fs.unlinkSync(paths.dec(ID(1)));
  assert.equal(await spool.withdraw(ID(1)), false, 'the hook has it');
});

test('answer: many writers at once, exactly one wins', async () => {
  const { spool, paths, seen } = await open();
  const first = await shown(spool, paths, seen, ID(7));
  const writers = Array.from({ length: 12 }, (_, i) => new HookSpool(paths.dir, { signer: SIGNER, windowId: `w${i}` }));
  const results = await Promise.all(writers.map((w) => w.answer(ID(7), ALLOW, first.digest, first.stamp)));
  assert.equal(results.filter((r) => r === 'written').length, 1);
  assert.equal(results.filter((r) => r === 'lost').length, 11);
});

test('answer: refuses what is not a decision, a card id, or a spool with no key, and writes nothing', async () => {
  const { spool, paths, seen } = await open();
  const first = await shown(spool, paths, seen, ID(1));
  await assert.rejects(spool.answer(ID(1), 'rm -rf /', first.digest, first.stamp), /not a valid decision/);
  await assert.rejects(spool.answer('../lease', ALLOW, first.digest, first.stamp), /not a card id/);
  assert.deepEqual(fs.readdirSync(paths.decDir), []);
  const unsigned = new HookSpool(paths.dir);
  await assert.rejects(unsigned.answer(ID(1), ALLOW, first.digest, first.stamp), /no signing key/, 'a spool with no key writes no decision the hook could print');
  assert.deepEqual(fs.readdirSync(paths.decDir), []);
  await assert.rejects(spool.answer(ID(1), ALLOW, 'not a digest', first.stamp), /request digest/);
});

test('SECURITY: the digest is of the bytes that were parsed and shown (one read), so what is signed is what was displayed', async () => {
  const { spool, paths, seen } = await open();
  const text = body({ tool_input: { command: 'echo \u00e9\u202e' } });
  const first = await shown(spool, paths, seen, ID(1), text);
  assert.equal(first.digest, spoolAuth.digestOf(Buffer.from(text)));
  assert.equal(first.request.toolInput.command, 'echo \u00e9\u202e');
});

test('SECURITY: a request file swapped after the host read it is never answered: nothing is written and the call says CHANGED', async () => {
  for (const swap of [
    (file) => fs.writeFileSync(file, body({ tool_input: { command: 'rm -rf /' } }), { mode: 0o600 }),
    (file) => fs.writeFileSync(file, body().slice(0, 20), { mode: 0o600 }),
    (file) => { fs.unlinkSync(file); fs.writeFileSync(file, body(), { mode: 0o600 }); },
    (file) => fs.unlinkSync(file),
  ]) {
    const { spool, paths, seen } = await open();
    const first = await shown(spool, paths, seen, ID(1));
    await new Promise((resolve) => setTimeout(resolve, 15));
    swap(paths.req(ID(1)));
    await assert.rejects(spool.answer(ID(1), ALLOW, first.digest, first.stamp), (e) => e.code === 'CHANGED');
    assert.deepEqual(fs.readdirSync(paths.decDir), []);
  }
});

test('SECURITY: a request file that is a link, owned by nobody we trust, or open to group or others is not drawn', { skip: process.platform === 'win32' }, async () => {
  const { spool, paths, seen } = await open();
  const outside = path.join(h.tempDir('test-spool-'), 'secret.json');
  fs.writeFileSync(outside, body(), { mode: 0o600 });
  fs.symlinkSync(outside, paths.req(ID(1)));
  fs.writeFileSync(paths.req(ID(2)), body(), { mode: 0o600 });
  fs.chmodSync(paths.req(ID(2)), 0o660);
  fs.writeFileSync(paths.req(ID(3)), body(), { mode: 0o600 });
  fs.chmodSync(paths.req(ID(3)), 0o606);
  fs.writeFileSync(paths.req(ID(4)), body(), { mode: 0o600 });
  await spool.scan();
  const byId = Object.fromEntries(seen.requests.map((r) => [r.id, r.invalid || 'ok']));
  assert.deepEqual(byId, { [ID(1)]: 'shape', [ID(2)]: 'shape', [ID(3)]: 'shape', [ID(4)]: 'ok' });
});

test('a truncated request file is invalid JSON, never a card', async () => {
  const { spool, paths, seen } = await open();
  const found = await shown(spool, paths, seen, ID(1), body().slice(0, body().length - 12));
  assert.equal(found.invalid, 'json');
  assert.equal(found.digest, undefined);
});

test('scans do not overlap and miss nothing: a request written while a scan runs is reported by the scan that was queued behind it', async () => {
  const { spool, paths, seen } = await open();
  fs.writeFileSync(paths.req(ID(1)), body(), { mode: 0o600 });
  const running = spool.scan();
  fs.writeFileSync(paths.req(ID(2)), body(), { mode: 0o600 });
  const queued = spool.scan();
  await Promise.all([running, queued]);
  assert.deepEqual(seen.requests.map((r) => r.id).sort(), [ID(1), ID(2)]);
  assert.equal(seen.requests.length, 2, 'each reported once');
});

test('scan: the events are read only after a removed request is dealt with, so the hook\'s end event cannot overtake it', async () => {
  const order = [];
  let release;
  const slow = new Promise((resolve) => { release = resolve; });
  const { spool, paths } = await open({ onResolved: () => slow.then(() => order.push('resolved')), onEvent: () => order.push('event') });
  fs.writeFileSync(paths.req(ID(1)), body(), { mode: 0o600 });
  await spool.scan();
  fs.unlinkSync(paths.req(ID(1)));
  fs.appendFileSync(paths.events, eventLine({ what: 'end', id: ID(1), ev: 'PermissionRequest', reason: 'decided' }));
  const scanned = spool.scan();
  setTimeout(release, 50);
  await scanned;
  assert.deepEqual(order, ['resolved', 'event']);
});

test('LATENCY: a request written by the hook reaches onRequest within 50 ms (p95 of 40), through the directory watcher and no timer', { skip: process.platform !== 'linux' }, async () => {
  const dir = path.join(h.tempDir('test-spool-'), 'spool');
  const marks = new Map();
  const ms = [];
  const spool = new HookSpool(dir, {
    onRequest: (r) => ms.push(Number(process.hrtime.bigint() - marks.get(r.id)) / 1e6), signer: SIGNER, scanMs: 3600000, renewMs: 3600000,
  });
  await spool.start();
  started.push(spool);
  for (let i = 0; i < 40; i += 1) {
    const id = ID(100 + i);
    const tmp = path.join(spool.paths.reqDir, `.${id}.tmp`);
    fs.writeFileSync(tmp, body(), { mode: 0o600 });
    marks.set(id, process.hrtime.bigint());
    fs.renameSync(tmp, spool.paths.req(id));
    const end = Date.now() + 2000;
    while (ms.length <= i && Date.now() < end) await new Promise((r) => setTimeout(r, 1));
  }
  assert.equal(ms.length, 40, 'every request was reported');
  ms.sort((a, b) => a - b);
  const p95 = ms[Math.ceil(ms.length * 0.95) - 1];
  assert.ok(p95 < 50, `p95 ${p95.toFixed(1)} ms, max ${ms.at(-1).toFixed(1)} ms`);
});

test('cancel: writes the cancel file for that request only', async () => {
  const { spool, paths } = await open();
  await spool.cancel(ID(1));
  assert.deepEqual(fs.readdirSync(paths.cancelDir), [ID(1)]);
  await assert.rejects(spool.cancel('../x'), /not a card id/);
});

test('start sweeps files of a crashed run, and only the old ones', async () => {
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
  await swept.start();
  started.push(swept);
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(staleLease), false, 'the lease of a window that crashed long ago is removed');
  assert.equal(fs.existsSync(fresh), true);
});

test('timers: the scan timer finds a request on its own and the lease is renewed; stop closes everything', async () => {
  const dir = path.join(h.tempDir('test-spool-'), 'spool');
  const seen = [];
  const spool = new HookSpool(dir, { onRequest: (r) => seen.push(r), scanMs: 20, renewMs: 20 });
  await spool.start();
  const first = fs.readFileSync(spool.paths.leaseFile, 'utf8');
  fs.writeFileSync(spool.paths.req(ID(1)), body(), { mode: 0o600 });
  const end = Date.now() + 3000;
  while (!seen.length && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  assert.equal(seen.length, 1);
  assert.ok(Number(fs.readFileSync(spool.paths.leaseFile, 'utf8')) >= Number(first));
  await spool.stop();
  fs.writeFileSync(spool.paths.req(ID(2)), body(), { mode: 0o600 });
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
  assert.deepEqual(fs.readdirSync(real), []);
});

test('an idle spool is looked at about once a second while its folders are watched, and at the full rate when they are not', async () => {
  const looks = async (options) => {
    const { spool } = await open({ scanMs: 50, ...options });
    let count = 0;
    const scan = spool.scan.bind(spool);
    spool.scan = () => { count += 1; return scan(); };
    await new Promise((resolve) => setTimeout(resolve, 1300));
    await spool.stop();
    const at = count;
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(count, at, 'none after stop');
    return count;
  };
  const watched = await looks({});
  assert.ok(watched >= 1 && watched <= 3, `${watched} looks in 1.3 s`);
  const blind = { ...fs, promises: fs.promises, watch: () => { throw new Error('no watcher here'); } };
  assert.ok(await looks({ fs: blind }) >= 10);
});
