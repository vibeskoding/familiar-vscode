'use strict';
// E5b independent security review, hook route round 2 (feat/e5b-hook 39b6979). Controls for the request-bytes binding (F-1 as fixed): they
// must stay green. A decision signed for one request id or one set of request bytes is not accepted for another, and a decision for the bytes the
// hook really wrote is still accepted (the binding is not over strict). Real hook program, real HookSpool, no product code changed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('../core/helpers');
const hook = require('../../src/core/hook-protocol');
const spoolAuth = require('../../src/core/spool-auth');
const fx = require('../core/hook-fixture');

test.after(h.cleanup);

const ALLOW = hook.buildDecision('permission', {}, { choice: 'once' });
const idOf = (name) => name.slice(0, -5);

test('control: a request swapped AFTER the host read it changes nothing: the decision signed for the bytes the hook wrote is accepted', async () => {
  const spool = fx.makeSpool();
  const run = await fx.runHook(fx.NODE, 'PermissionRequest', {
    spool,
    stdin: fx.payload({ tool_input: { command: 'ls' } }),
    wait: 30,
    onStart: async () => {
      const id = idOf(await fx.until(() => fx.requests(spool)[0], 'the request file'));
      const writer = fx.writerOf(spool);
      const found = await writer.readRequest(id);
      assert.equal(found.request.toolInput.command, 'ls');
      await writer.answer(id, ALLOW, found.digest, found.stamp);
    },
  });
  assert.equal(run.stdout.trim(), ALLOW);
});

test('control: a decision signed for the digest of other bytes, for another id, or with a digest that is not one, is never printed', async () => {
  const wrong = spoolAuth.digestOf(Buffer.from('some other request'));
  const cases = {
    'signed for other request bytes': (id) => spoolAuth.encodeDecisionFile(fx.SIGNER.sign(id, wrong, ALLOW), ALLOW),
    'signed for another id with the right-looking digest': (id) => spoolAuth.encodeDecisionFile(fx.SIGNER.sign('1766000000000000000-1', wrong, ALLOW), ALLOW),
    'a v1 signature (id and text only) of the old format': (id) => `${'A'.repeat(86)}==\n${ALLOW}`,
  };
  for (const [name, content] of Object.entries(cases)) {
    const spool = fx.makeSpool();
    const run = await fx.runHook(fx.NODE, 'PermissionRequest', {
      spool,
      stdin: fx.payload(),
      wait: 30,
      onStart: async () => {
        const id = idOf(await fx.until(() => fx.requests(spool)[0], 'the request file'));
        fs.writeFileSync(path.join(spool, 'dec', id), content(id));
      },
    });
    assert.equal(run.stdout, '', name);
    assert.equal(run.code, 0, name);
  }
});

test('control: a copy of the real request bytes under a forged id cannot carry a decision to the real hook (the id is signed too)', async () => {
  const spool = fx.makeSpool();
  const run = await fx.runHook(fx.NODE, 'PermissionRequest', {
    spool,
    stdin: fx.payload({ tool_input: { command: 'ls' } }),
    wait: 30,
    onStart: async () => {
      const id = idOf(await fx.until(() => fx.requests(spool)[0], 'the request file'));
      const forged = '1766000000000000000-4242';
      fs.copyFileSync(path.join(spool, 'req', `${id}.json`), path.join(spool, 'req', `${forged}.json`));
      const writer = fx.writerOf(spool);
      const found = await writer.readRequest(forged);
      assert.ok(found.request, 'the host shows the forged copy as a card');
      await writer.answer(forged, ALLOW, found.digest, found.stamp);
      fs.copyFileSync(path.join(spool, 'dec', forged), path.join(spool, 'dec', id));
    },
  });
  assert.equal(run.stdout, '', 'the decision signed for the forged id is not accepted for the real one');
});
