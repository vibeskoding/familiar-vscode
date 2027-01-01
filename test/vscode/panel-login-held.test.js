'use strict';
// The login in an open chat: a session with a removed login says so, a refused turn offers Retry once after the login changed, Sign in opens /login.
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

/** `settings` are the user settings before the start, `job` the record of the session's background job. */
async function open({ records = REFUSED, settings, job } = {}) {
  const dir = tempDir('test-login-held-panel-');
  if (settings) fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings));
  if (job) {
    fs.mkdirSync(path.join(dir, 'jobs', row.jobId), { recursive: true });
    fs.writeFileSync(path.join(dir, 'jobs', row.jobId, 'state.json'), JSON.stringify(job));
  }
  const sent = [];
  const typed = [];
  const watches = [];
  const input = {
    available: true, tracking: false, agents: { listLight: async () => [row.row] }, claudePath: () => '/fake/claude', useLoginNotice: (held) => watches.push(held),
    agentRow: async () => row, records: async () => records, commands: async () => undefined, poll: async () => undefined, holder: async () => null,
    send: async (sessionId, text) => { (text.startsWith('/') ? typed : sent).push(text); return { status: 'sent' }; }, reveal: async () => 'shown',
  };
  const planUsage = new PlanUsage({
    claudePath: () => '/fake/claude', dir: path.join(dir, 'cli-account'), file: path.join(dir, 'plan-usage.json'), configDir: dir, cliVersion: () => '2.1.357',
    prepare: async (folder) => folder, account: async () => ({ how: 'claude', source: '', provider: '', host: '', email: '', organization: '' }),
  });
  const t = setup({ input, planUsage, configDir: dir });
  const panel = await t.open(1);
  await waitFor(() => panel.got('composer.session').length > 0, 'the footer facts');
  const fire = (name) => t.fake.state.watchers.filter((w) => String(w.pattern.pattern).includes(name)).forEach((w) => { w.created.fire(); w.changed.fire(); });
  const change = () => {
    fs.writeFileSync(path.join(dir, '.credentials.json'), '{}');
    fire('.credentials.json');
  };
  const takeOut = () => {
    fs.writeFileSync(path.join(dir, 'settings.json'), '{}');
    fire('settings');
  };
  // The first look has to have taken note before anything changes: it reads the files after it was queued.
  await new Promise((resolve) => setImmediate(resolve));
  await t.panels.login.queue;
  await waitFor(() => [...t.panels.entries.values()].some((entry) => t.panels.recordsOf(entry).length === records.length), 'the records of the tab');
  let written = 0;
  /** The user settings written with `value`, each time at another time; resolves once the write was looked at. */
  const rewrite = async (value) => {
    const file = path.join(dir, 'settings.json');
    const before = t.panels.login.changedAt;
    written += 1;
    fs.writeFileSync(file, JSON.stringify(value));
    fs.utimesSync(file, written, written);
    fire('settings');
    await waitFor(() => t.panels.login.changedAt > before, 'the change seen');
    await t.panels.login.queue;
    await new Promise((resolve) => setTimeout(resolve, 100));
  };
  return { t, panel, sent, typed, watches, change, takeOut, rewrite };
}

const offers = (panel) => panel.got('composer.notice').filter((m) => m.action === 'retry');

test('after the login changed a refused turn is offered again, and Retry sends that message once', async () => {
  const { t, panel, sent, watches, change } = await open();
  try {
    assert.equal(watches.length, 1, 'messages that go out are looked at');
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

const withToken = (token) => ({ env: { ANTHROPIC_AUTH_TOKEN: token } });

test('a token replaced under the same name offers Retry, once for each write', async () => {
  const { t, panel, rewrite } = await open({ settings: withToken('made-up') });
  try {
    await rewrite(withToken('another made-up'));
    assert.deepEqual(offers(panel).map((m) => m.text), ['Your settings or sign-in changed. The last message got no answer']);
    await rewrite(withToken('a third made-up'));
    assert.equal(offers(panel).length, 2);
  } finally {
    t.cleanup();
  }
});

test('a write while no turn was refused says nothing', async () => {
  const { t, panel, rewrite } = await open({ records: REFUSED.slice(0, 1), settings: withToken('made-up') });
  try {
    const before = panel.got('composer.notice').length;
    await rewrite(withToken('another made-up'));
    assert.equal(panel.got('composer.notice').length, before);
  } finally {
    t.cleanup();
  }
});

test('a turn that ended well gets no offer, and Retry sends nothing', async () => {
  const { t, panel, sent, change } = await open({ records: REFUSED.slice(0, 1) });
  try {
    change();
    await new Promise((resolve) => setTimeout(resolve, 200));
    panel.send({ v: 1, type: 'login.retry' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual([offers(panel).length, sent], [0, []]);
  } finally {
    t.cleanup();
  }
});

test('a session with a removed login says so with the way to a copy, once for the change, and is not offered a Retry', async () => {
  const job = { createdAt: '2020-01-01T10:00:00Z', providerEnv: { CLAUDE_BG_SESSION_CREDENTIAL: 'env-token' } };
  const { t, panel, sent, watches, change, takeOut } = await open({ settings: { env: { ANTHROPIC_AUTH_TOKEN: 'made-up' } }, job });
  const lines = () => panel.got('composer.notice').filter((m) => m.action === 'fork' && m.text);
  try {
    takeOut();
    await waitFor(() => lines().length > 0, 'the line');
    assert.equal(lines()[0].text, 'This session still uses the old login. To use the new one, continue in a copy');
    assert.equal(await watches[0].tell(sid(1)), true);
    change();
    await new Promise((resolve) => setImmediate(resolve));
    await t.panels.login.queue;
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual([lines().length, offers(panel).length, sent], [1, 0, []]);
    // A page that comes back has nothing of the one before: the line is said again until it is closed.
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => lines().length === 2, 'the line on the new page');
    panel.send({ v: 1, type: 'login.seen' });
    panel.send({ v: 1, type: 'ready' });
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(lines().length, 2);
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
