'use strict';
// E5b independent security review, terminal route (feat/e5b-terminal fe94fa7). F-9: the read-only R4 card (source `terminal`, no keys, nothing to
// press) must never become a card with Allow and Deny buttons. `PanelCards.drop` keeps every open card that is not a key-route card in `unclaimed`
// (it excludes `source === 'waiting'` only), so closing and reopening the tab turns a terminal card into an ordinary hook card, which the page
// draws with answer buttons although no hook waits for it. A click cannot write a decision (no digest, no request file: the host expires it), so
// this is a misleading control, not a grant. The test asserts the SECURE behaviour and FAILS until fixed. No product code is changed here.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createFake, installFake } = require('../vscode/fake-vscode');
const h = require('../core/helpers');
const spoolAuth = require('../../src/core/spool-auth');
const { fingerprint } = require('../../src/core/pending-call');

const KEYS = spoolAuth.generateKeys();
const fake = installFake(createFake({}));
const { PanelCards } = require('../../src/vscode/panel-cards');
const { Router } = require('../../src/vscode/panel-router');

const SID = '11111111-1111-4111-8111-111111111111';
const BASH = { command: 'rm -rf build' };
const use = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const settle = () => new Promise((resolve) => setImmediate(resolve));
const cards = [];

test.after(async () => {
  for (const c of cards) await c.dispose();
  fake.uninstall();
  h.cleanup();
});

test('F-9 LOW: closing and reopening the tab must not turn a read-only terminal card into a card with answer buttons', async () => {
  const posted = [];
  const entries = new Map();
  const life = { setTimeout: () => ({}), clearTimeout: () => undefined };
  const panels = { entries, post: (entry, message) => posted.push(message), fire: () => undefined, onEmit: () => ({ dispose() {} }) };
  const control = new PanelCards({
    panels, storageDir: h.tempDir('test-term-'), hookDir: path.resolve(__dirname, '..', '..', 'media', 'hook'), keys: KEYS, life,
    spoolOptions: { scanMs: 3600000, renewMs: 3600000 },
    answers: { gateway: { check: async () => ({ ok: false, reason: 'call' }), answer: async () => ({ status: 'refused' }) }, records: async () => [use('t1', 'Bash', BASH)], enabled: () => false },
    terminalFiles: { waitingOf: async () => ({ pid: 9, situation: 'permission', kind: 'interactive', entrypoint: 'cli' }) },
  });
  cards.push(control);
  control.register(new Router());
  await control.ready;
  const entry = { key: SID, state: { sessionId: SID, cwd: path.resolve('/work/docs') }, disposed: false };
  entries.set(entry.key, entry);
  await control.onReady(entry);
  control.refresh(entry, []);
  await settle();
  await settle();
  const rec = control.recs.get(entry.key);
  const [terminalCard] = rec.store.all();
  assert.equal(terminalCard.source, 'terminal', 'the read-only card exists first');
  assert.equal(terminalCard.fingerprint, fingerprint('Bash', BASH));

  control.drop(entry);
  posted.length = 0;
  await control.onReady(entry);
  const redrawn = posted.filter((m) => m.type === 'card.upsert').map((m) => m.card);
  for (const c of redrawn) {
    const buttons = (c.options || []).length + (c.keys || []).length;
    assert.ok(c.source === 'terminal' || buttons === 0, `card ${c.id} came back with ${buttons} answer buttons and source ${c.source}`);
  }
});
