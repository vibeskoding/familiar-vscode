'use strict';
// A change of the login files is noticed by the watcher and what depends on the login is read again; what Familiar starts gets no left-over credential.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { cleanup, tempDir } = require('../core/helpers');
const { setup } = require('./panel-fixture');
const { PlanUsage } = require('../../src/core/plan-usage');
const loginEnv = require('../../src/core/login-env');
const host = require('../../src/core/host');

test.afterEach(() => loginEnv.setStale([]));
test.after(cleanup);

test('a new stored login: the model list is asked again, the limits dropped, the session list refreshed', async () => {
  const dir = tempDir('test-login-panel-');
  let account = { how: 'claude', source: 'claude.ai', email: 'one@example.test' };
  const asked = { count: 0 };
  const planUsage = new PlanUsage({
    claudePath: () => '/fake/claude', dir: path.join(dir, 'cli-account'), file: path.join(dir, 'plan-usage.json'), configDir: dir, cliVersion: () => '2.1.357',
    prepare: async (folder) => folder, account: async () => { asked.count += 1; return account; },
  });
  let resets = 0;
  planUsage.onChange(() => { resets += 1; });
  const forced = [];
  const capabilities = { refresh: async (options = {}) => { if (options.force) forced.push(true); }, snapshot: () => undefined, onChange: () => () => {}, dispose: () => {} };
  let changed = 0;
  const t = setup({ planUsage, configDir: dir, capabilities, loginChanged: () => { changed += 1; } });
  try {
    const watcher = t.fake.state.watchers.find((w) => String(w.pattern.pattern).includes('.credentials.json'));
    assert.ok(watcher, 'the login files are watched');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(asked.count, 0, 'nothing is asked while nothing changed');
    fs.writeFileSync(path.join(dir, '.credentials.json'), '{}');
    watcher.created.fire();
    await waitFor(() => changed === 1, 'the refresh after the change');
    assert.deepEqual([forced.length, asked.count], [1, 1]);
    assert.ok(resets >= 1);
    account = { ...account, email: 'two@example.test' };
    fs.utimesSync(path.join(dir, '.credentials.json'), 1000, 1000);
    watcher.changed.fire();
    await waitFor(() => changed === 2, 'the refresh after another account');
  } finally {
    t.cleanup();
  }
});

test('a new stored login: no tab keeps the plugin panel read under the one before', async () => {
  const dir = tempDir('test-login-panel-');
  const planUsage = new PlanUsage({
    claudePath: () => '/fake/claude', dir: path.join(dir, 'cli-account'), file: path.join(dir, 'plan-usage.json'), configDir: dir, cliVersion: () => '2.1.357',
    prepare: async (folder) => folder, account: async () => ({ how: 'claude', source: 'claude.ai', email: 'one@example.test' }),
  });
  const t = setup({ planUsage, configDir: dir });
  try {
    const panel = await t.open(1);
    const [entry] = t.panels.entries.values();
    const blocks = () => panel.got('transcript.pluginPanel').map((message) => message.blocks.length);
    t.panels.stream.keepPanel(entry, { blocks: [{ kind: 'text', text: 'of the old login' }] }, { sessionId: entry.state.sessionId, jobId: entry.state.jobId });
    assert.deepEqual(blocks(), [1]);
    const watcher = t.fake.state.watchers.find((w) => String(w.pattern.pattern).includes('.credentials.json'));
    fs.writeFileSync(path.join(dir, '.credentials.json'), '{}');
    watcher.created.fire();
    await waitFor(() => blocks().at(-1) === 0, 'the panel taken away');
    assert.equal(entry.pluginPanel, undefined);
  } finally {
    t.cleanup();
  }
});

test('what Familiar starts gets no left-over credential; a terminal is told to drop it', async () => {
  const before = process.env.ANTHROPIC_AUTH_TOKEN;
  process.env.ANTHROPIC_AUTH_TOKEN = 'made-up';
  const show = () => host.run(process.execPath, ['-e', 'process.stdout.write(String(process.env.ANTHROPIC_AUTH_TOKEN))']);
  try {
    assert.equal(await show(), 'made-up', 'one the user exports stays');
    loginEnv.setStale(['ANTHROPIC_AUTH_TOKEN']);
    assert.equal(await show(), 'undefined');
    assert.equal(process.env.ANTHROPIC_AUTH_TOKEN, 'made-up', 'the extension host keeps its own environment');
    assert.deepEqual(loginEnv.terminalEnv(undefined), { ANTHROPIC_AUTH_TOKEN: null });
  } finally {
    if (before === undefined) delete process.env.ANTHROPIC_AUTH_TOKEN;
    else process.env.ANTHROPIC_AUTH_TOKEN = before;
  }
});
