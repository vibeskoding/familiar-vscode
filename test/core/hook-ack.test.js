'use strict';
// Review F-10 (E5b): a hook that the terminal plugin carries into every session of an editor terminal (scripts, `claude -p`) must not hold a session
// for ten minutes when no window can answer it. The host acknowledges a request (a signed ack file) only when it shows a card for that session; the
// hook falls open without one within its bound. The ack is signed (domain familiar-ack-v1) for this request id and these request bytes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const fx = require('./hook-fixture');
const hook = require('../../src/core/hook-protocol');
const auth = require('../../src/core/spool-auth');
const plugin = require('../../src/core/approval-plugin');

test.after(h.cleanup);

const ALLOW = hook.buildDecision('permission', {}, { choice: 'once' });
const ACK_MS = 400;
const POSIX = process.platform !== 'win32';
const ID = '1766000000000000000-4242';
const DIGEST = 'a'.repeat(64);

/** Run the Node hook with an acknowledgement bound; `act(id, spool)` runs once its request file exists. */
async function run({ spool = fx.makeSpool(), ack = ACK_MS, wait = 30, act } = {}) {
  let acted;
  const result = await fx.runHook(fx.NODE, 'PermissionRequest', {
    spool, stdin: fx.payload(), wait, ack,
    onStart: () => {
      if (!act) return;
      acted = (async () => {
        const name = await fx.until(() => fx.requests(spool)[0], 'the request file');
        await act(name.slice(0, -5), spool);
      })();
    },
  });
  await acted;
  return { run: result, spool };
}

/** The host's acknowledgement of the request on disk, as PanelCards does it. */
async function acknowledge(spool, id, signer = fx.SIGNER) {
  const writer = fx.writerOf(spool, signer);
  const found = await writer.readRequest(id);
  await writer.acknowledge(id, found.digest);
  return found;
}

const endReason = (spool) => fx.events(spool).filter((e) => e.what === 'end').map((e) => e.reason);

test('signAck and verifyAck: valid for the request and bytes it names, refused for another id, another digest, another key, and a decision signature', () => {
  const keys = auth.generateKeys();
  const sig = auth.signAck(keys.privateKey, ID, DIGEST);
  assert.equal(auth.verifyAck(keys.publicKey, ID, DIGEST, sig), true);
  assert.equal(auth.verifyAck(keys.publicKey, '1766000000000000001-4242', DIGEST, sig), false, 'another request');
  assert.equal(auth.verifyAck(keys.publicKey, ID, 'b'.repeat(64), sig), false, 'other request bytes');
  assert.equal(auth.verifyAck(auth.generateKeys().publicKey, ID, DIGEST, sig), false, 'another key');
  const decision = auth.sign(keys.privateKey, ID, DIGEST, '');
  assert.equal(auth.verifyAck(keys.publicKey, ID, DIGEST, decision), false, 'a decision signature is no ack');
  assert.equal(auth.verify(keys.publicKey, ID, DIGEST, '', sig), false, 'an ack is no decision');
  for (const bad of ['', 'x', 12, undefined, null, `${sig}A`]) assert.equal(auth.verifyAck(keys.publicKey, ID, DIGEST, bad), false, String(bad));
  assert.equal(auth.verifyAck('nope', ID, DIGEST, sig), false);
  assert.equal(auth.verifyAck(keys.publicKey, ID, 'zz', sig), false);
  assert.throws(() => auth.signAck(keys.privateKey, ID, 'zz'), /digest/);
});

test('no tab for the session: no acknowledgement, the hook falls open after its bound with no output, removes its request and says noack', async () => {
  const { run: r, spool } = await run({ ack: ACK_MS });
  assert.deepEqual([r.code, r.stdout], [0, '']);
  assert.ok(r.ms >= ACK_MS - 50 && r.ms < ACK_MS + 1500, `ended after ${r.ms} ms`);
  assert.deepEqual(fx.requests(spool), []);
  assert.deepEqual(endReason(spool), ['noack']);
});

test('the plugin\'s own command line gives a window two seconds: a session nobody can answer is held up for about 2 s, not 10 minutes', { skip: !POSIX }, async () => {
  const spool = fx.makeSpool();
  const files = plugin.renderFiles({ spoolDir: spool, hookDir: fx.HOOK_DIR, publicKey: fx.KEYS.publicKey, platform: 'linux', execPath: process.execPath });
  const entry = JSON.parse(files[path.join('hooks', 'hooks.json')]).hooks.PermissionRequest[0].hooks[0];
  assert.equal(entry.args[entry.args.length - 1], String(plugin.TERMINAL_ACK_MS));
  assert.equal(plugin.TERMINAL_ACK_MS, 2000);
  const started = Date.now();
  const r = await new Promise((resolve, reject) => {
    const child = require('node:child_process').spawn(entry.command, entry.args, { stdio: ['pipe', 'pipe', 'pipe'], timeout: 20000, killSignal: 'SIGKILL' });
    let stdout = '';
    child.stdout.on('data', (c) => { stdout += c; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout }));
    child.stdin.on('error', () => {});
    child.stdin.end(fx.payload());
  });
  const ms = Date.now() - started;
  assert.deepEqual([r.code, r.stdout], [0, '']);
  assert.ok(ms >= 1900 && ms < 4000, `${ms} ms`);
});

test('a tab: the host acknowledges within moments, the hook keeps waiting past its bound, and prints the decision that comes later', async () => {
  const { run: r, spool } = await run({
    act: async (id, sp) => {
      await acknowledge(sp, id);
      await new Promise((resolve) => setTimeout(resolve, ACK_MS * 3));
      assert.ok(fx.requests(sp).length === 1, 'still waiting well past the bound');
      assert.equal(await fx.answerOf(sp, id, ALLOW), 'written');
    },
  });
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.stdout).hookSpecificOutput.decision, { behavior: 'allow' });
  assert.ok(r.ms >= ACK_MS * 3);
  assert.deepEqual(endReason(spool), ['decided']);
  assert.deepEqual(fs.readdirSync(path.join(spool, 'ack')), [], 'the ack file is removed with the request');
});

test('a forged acknowledgement is ignored: not signed, signed by another key, signed for another request, signed for other request bytes, an unsigned line, a link', async () => {
  const other = require('../../src/core/spool-auth').signerOf(require('../../src/core/spool-auth').generateKeys());
  const forgeries = {
    'garbage': () => 'not a signature\n',
    'empty': () => '',
    'another key': (id, digest) => `${other.signAck(id, digest)}\n`,
    'another request': (id, digest) => `${fx.SIGNER.signAck('1766000000000000001-4242', digest)}\n`,
    'other bytes': (id) => `${fx.SIGNER.signAck(id, 'c'.repeat(64))}\n`,
    'a decision signature': (id, digest) => `${fx.SIGNER.sign(id, digest, '')}\n`,
    'too long': () => `${'A'.repeat(4096)}\n`,
  };
  for (const [name, make] of Object.entries(forgeries)) {
    const { run: r, spool } = await run({
      act: async (id, sp) => {
        const found = await fx.writerOf(sp).readRequest(id);
        fs.writeFileSync(path.join(sp, 'ack', id), make(id, found.digest), { mode: 0o600 });
      },
    });
    assert.deepEqual([r.code, r.stdout], [0, ''], name);
    assert.deepEqual(endReason(spool), ['noack'], name);
  }
  if (POSIX) {
    const { run: r, spool } = await run({
      act: async (id, sp) => {
        const found = await fx.writerOf(sp).readRequest(id);
        const real = path.join(sp, 'real-ack');
        fs.writeFileSync(real, `${fx.SIGNER.signAck(id, found.digest)}\n`, { mode: 0o600 });
        fs.symlinkSync(real, path.join(sp, 'ack', id));
      },
    });
    assert.deepEqual(endReason(spool), ['noack'], 'a link to a valid ack is no ack');
    assert.deepEqual([r.code, r.stdout], [0, '']);
  }
});

test('the real acknowledgement replaces a forged one that sits in its place, and the hook waits', async () => {
  const { run: r } = await run({
    act: async (id, sp) => {
      fs.writeFileSync(path.join(sp, 'ack', id), 'forged\n', { mode: 0o600 });
      await acknowledge(sp, id);
      await new Promise((resolve) => setTimeout(resolve, ACK_MS * 2));
      assert.equal(await fx.answerOf(sp, id, ALLOW), 'written');
    },
  });
  assert.deepEqual(JSON.parse(r.stdout).hookSpecificOutput.decision, { behavior: 'allow' });
});

test('two requests at once: the acknowledged one keeps waiting and is answered, the one nobody acknowledged falls open on its own', async () => {
  const spool = fx.makeSpool();
  const idOf = async (session) => {
    const name = await fx.until(() => fx.requests(spool).find((n) => !seen.has(n) && fs.readFileSync(path.join(spool, 'req', n), 'utf8').includes(session)), `request of ${session}`);
    seen.add(name);
    return name.slice(0, -5);
  };
  const seen = new Set();
  const SESSION_B = '22222222-2222-4222-8222-222222222222';
  let waitingId;
  const [a, b] = await Promise.all([
    fx.runHook(fx.NODE, 'PermissionRequest', {
      spool, stdin: fx.payload(), wait: 30, ack: ACK_MS,
      onStart: () => { idOf(fx.SESSION).then(async (id) => { waitingId = id; await acknowledge(spool, id); setTimeout(() => fx.answerOf(spool, id, ALLOW), ACK_MS * 3); }); },
    }),
    fx.runHook(fx.NODE, 'PermissionRequest', { spool, stdin: fx.payload({ session_id: SESSION_B }), wait: 30, ack: ACK_MS }),
  ]);
  assert.ok(waitingId);
  assert.deepEqual(JSON.parse(a.stdout).hookSpecificOutput.decision, { behavior: 'allow' });
  assert.ok(a.ms >= ACK_MS * 3);
  assert.deepEqual([b.code, b.stdout], [0, '']);
  assert.ok(b.ms < ACK_MS * 3, `the unacknowledged one ended by itself after ${b.ms} ms`);
  assert.deepEqual(endReason(spool).sort(), ['decided', 'noack']);
});

test('two windows: only the one that acknowledges keeps the request alive; the one with no tab writes nothing and the request is answered through the other', async () => {
  const spool = fx.makeSpool();
  fs.writeFileSync(path.join(spool, 'lease', 'w2'), `${Math.floor(Date.now() / 1000) + 30}\n`);
  const { run: r } = await run({
    spool,
    act: async (id, sp) => {
      // window w2 has no tab for the session: it does not acknowledge. Window w1 has one: it does.
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.deepEqual(fs.readdirSync(path.join(sp, 'ack')), [], 'nobody acknowledged yet');
      await acknowledge(sp, id);
      await new Promise((resolve) => setTimeout(resolve, ACK_MS * 2));
      assert.equal(await fx.answerOf(sp, id, ALLOW), 'written');
    },
  });
  assert.deepEqual(JSON.parse(r.stdout).hookSpecificOutput.decision, { behavior: 'allow' });
});

test('a slow host: an acknowledgement that comes after the bound is too late (the hook has fallen open and removed its request); the bound is the only limit', async () => {
  const spool = fx.makeSpool();
  let late;
  const { run: r } = await run({
    spool, ack: ACK_MS,
    act: async (id, sp) => {
      await new Promise((resolve) => setTimeout(resolve, ACK_MS + 600));
      late = await acknowledge(sp, id).then(() => 'written', (e) => e.code || 'failed');
    },
  });
  assert.deepEqual([r.code, r.stdout], [0, '']);
  assert.deepEqual(endReason(spool), ['noack']);
  assert.deepEqual(fx.requests(spool), []);
  assert.ok(late === 'ENOENT' || late === 'failed' || late === 'written', 'the late ack finds no request to read or is left for the sweep');
});

test('without an acknowledgement bound the hook behaves as before: it waits for a window with no ack at all (sessions Familiar starts)', async () => {
  const spool = fx.makeSpool();
  let id;
  const r = await fx.runHook(fx.NODE, 'PermissionRequest', {
    spool, stdin: fx.payload(), wait: 30,
    onStart: () => {
      fx.until(() => fx.requests(spool)[0], 'the request file').then((name) => {
        id = name.slice(0, -5);
        setTimeout(() => fx.answerOf(spool, id, ALLOW), 1200);
      });
    },
  });
  assert.deepEqual(JSON.parse(r.stdout).hookSpecificOutput.decision, { behavior: 'allow' });
  assert.ok(r.ms >= 1100);
});

test('the sweep of a starting spool removes stale ack files', async () => {
  const spool = fx.makeSpool();
  const old = path.join(spool, 'ack', ID);
  fs.writeFileSync(old, 'x\n');
  const past = new Date(Date.now() - 20 * 60 * 1000);
  fs.utimesSync(old, past, past);
  const writer = fx.writerOf(spool);
  await writer.sweep();
  assert.deepEqual(fs.readdirSync(path.join(spool, 'ack')), []);
});

test('acknowledge needs a signing key, and writes through a temporary file (no half-written ack is ever seen)', async () => {
  const spool = fx.makeSpool();
  const { HookSpool } = require('../../src/core/hook-spool');
  await assert.rejects(new HookSpool(spool, { windowId: 'w9' }).acknowledge(ID, DIGEST), /no signing key/);
  await fx.writerOf(spool).acknowledge(ID, DIGEST);
  assert.deepEqual(fs.readdirSync(path.join(spool, 'ack')), [ID]);
  assert.equal(auth.verifyAck(fx.KEYS.publicKey, ID, DIGEST, fs.readFileSync(path.join(spool, 'ack', ID), 'utf8').trim()), true);
});
