'use strict';
// E5b independent security review, round 8 (fix/badge-shared ad85bf1, the approvals header button). F-12: the button says "Approvals: watching this
// session" when the session has a hook settings file (`rec.covered`), without asking whether THIS window can answer a request at all: no signing
// key (the secret storage did not answer, fix/e5b-regress) or no running spool means every hook falls open, a Familiar-started background job then
// waits for a dialog nobody sees, and the button still says "watching". The display must fail closed as well. The test asserts the SECURE state and
// FAILS until `approvalsOf` takes the signer and the spool into account. No product code is changed here.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createFake, installFake } = require('../vscode/fake-vscode');
const h = require('../core/helpers');
const spoolAuth = require('../../src/core/spool-auth');

const fake = installFake(createFake({}));
const { PanelCards } = require('../../src/vscode/panel-cards');
const { Router } = require('../../src/vscode/panel-router');

const SID = '11111111-1111-4111-8111-111111111111';
const cardsToStop = [];
test.after(async () => {
  for (const c of cardsToStop) await c.dispose();
  fake.uninstall();
  h.cleanup();
});

function build(keys) {
  const entries = new Map();
  const panels = { entries, post: () => undefined, fire: () => undefined, onEmit: () => ({ dispose() {} }) };
  const cards = new PanelCards({
    panels, storageDir: h.tempDir('test-appr-'), hookDir: path.resolve(__dirname, '..', '..', 'media', 'hook'), keys,
    life: { setTimeout: () => ({}), clearTimeout: () => undefined }, spoolOptions: { scanMs: 3600000, renewMs: 3600000 },
  });
  cardsToStop.push(cards);
  cards.register(new Router());
  const entry = { key: SID, state: { sessionId: SID, cwd: path.resolve('/work/docs') }, disposed: false };
  entries.set(entry.key, entry);
  return { cards, entry };
}

test('F-12 LOW: a covered session is not "watching" when this window has no signing key', async () => {
  const { cards, entry } = build(undefined);
  await cards.ready;
  const rec = cards.attach(entry);
  rec.covered = true; // what `hasSettingsFile` sets for a session that was started with the hook
  const payload = cards.approvalsOf(rec);
  assert.notEqual(payload.state, 'watching', `the button would say "${payload.state}" for route "${payload.route}" although no decision can be signed`);
});

test('control: with a signing key and a running spool a covered session is watching', async () => {
  const { cards, entry } = build(spoolAuth.generateKeys());
  await cards.ready;
  const rec = cards.attach(entry);
  rec.covered = true;
  assert.equal(cards.approvalsOf(rec).state, 'watching');
});
