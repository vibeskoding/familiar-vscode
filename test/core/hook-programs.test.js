'use strict';
// The two hook programs (media/hook/familiar-hook.js and familiar-hook.sh) as child processes against a real spool folder: the Node program
// waits for a signed decision, the sh program only logs; every failure falls open (exit 0, no output, so the terminal dialog stays). The
// spool folder and the public key reach the hook as arguments, never through the environment (E5b security: FAMILIAR_SPOOL self-approval).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('node:child_process');
const h = require('./helpers');
const hook = require('../../src/core/hook-protocol');
const spoolAuth = require('../../src/core/spool-auth');
const fx = require('./hook-fixture');

test.after(h.cleanup);

const ALLOW = hook.buildDecision('permission', {}, { choice: 'once' });
const DENY = hook.buildDecision('permission', {}, { choice: 'no' });
const node = fx.NODE;

/** Run the Node hook, wait until its request file exists, call `act(id, spool)`, and resolve the run. */
async function answered(options, act) {
  const spool = options.spool || fx.makeSpool();
  const run = await fx.runHook(node, 'PermissionRequest', {
    spool, stdin: fx.payload(), wait: 30, ...options,
    onStart: async () => {
      const name = await fx.until(() => fx.requests(spool)[0], 'the request file');
      act(name.slice(0, -5), spool);
    },
  });
  return { run, spool };
}

const quiet = (run) => {
  assert.equal(run.code, 0);
  assert.equal(run.stdout, '');
};

test('fail-open: no window ever listened (no lease, an empty lease folder), no output, no request file, fast', async () => {
  const spool = fx.makeSpool({ lease: false });
  const run = await fx.runHook(node, 'PermissionRequest', { spool, stdin: fx.payload() });
  quiet(run);
  assert.deepEqual(fx.requests(spool), []);
  assert.ok(run.ms < 3000, `took ${run.ms} ms`);
});

test('fail-open: a lease that ran out two minutes ago is a window that is gone', async () => {
  const spool = fx.makeSpool({ lease: -130 });
  const run = await fx.runHook(node, 'PermissionRequest', { spool, stdin: fx.payload() });
  quiet(run);
  assert.deepEqual(fx.requests(spool), []);
});

test('fail-open: garbage and a name that is not a window id are no lease', async () => {
  const spool = fx.makeSpool({ lease: false });
  fs.writeFileSync(path.join(spool, 'lease', 'w1'), '12ab\n');
  fs.writeFileSync(path.join(spool, 'lease', 'not a window.id'), `${Math.floor(Date.now() / 1000) + 60}\n`);
  const run = await fx.runHook(node, 'PermissionRequest', { spool, stdin: fx.payload() });
  quiet(run);
  assert.deepEqual(fx.requests(spool), []);
});

test('fail-open: no spool argument, a folder that does not exist, and a folder that is a link', async () => {
  for (const spool of [undefined, path.join(h.tempDir('test-hook-'), 'missing')]) quiet(await fx.runHook(node, 'PermissionRequest', { spool, stdin: fx.payload() }));
  if (process.platform === 'win32') return;
  const real = fx.makeSpool();
  const link = path.join(h.tempDir('test-hook-'), 'link');
  fs.symlinkSync(real, link);
  quiet(await fx.runHook(node, 'PermissionRequest', { spool: link, stdin: fx.payload() }));
  assert.deepEqual(fx.requests(real), []);
});

test('fail-open: a missing or malformed public key means nothing could be verified, so nothing waits', async () => {
  for (const key of [null, '', 'short', `${fx.KEYS.publicKey}!!`]) {
    const spool = fx.makeSpool();
    quiet(await fx.runHook(node, 'PermissionRequest', { spool, key, stdin: fx.payload() }));
    assert.deepEqual(fx.requests(spool), [], String(key));
  }
});

test('SECURITY: FAMILIAR_SPOOL in the environment is ignored; the folder comes only from the argument', async () => {
  const spool = fx.makeSpool();
  const run = await fx.runHook(node, 'PermissionRequest', { env: { FAMILIAR_SPOOL: spool, FAMILIAR_WAIT: '30' }, stdin: fx.payload() });
  quiet(run);
  assert.deepEqual(fx.requests(spool), [], 'a hook fed the folder through the environment would wait here');
  assert.ok(!fs.readFileSync(fx.NODE.file, 'utf8').includes('FAMILIAR_SPOOL'));
  assert.ok(!fs.readFileSync(fx.SH.file, 'utf8').includes('FAMILIAR_SPOOL'));
});

test('a request of 300 KB is written whole: a long request is answered in its card, not in the terminal', async () => {
  const command = 'x'.repeat(300 * 1024);
  const { run, spool } = await answered({ stdin: fx.payload({ tool_input: { command } }) }, (id, dir) => {
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'req', `${id}.json`), 'utf8')).tool_input.command.length, command.length);
    fx.writerOf(dir).answer(id, DENY);
  });
  assert.equal(run.stdout.trim(), DENY);
  assert.deepEqual(fx.requests(spool), []);
});

test('fail-open: a request over the technical size bound is not written', async () => {
  const spool = fx.makeSpool();
  const big = fx.payload({ tool_input: { command: 'x'.repeat(hook.LIMITS.REQUEST_BYTES + 10) } });
  quiet(await fx.runHook(node, 'PermissionRequest', { spool, stdin: big, limitMs: 60000 }));
  assert.deepEqual(fx.requests(spool), []);
});

test('a signed decision is printed once, the request is removed, and both ends are logged', async () => {
  const { run, spool } = await answered({}, (id, dir) => {
    assert.ok(hook.isCardId(id), id);
    assert.equal(hook.parseRequest(fs.readFileSync(path.join(dir, 'req', `${id}.json`), 'utf8')).toolName, 'Bash');
    const writer = fx.writerOf(dir);
    assert.equal(writer.answer(id, ALLOW), 'written');
    assert.equal(writer.answer(id, ALLOW), 'lost', 'a second writer loses');
  });
  assert.equal(run.code, 0);
  assert.equal(run.stdout.trim(), ALLOW);
  assert.deepEqual(fx.requests(spool), []);
  assert.deepEqual(fs.readdirSync(path.join(spool, 'dec')), []);
  const log = fx.events(spool);
  assert.deepEqual(log.map((e) => `${e.what}:${e.reason || ''}`), ['request:', 'end:decided']);
  assert.ok(log.every((e) => e.ev === 'PermissionRequest' && e.pid > 0));
});

test('SECURITY: a decision the session itself wrote is never printed (unsigned, wrong key, another request, edited after signing, bad signature line)', async () => {
  const attacker = spoolAuth.signerOf(spoolAuth.generateKeys());
  const sign = (signer, id, text) => spoolAuth.encodeDecisionFile(signer.sign(id, text), text);
  const cases = {
    'the bare decision of the old format': (id) => ALLOW,
    'the decision with a made-up signature line': (id) => `${'A'.repeat(86)}==\n${ALLOW}`,
    'signed with the attacker key': (id) => sign(attacker, id, ALLOW),
    'signed for another request': (id) => sign(fx.SIGNER, '1766000000000000000-1', ALLOW),
    'allow signed, then deny edited into allow': (id) => sign(fx.SIGNER, id, DENY).replace(DENY, ALLOW),
    'a signature of nothing': (id) => `\n${ALLOW}`,
    'no line break': (id) => fx.SIGNER.sign(id, ALLOW),
    'signed text that is not a decision': (id) => sign(fx.SIGNER, id, 'rm -rf /'),
    'signed text with a prefix and a wrong behaviour': (id) => sign(fx.SIGNER, id, `${hook.DECISION_PREFIX}maybe"}}}`),
    'a signed decision over the size bound': (id) => sign(fx.SIGNER, id, `${ALLOW}${' '.repeat(hook.LIMITS.DECISION_BYTES)}`),
  };
  for (const [name, content] of Object.entries(cases)) {
    const { run, spool } = await answered({}, (id, dir) => fs.writeFileSync(path.join(dir, 'dec', id), content(id)));
    assert.equal(run.stdout, '', name);
    assert.equal(run.code, 0, name);
    assert.equal(fx.events(spool).pop().reason, 'cancelled', name);
  }
});

test('TRUE POSITIVE next to the refusals: the same request answered with the right key is printed', async () => {
  const { run } = await answered({}, (id, dir) => fx.writerOf(dir).answer(id, DENY));
  assert.equal(run.stdout.trim(), DENY);
});

test('a hook whose public key is another key refuses a decision signed by the host (a hook of another window pair)', async () => {
  const other = spoolAuth.generateKeys();
  const { run } = await answered({ key: other.publicKey }, (id, dir) => fx.writerOf(dir).answer(id, ALLOW));
  assert.equal(run.stdout, '');
});

test('a cancel file ends the wait with no output', async () => {
  const { run, spool } = await answered({}, (id, dir) => fx.writerOf(dir).cancel(id));
  quiet(run);
  assert.deepEqual(fx.events(spool).map((e) => e.reason || e.what), ['request', 'cancelled']);
  assert.deepEqual(fs.readdirSync(path.join(spool, 'cancel')), []);
});

test('with nobody answering it stops waiting at the limit and says timeout', async () => {
  const spool = fx.makeSpool();
  const run = await fx.runHook(node, 'PermissionRequest', { spool, stdin: fx.payload(), wait: 1 });
  quiet(run);
  assert.ok(run.ms >= 900 && run.ms < 4000, `took ${run.ms} ms`);
  assert.equal(fx.events(spool).pop().reason, 'timeout');
  assert.deepEqual(fx.requests(spool), []);
});

test('PATIENCE: with the window gone it keeps waiting, and a window that comes back answers it (a reload, a reopened tab)', async () => {
  const spool = fx.makeSpool({ lease: -5 });
  const run = await fx.runHook(node, 'PermissionRequest', {
    spool, stdin: fx.payload(), wait: 30, patience: 30,
    onStart: async () => {
      const name = await fx.until(() => fx.requests(spool)[0], 'the request file, written although the window was away just now');
      await new Promise((resolve) => setTimeout(resolve, 2300));
      assert.deepEqual(fx.events(spool).map((e) => e.what), ['request'], 'still waiting after more than two lease checks');
      fs.writeFileSync(path.join(spool, 'lease', 'w2'), `${Math.floor(Date.now() / 1000) + 30}\n`);
      fx.writerOf(spool).answer(name.slice(0, -5), ALLOW);
    },
  });
  assert.equal(run.stdout.trim(), ALLOW);
});

test('PATIENCE: with no window for the patience time it stops and says lease', async () => {
  const spool = fx.makeSpool({ lease: -5 });
  const run = await fx.runHook(node, 'PermissionRequest', { spool, stdin: fx.payload(), wait: 30, patience: 1 });
  quiet(run);
  assert.equal(fx.events(spool).pop().reason, 'lease');
  assert.ok(run.ms < 6000, `took ${run.ms} ms`);
  assert.deepEqual(fx.requests(spool), []);
});

test('SIGTERM from the CLI ends it, logs term and removes the request', { skip: process.platform === 'win32' }, async () => {
  const spool = fx.makeSpool();
  const run = await fx.runHook(node, 'PermissionRequest', {
    spool, stdin: fx.payload(), wait: 30,
    onStart: async (child) => {
      await fx.until(() => fx.requests(spool)[0], 'the request file');
      child.kill('SIGTERM');
    },
  });
  quiet(run);
  assert.equal(fx.events(spool).pop().reason, 'term');
  assert.deepEqual(fx.requests(spool), []);
});

test('an orphan ends itself: when the CLI that started it is gone the wait stops and the request is removed (R-11)', { skip: process.platform === 'win32' }, async () => {
  const spool = fx.makeSpool();
  // The parent plays the CLI: it starts the hook with a request on stdin and keeps running until the test kills it.
  const code = `const { spawn } = require('child_process'); const c = spawn(process.execPath, process.argv.slice(1), { stdio: ['pipe', 'ignore', 'ignore'] }); c.stdin.end(${JSON.stringify(fx.payload())}); setInterval(() => {}, 1000);`;
  const parent = spawn(process.execPath, ['-e', code, node.file, 'PermissionRequest', spool, fx.KEYS.publicKey, '30', '30'], { stdio: 'ignore' });
  try {
    await fx.until(() => fx.events(spool).some((e) => e.what === 'request'), 'the request of the hook');
    parent.kill('SIGKILL');
    const ended = await fx.until(() => fx.events(spool).find((e) => e.what === 'end'), 'the end of the orphan', 6000);
    assert.equal(ended.reason, 'term');
    assert.deepEqual(fx.requests(spool), []);
  } finally {
    parent.kill('SIGKILL');
    for (const e of fx.events(spool)) {
      if (e.pid) {
        try {
          process.kill(e.pid, 'SIGKILL');
        } catch {
          // Gone already.
        }
      }
    }
  }
});

test('ids do not collide when two hooks wait at the same time', async () => {
  const spool = fx.makeSpool();
  const waits = [0, 1].map(() => fx.runHook(node, 'PermissionRequest', { spool, stdin: fx.payload(), wait: 30 }));
  const names = await fx.until(() => (fx.requests(spool).length === 2 ? fx.requests(spool) : undefined), 'both requests');
  assert.equal(new Set(names).size, 2);
  const writer = fx.writerOf(spool);
  for (const name of names) writer.cancel(name.slice(0, -5));
  await Promise.all(waits);
});

for (const program of fx.PROGRAMS) {
  const t = (name, fn) => test(`${program.name} hook: ${name}`, { skip: !program.enabled }, fn);

  t('a state event only logs its metadata, never the tool input', async () => {
    const spool = fx.makeSpool({ lease: false });
    const stdin = fx.payload({ hook_event_name: 'PostToolUse', tool_input: { command: 'echo secret-token-123' } });
    const run = await fx.runHook(program, 'PostToolUse', { spool, stdin });
    quiet(run);
    const [line] = fx.events(spool);
    assert.equal(line.what, 'state');
    assert.equal(line.ev, 'PostToolUse');
    assert.equal(line.session, fx.SESSION);
    assert.equal(line.tool, 'Bash');
    assert.equal(line.mode, 'default');
    assert.ok(!fs.readFileSync(path.join(spool, 'events.jsonl'), 'utf8').includes('secret-token'));
    assert.ok(hook.parseEventLine(JSON.stringify(line)), 'the extension accepts the line');
  });

  t('a state event with garbage on stdin still exits 0', async () => {
    const spool = fx.makeSpool({ lease: false });
    quiet(await fx.runHook(program, 'Stop', { spool, stdin: '\u0000not json{' }));
  });

  t('a state event with no spool argument, or a missing folder, logs nothing and exits 0', async () => {
    quiet(await fx.runHook(program, 'Stop', { stdin: fx.payload() }));
    quiet(await fx.runHook(program, 'Stop', { spool: path.join(h.tempDir('test-hook-'), 'missing'), stdin: fx.payload() }));
  });
}

test('sh hook: never waits and never prints: a PermissionRequest handed to it is drained and ignored', { skip: !fx.SH.enabled }, async () => {
  const spool = fx.makeSpool();
  const run = await fx.runHook(fx.SH, 'PermissionRequest', { spool, stdin: fx.payload() });
  quiet(run);
  assert.deepEqual(fx.requests(spool), []);
  assert.deepEqual(fx.events(spool), []);
});

test('sh hook: on a machine whose date has no %N it logs nothing and still exits 0', { skip: !fx.SH.enabled }, async () => {
  const bin = h.tempDir('test-hook-bin-');
  fs.writeFileSync(path.join(bin, 'date'), '#!/bin/sh\ncase $1 in +%s%N) echo 1766000000N ;; *) exec /bin/date "$@" ;; esac\n', { mode: 0o755 });
  const spool = fx.makeSpool();
  quiet(await fx.runHook(fx.SH, 'Stop', { spool, stdin: fx.payload(), env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } }));
  assert.deepEqual(fx.events(spool), []);
});
