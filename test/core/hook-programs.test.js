'use strict';
// The two hook programs (media/hook/familiar-hook.sh and familiar-hook.js) as child processes against a real spool folder: the same
// behaviour from both, and above all that every failure falls open (exit 0, no output, so the terminal dialog stays).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { HookSpool } = require('../../src/core/hook-spool');
const hook = require('../../src/core/hook-protocol');
const fx = require('./hook-fixture');

test.after(h.cleanup);

const ALLOW = hook.buildDecision('permission', {}, { choice: 'once' });

for (const program of fx.PROGRAMS) {
  const t = (name, fn) => test(`${program.name} hook: ${name}`, { skip: !program.enabled }, fn);

  t('fail-open: no lease, no output, no request file, fast', async () => {
    const spool = fx.makeSpool({ lease: false });
    const run = await fx.runHook(program, 'PermissionRequest', { spool, stdin: fx.payload() });
    assert.equal(run.code, 0);
    assert.equal(run.stdout, '');
    assert.deepEqual(fx.requests(spool), []);
    assert.ok(run.ms < 3000, `took ${run.ms} ms`);
  });

  t('fail-open: an expired lease is no lease', async () => {
    const spool = fx.makeSpool({ lease: -5 });
    const run = await fx.runHook(program, 'PermissionRequest', { spool, stdin: fx.payload() });
    assert.equal(run.code, 0);
    assert.equal(run.stdout, '');
    assert.deepEqual(fx.requests(spool), []);
  });

  t('fail-open: garbage in the lease file is no lease', async () => {
    const spool = fx.makeSpool({ lease: false });
    fs.writeFileSync(path.join(spool, 'lease'), '12ab\n');
    const run = await fx.runHook(program, 'PermissionRequest', { spool, stdin: fx.payload() });
    assert.equal(run.stdout, '');
    assert.deepEqual(fx.requests(spool), []);
  });

  t('fail-open: no spool variable, or a folder that does not exist', async () => {
    for (const spool of [undefined, path.join(h.tempDir('test-hook-'), 'missing')]) {
      const run = await fx.runHook(program, 'PermissionRequest', { spool, stdin: fx.payload() });
      assert.equal(run.code, 0);
      assert.equal(run.stdout, '');
    }
  });

  t('fail-open: a spool folder that is a link is not used', { skip: process.platform === 'win32' }, async () => {
    const real = fx.makeSpool();
    const link = path.join(h.tempDir('test-hook-'), 'link');
    fs.symlinkSync(real, link);
    const run = await fx.runHook(program, 'PermissionRequest', { spool: link, stdin: fx.payload() });
    assert.equal(run.stdout, '');
    assert.deepEqual(fx.requests(real), []);
  });

  t('a request of 300 KB is written whole: a long request is answered in its card, not in the terminal', async () => {
    const spool = fx.makeSpool();
    const command = 'x'.repeat(300 * 1024);
    const run = fx.runHook(program, 'PermissionRequest', { spool, stdin: fx.payload({ tool_input: { command } }), onStart: () => {} });
    const [name] = [await fx.until(() => fx.requests(spool)[0], 'the request file')];
    assert.equal(JSON.parse(fs.readFileSync(path.join(spool, 'req', name), 'utf8')).tool_input.command.length, command.length);
    fs.writeFileSync(path.join(spool, 'cancel', name.replace('.json', '')), '');
    assert.equal((await run).code, 0);
  });

  t('fail-open: a request over the size cap is not written', async () => {
    const spool = fx.makeSpool();
    const big = fx.payload({ tool_input: { command: 'x'.repeat(hook.LIMITS.REQUEST_BYTES + 10) } });
    const run = await fx.runHook(program, 'PermissionRequest', { spool, stdin: big });
    assert.equal(run.code, 0);
    assert.equal(run.stdout, '');
    assert.deepEqual(fx.requests(spool), []);
  });

  t('a request just under the cap is shown', async () => {
    const spool = fx.makeSpool();
    const base = fx.payload({ tool_input: { command: '' } });
    const body = fx.payload({ tool_input: { command: 'y'.repeat(hook.LIMITS.REQUEST_BYTES - Buffer.byteLength(base)) } });
    assert.equal(Buffer.byteLength(body), hook.LIMITS.REQUEST_BYTES);
    const run = await fx.runHook(program, 'PermissionRequest', {
      spool, stdin: body, env: { FAMILIAR_WAIT: '30' },
      onStart: async (child) => {
        await fx.until(() => fx.requests(spool).length, 'the request');
        assert.equal(fs.statSync(path.join(spool, 'req', fx.requests(spool)[0])).size, hook.LIMITS.REQUEST_BYTES);
        fs.writeFileSync(path.join(spool, 'cancel', fx.requests(spool)[0].slice(0, -5)), '');
      },
    });
    assert.equal(run.stdout, '');
  });

  t('a decision is printed once, the request is removed, and both ends are logged', async () => {
    const spool = fx.makeSpool();
    const writer = new HookSpool(spool);
    const run = await fx.runHook(program, 'PermissionRequest', {
      spool, stdin: fx.payload(), env: { FAMILIAR_WAIT: '30' },
      onStart: async () => {
        const name = await fx.until(() => fx.requests(spool)[0], 'the request file');
        const id = name.slice(0, -5);
        assert.ok(hook.isCardId(id), id);
        assert.equal(hook.parseRequest(fs.readFileSync(path.join(spool, 'req', name), 'utf8')).toolName, 'Bash');
        assert.equal(writer.answer(id, ALLOW), 'written');
        assert.equal(writer.answer(id, ALLOW), 'lost', 'a second writer loses');
      },
    });
    assert.equal(run.code, 0);
    assert.equal(run.stdout.trim(), ALLOW);
    assert.deepEqual(fx.requests(spool), []);
    assert.deepEqual(fs.readdirSync(path.join(spool, 'dec')), []);
    const log = fx.events(spool);
    assert.deepEqual(log.map((e) => `${e.what}:${e.reason || ''}`), ['request:', 'end:decided']);
    assert.ok(log.every((e) => e.ev === 'PermissionRequest' && e.pid > 0));
  });

  t('a cancel file ends the wait with no output', async () => {
    const spool = fx.makeSpool();
    const run = await fx.runHook(program, 'PermissionRequest', {
      spool, stdin: fx.payload(), env: { FAMILIAR_WAIT: '30' },
      onStart: async () => {
        const name = await fx.until(() => fx.requests(spool)[0], 'the request file');
        new HookSpool(spool).cancel(name.slice(0, -5));
      },
    });
    assert.equal(run.stdout, '');
    assert.equal(run.code, 0);
    assert.deepEqual(fx.events(spool).map((e) => e.reason || e.what), ['request', 'cancelled']);
    assert.deepEqual(fs.readdirSync(path.join(spool, 'cancel')), []);
  });

  t('a decision file that is not a decision is never printed', async () => {
    for (const content of ['rm -rf /\n', '{"hookSpecificOutput":{}}', `${hook.DECISION_PREFIX}maybe"}}}`, 'x'.repeat(hook.LIMITS.DECISION_BYTES + 1)]) {
      const spool = fx.makeSpool();
      const run = await fx.runHook(program, 'PermissionRequest', {
        spool, stdin: fx.payload(), env: { FAMILIAR_WAIT: '30' },
        onStart: async () => {
          const name = await fx.until(() => fx.requests(spool)[0], 'the request file');
          fs.writeFileSync(path.join(spool, 'dec', name.slice(0, -5)), content);
        },
      });
      assert.equal(run.stdout, '', content.slice(0, 20));
      assert.equal(run.code, 0);
      assert.equal(fx.events(spool).pop().reason, 'cancelled');
    }
  });

  t('with nobody answering it stops waiting at the limit and says timeout', async () => {
    const spool = fx.makeSpool();
    const run = await fx.runHook(program, 'PermissionRequest', { spool, stdin: fx.payload(), env: { FAMILIAR_WAIT: '1' } });
    assert.equal(run.stdout, '');
    assert.equal(run.code, 0);
    assert.ok(run.ms >= 900 && run.ms < 4000, `took ${run.ms} ms`);
    assert.equal(fx.events(spool).pop().reason, 'timeout');
    assert.deepEqual(fx.requests(spool), []);
  });

  t('when the lease runs out while it waits, it stops (the panel is gone)', async () => {
    const spool = fx.makeSpool({ lease: 2 });
    const run = await fx.runHook(program, 'PermissionRequest', { spool, stdin: fx.payload(), env: { FAMILIAR_WAIT: '30' } });
    assert.equal(run.stdout, '');
    assert.equal(fx.events(spool).pop().reason, 'lease');
    assert.ok(run.ms < 6000, `took ${run.ms} ms`);
  });

  t('SIGTERM from the CLI ends it, logs term and removes the request', { skip: process.platform === 'win32' }, async () => {
    const spool = fx.makeSpool();
    const run = await fx.runHook(program, 'PermissionRequest', {
      spool, stdin: fx.payload(), env: { FAMILIAR_WAIT: '30' },
      onStart: async (child) => {
        await fx.until(() => fx.requests(spool)[0], 'the request file');
        child.kill('SIGTERM');
      },
    });
    assert.equal(run.stdout, '');
    assert.equal(fx.events(spool).pop().reason, 'term');
    assert.deepEqual(fx.requests(spool), []);
  });

  t('a state event only logs its metadata, never the tool input', async () => {
    const spool = fx.makeSpool({ lease: false });
    const stdin = fx.payload({ hook_event_name: 'PostToolUse', tool_input: { command: 'echo secret-token-123' } });
    const run = await fx.runHook(program, 'PostToolUse', { spool, stdin });
    assert.equal(run.code, 0);
    assert.equal(run.stdout, '');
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
    const run = await fx.runHook(program, 'Stop', { spool, stdin: '\u0000not json{' });
    assert.equal(run.code, 0);
    assert.equal(run.stdout, '');
  });

  t('ids do not collide when two hooks wait at the same time', async () => {
    const spool = fx.makeSpool();
    const waits = [0, 1].map(() => fx.runHook(program, 'PermissionRequest', { spool, stdin: fx.payload(), env: { FAMILIAR_WAIT: '30' } }));
    const names = await fx.until(() => (fx.requests(spool).length === 2 ? fx.requests(spool) : undefined), 'both requests');
    assert.equal(new Set(names).size, 2);
    const writer = new HookSpool(spool);
    for (const name of names) writer.cancel(name.slice(0, -5));
    await Promise.all(waits);
  });
}

test('sh hook: on a machine whose date has no %N it hands over to the node version, which still answers', { skip: process.platform === 'win32' }, async () => {
  const sh = fx.PROGRAMS.find((p) => p.name === 'sh');
  const bin = h.tempDir('test-hook-bin-');
  fs.writeFileSync(path.join(bin, 'date'), '#!/bin/sh\ncase $1 in +%s%N) echo 1766000000N ;; *) exec /bin/date "$@" ;; esac\n', { mode: 0o755 });
  const spool = fx.makeSpool();
  const writer = new HookSpool(spool);
  const run = await fx.runHook(sh, 'PermissionRequest', {
    spool, stdin: fx.payload(), env: { FAMILIAR_WAIT: '30', PATH: `${bin}${path.delimiter}${process.env.PATH}` },
    onStart: async () => {
      const name = await fx.until(() => fx.requests(spool)[0], 'the request file');
      writer.answer(name.slice(0, -5), ALLOW);
    },
  });
  assert.equal(run.stdout.trim(), ALLOW);
  assert.deepEqual(fx.events(spool).map((e) => e.reason || e.what), ['request', 'decided']);
});
