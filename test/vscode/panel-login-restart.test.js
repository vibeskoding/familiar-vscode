'use strict';
// The login in an open chat: the gate a message passes is set, a refused turn offers Retry once after the login changed, Sign in opens /login.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { cleanup, tempDir } = require('../core/helpers');
const { setup, sid, DOCS } = require('./panel-fixture');
const { PlanUsage } = require('../../src/core/plan-usage');
const loginEnv = require('../../src/core/login-env');

test.afterEach(() => loginEnv.setStale([]));
test.after(cleanup);

const row = { jobId: 'aa000001', cwd: DOCS, state: 'done', row: { id: 'aa000001', kind: 'background', pid: 7, state: 'done', sessionId: sid(1), cwd: DOCS } };
const REFUSED = [
  { type: 'user', uuid: 'u1', timestamp: '2027-01-01T10:00:00.000Z', message: { role: 'user', content: 'please do it' } },
  { type: 'assistant', uuid: 'a1', timestamp: '2027-01-01T10:00:01.000Z', isApiErrorMessage: true, error: 'authentication_failed', message: { model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } },
];

async function open({ records = REFUSED } = {}) {
  const dir = tempDir('test-login-restart-panel-');
  const sent = [];
  const typed = [];
  const gates = [];
  const input = {
    available: true, tracking: false, agents: { listLight: async () => [row.row] }, claudePath: () => '/fake/claude', useLoginGate: (gate) => gates.push(gate),
    agentRow: async () => row, records: async () => records, commands: async () => undefined, poll: async () => undefined, holder: async () => null,
    send: async (sessionId, text) => { (text.startsWith('/') ? typed : sent).push(text); return { status: 'sent' }; }, reveal: async () => 'shown',
  };
  const planUsage = new PlanUsage({
    claudePath: () => '/fake/claude', dir: path.join(dir, 'cli-account'), file: path.join(dir, 'plan-usage.json'), configDir: dir, cliVersion: () => '2.1.357',
    prepare: async (folder) => folder, account: async () => ({ how: 'claude', source: '', provider: '', host: '', email: '', organization: '' }),
  });
  const t = setup({ input, planUsage, configDir: dir, jobs: { run: async () => undefined, claim: () => undefined, refresh: () => undefined } });
  const panel = await t.open(1);
  await waitFor(() => panel.got('composer.session').length > 0, 'the footer facts');
  const change = () => {
    fs.writeFileSync(path.join(dir, '.credentials.json'), '{}');
    t.fake.state.watchers.find((w) => String(w.pattern.pattern).includes('.credentials.json')).created.fire();
  };
  return { t, panel, sent, typed, gates, change };
}

const offers = (panel) => panel.got('composer.notice').filter((m) => m.action === 'retry');

test('after the login changed a refused turn is offered again, and Retry sends that message once', async () => {
  const { t, panel, sent, gates, change } = await open();
  try {
    assert.equal(gates.length, 1, 'messages pass the login gate');
    // The first look has to have taken note before the change.
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(offers(panel).length, 0);
    change();
    await waitFor(() => offers(panel).length > 0, 'the offer');
    panel.send({ v: 1, type: 'login.retry' });
    panel.send({ v: 1, type: 'login.retry' });
    await waitFor(() => sent.length > 0, 'the message sent again');
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(sent, ['please do it']);
  } finally {
    t.cleanup();
  }
});

test('a turn that ended well gets no offer, and Retry sends nothing', async () => {
  const { t, panel, sent, change } = await open({ records: REFUSED.slice(0, 1) });
  try {
    await new Promise((resolve) => setImmediate(resolve));
    change();
    await new Promise((resolve) => setTimeout(resolve, 200));
    panel.send({ v: 1, type: 'login.retry' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual([offers(panel).length, sent], [0, []]);
  } finally {
    t.cleanup();
  }
});

test('Sign in types /login into the session\'s terminal', async () => {
  const { t, panel, typed } = await open();
  try {
    panel.send({ v: 1, type: 'login.signIn' });
    await waitFor(() => typed.includes('/login'), 'the command');
  } finally {
    t.cleanup();
  }
});
