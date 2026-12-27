'use strict';
// The host's side of the copies on the client: names that tell nothing, which copies may go, and Clear Saved Chats.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup, tempDir, writeJsonl, user } = require('../core/helpers');
const { ClientCopies, CLEARED_KEY } = require('../../src/vscode/client-copies');
const trash = require('../../src/core/trash');

test.after(cleanup);

const sid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function make({ configDir = path.join(tempDir('test-copies-'), 'claude'), origin } = {}) {
  const posts = [];
  const kept = new Map();
  const memento = { get: (key) => kept.get(key), update: async (key, value) => { kept.set(key, value); } };
  const copies = new ClientCopies({ configDir, memento, form: '1.0.0', post: (entry, message) => posts.push([entry, message]), ...(origin ? { origin } : {}) });
  return { copies, posts, memento, configDir };
}

test('a name says neither the session nor the machine, is the same each time, and differs per chat and per machine', () => {
  const { copies } = make({ origin: ['host-a', 'me', '/c'] });
  const other = make({ origin: ['host-b', 'me', '/c'] }).copies;
  const key = copies.keyOf(sid(1));
  assert.equal(key, copies.keyOf(sid(1)));
  assert.notEqual(key, copies.keyOf(sid(2)));
  assert.equal(key.slice(0, 8), copies.keyOf(sid(2)).slice(0, 8), 'chats of one machine share their start');
  assert.notEqual(key.slice(0, 8), other.keyOf(sid(1)).slice(0, 8));
  assert.ok(!key.includes(sid(1).slice(0, 8)) && !key.includes('host'));
  assert.equal(copies.keyOf(undefined), undefined);
});

test('a new session has no copy and files its messages under its draft', () => {
  const { copies } = make();
  assert.deepEqual(copies.pageFacts({ draftId: 'd1' }), { chat: undefined, draft: 'draft:d1', form: '1.0.0', since: 0 });
  assert.equal(copies.pageFacts({ sessionId: sid(1), draftId: 'd1' }).draft, undefined);
  assert.equal(copies.pageFacts({ sessionId: sid(1) }, 'draft:d1').draft, 'draft:d1', 'a tab that was one has both names');
});

test('only copies of sessions that are gone go; one in the trash can come back and stays', async () => {
  const { copies, posts, configDir } = make();
  const dir = path.join(configDir, 'projects', '-w');
  const file = path.join(dir, `${sid(1)}.jsonl`);
  writeJsonl(file, [user('hi')]);
  writeJsonl(path.join(dir, `${sid(2)}.jsonl`), [user('hi')]);
  await copies.check('e', [copies.keyOf(sid(1)), copies.keyOf(sid(2))]);
  assert.deepEqual(posts, [], 'both are there');
  await trash.executeDelete(await trash.planDelete({ configDir, sessionId: sid(1), cwd: path.resolve('/w') }), { isRunning: async () => false });
  assert.equal(fs.existsSync(file), false);
  await copies.check('e', [copies.keyOf(sid(1)), copies.keyOf(sid(2)), copies.keyOf(sid(3))]);
  assert.deepEqual(posts.map(([, m]) => m.keys), [[copies.keyOf(sid(3))]]);
});

test('a folder that cannot be read answers nothing: no copy goes on a guess', async () => {
  const { copies, posts } = make();
  await assert.rejects(copies.check('e', [copies.keyOf(sid(1))]));
  assert.deepEqual(posts, []);
});

test('Clear reaches every open page, and pages that start later take nothing from before', async () => {
  const { copies, posts, memento } = make();
  const before = Date.now();
  await copies.clear(['a', 'b']);
  assert.deepEqual(posts.map(([entry, m]) => [entry, m.type, m.all]), [['a', 'copies.drop', true], ['b', 'copies.drop', true]]);
  assert.ok(memento.get(CLEARED_KEY) >= before);
  assert.equal(copies.pageFacts({ sessionId: sid(1) }).since, memento.get(CLEARED_KEY));
});
