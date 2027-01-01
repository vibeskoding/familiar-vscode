'use strict';
// The line about a removed login: said once per session and login change, after a message went out, and nothing is ever run for it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('../core/helpers');
const { LoginHeld } = require('../../src/vscode/login-held');
const { createFake, installFake } = require('./fake-vscode');

test.after(cleanup);

const SID = '00000000-0000-4000-8000-000000000001';
const JOB = 'aa000001';
const REMOVED_AT = Date.parse('2027-01-01T11:00:00Z');

/** A watch on a scratch config folder with one background job of the session; `said` is what it put into the chat, `listed` how often it listed. */
function world({ createdAt = '2027-01-01T10:00:00Z', removed = ['ANTHROPIC_AUTH_TOKEN'], trusted = true, shown = true, rows, record } = {}) {
  const configDir = tempDir('test-login-held-');
  const dir = path.join(configDir, 'jobs', JOB);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), record ?? JSON.stringify({ createdAt, providerEnv: { CLAUDE_BG_SESSION_CREDENTIAL: 'env-token' } }));
  const w = { configDir, said: [], listed: 0, shown };
  w.held = new LoginHeld({
    configDir, trusted: () => trusted,
    removedSince: (since) => (REMOVED_AT > since ? removed : []),
    agents: { listLight: async () => { w.listed += 1; return rows ? rows() : [{ id: JOB, kind: 'background', sessionId: SID, pid: 7 }]; } },
    say: (sessionId) => { if (w.shown) w.said.push(sessionId); return w.shown; },
  });
  return w;
}

test('a session with a removed login says so once, for looks side by side too, and again after the next change', async () => {
  const w = world();
  assert.deepEqual(await Promise.all([w.held.tell(SID), w.held.tell(SID)]), [true, true]);
  assert.equal(await w.held.tell(SID), true);
  assert.deepEqual([w.said, w.listed], [[SID], 2], 'not listed again once it is said');
  w.held.forget();
  assert.equal(await w.held.tell(SID), true);
  assert.deepEqual(w.said, [SID, SID]);
});

test('a new page is told again, until the line was answered or closed', async () => {
  const w = world();
  await w.held.tell(SID);
  assert.equal(await w.held.again(SID), true);
  assert.deepEqual(w.said, [SID, SID]);
  w.held.close(SID);
  assert.equal(await w.held.again(SID), true);
  assert.equal(await w.held.tell(SID), true);
  assert.equal(w.said.length, 2);
  w.held.forget();
  await w.held.tell(SID);
  assert.equal(w.said.length, 3, 'another change is another line');
});

test('with no chat on screen it is not said, and it is said once one is', async () => {
  const w = world({ shown: false });
  assert.equal(await w.held.tell(SID), true);
  w.shown = true;
  await w.held.tell(SID);
  await w.held.tell(SID);
  assert.deepEqual(w.said, [SID]);
});

test('nothing removed or Restricted Mode: nothing is listed', async () => {
  for (const options of [{ removed: [] }, { trusted: false }]) {
    const w = world(options);
    assert.equal(await w.held.tell(SID), false);
    assert.deepEqual([w.listed, w.said], [0, []], JSON.stringify(options));
  }
});

test('a newer job, no background job, an unreadable record or a failing listing: nothing is said', async () => {
  const cases = [
    { createdAt: '2027-01-01T11:30:00Z' }, { rows: () => [] }, { rows: () => [{ id: JOB, kind: 'interactive', sessionId: SID }] }, { record: '{ not json' },
    { rows: () => { throw new Error('no listing'); } },
  ];
  for (const options of cases) {
    const w = world(options);
    assert.equal(await w.held.tell(SID), false);
    assert.deepEqual(w.said, [], JSON.stringify(options));
  }
});

test('a message that went out asks for the line; one that did not does not', async () => {
  const hook = installFake(createFake({}));
  const { PanelInput } = require('../../src/vscode/input');
  const { Lifecycle } = require('../../src/vscode/lifecycle');
  const life = new Lifecycle();
  const input = new PanelInput({ life, claudePath: () => process.execPath, agents: { list: async () => [] }, configDir: world().configDir, folders: () => [], onDelivery() {}, onStep() {}, platform: 'linux' });
  try {
    const asked = [];
    input.useLoginNotice({ tell: async (sessionId) => asked.push(sessionId) });
    for (const [status, times] of [['sent', 1], ['queued', 1], ['unconfirmed', 1], ['refused', 0], ['noLive', 0], ['failed', 0], ['detach', 0]]) {
      asked.length = 0;
      input.channel.send = async () => ({ status });
      assert.deepEqual(await input.send(SID, 'hi', {}), { status });
      assert.equal(asked.length, times, status);
    }
  } finally {
    input.dispose();
    life.dispose();
    hook.uninstall();
  }
});
