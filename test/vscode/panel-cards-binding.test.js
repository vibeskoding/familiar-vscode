'use strict';
// The cards module ties a hook request to its call when the request arrives, and only then (security review KB-1): the read happens once,
// with the resolved calls, and the end of the request reads nothing. The gateway's evidence is the cards' own ledger. Fake editor.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFake, installFake } = require('./fake-vscode');
const { waitFor } = require('./harness');

const hookUninstall = installFake(createFake({}));
test.after(() => hookUninstall.uninstall());
const { PanelCards } = require('../../src/vscode/panel-cards');
const { fingerprint } = require('../../src/core/pending-call');

const SID = '11111111-2222-4333-8444-555555555555';
const T0 = Date.parse('2026-12-25T01:00:00Z');
const rid = (ms) => `${BigInt(T0 + ms) * 1000000n}-7`;
const life = { setTimeout: () => undefined, clearTimeout: () => undefined };

function cardsWith(list) {
  const reads = [];
  let evidence;
  const answers = {
    gateway: { setEvidence: (fn) => { evidence = fn; }, check: async () => ({ ok: false }), answer: async () => ({ status: 'refused' }) },
    records: async () => [], enabled: () => true, needs: async () => undefined, plan: async () => undefined,
    open: { list: async (sessionId, options) => { reads.push(options); return list(); }, answered: async () => false },
  };
  const cards = new PanelCards({ panels: { entries: new Map(), post() {}, fire() {} }, life, answers });
  return { cards, reads, settled: (ids) => evidence(SID, ids) };
}

const open = (id, command, ms) => ({ id, name: 'Bash', input: { command }, kind: 'permission', fingerprint: fingerprint('Bash', { command }), at: T0 + ms });

test('a request that arrives is tied to its call from one read with the resolved calls; its end reads nothing more; the gateway sees the ledger', async () => {
  const t = cardsWith(() => ({ calls: [open('B', 'rm -rf build', 50), open('A', 'ls', 60)], resolved: [], complete: true }));
  t.cards.onRequest({ id: rid(100), request: { sessionId: SID, toolName: 'Bash', toolInput: { command: 'rm -rf build' } } });
  await waitFor(() => t.cards.asked.byId.get(rid(100)).bindTried === true, 'the binding at arrival');
  assert.equal(t.cards.asked.byId.get(rid(100)).toolUseId, 'B');
  assert.deepEqual(t.reads, [{ resolved: true }]);
  assert.equal(t.settled(['B']), false, 'open');
  t.cards.onEvent({ what: 'end', id: rid(100), reason: 'decided' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(t.reads.length, 1, 'the end binds nothing');
  assert.equal(t.settled(['B']), true);
  assert.equal(t.settled(['B', 'A']), false);
});

test('a request whose call is not readable when it arrives stays unbound, also after its end, and settles nothing', async () => {
  let calls = [];
  const t = cardsWith(() => ({ calls, resolved: [], complete: true }));
  t.cards.onRequest({ id: rid(100), request: { sessionId: SID, toolName: 'Bash', toolInput: { command: 'npm test' } } });
  await waitFor(() => t.cards.asked.byId.get(rid(100)).bindTried === true, 'the binding at arrival');
  calls = [open('X2', 'npm test', 50)];
  t.cards.onEvent({ what: 'end', id: rid(100), reason: 'decided' });
  t.cards.onRequest({ id: rid(900), request: { sessionId: SID, toolName: 'Bash', toolInput: { command: 'ls' } } });
  await waitFor(() => t.reads.length === 2, 'the second request\'s read');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(t.cards.asked.byId.get(rid(100)).toolUseId, undefined);
  assert.equal(t.settled(['X2']), false);
});

test('a read that fails binds nothing', async () => {
  const t = cardsWith(() => { throw new Error('EIO'); });
  t.cards.onRequest({ id: rid(100), request: { sessionId: SID, toolName: 'Bash', toolInput: { command: 'ls' } } });
  await waitFor(() => t.cards.asked.byId.get(rid(100)).bindTried === true, 'the binding at arrival');
  assert.equal(t.cards.asked.byId.get(rid(100)).toolUseId, undefined);
});
