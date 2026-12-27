'use strict';
// The rules of the client's copy that need no browser (src/webview/chat-copy.js, src/core/client-store.js); drawing and storing are in test/page/local-first.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { restingSession, overBudget } = require('../../src/webview/chat-copy');
const { storeScript } = require('../../src/core/client-store');

test('over the budget the copies opened longest ago go, as many as needed, never the open one', () => {
  const sizes = [{ key: 'new', bytes: 40, used: 9 }, { key: 'old', bytes: 40, used: 1 }, { key: 'mid', bytes: 40, used: 5 }];
  assert.deepEqual(overBudget(sizes, 'new', 120), [], 'exactly the budget fits');
  assert.deepEqual(overBudget(sizes, 'new', 119), ['old']);
  assert.deepEqual(overBudget(sizes, 'new', 79), ['old', 'mid']);
  assert.deepEqual(overBudget(sizes, 'old', 79), ['mid', 'new'], 'the open one stays, however old');
  assert.deepEqual(overBudget(sizes, 'new', 0), ['old', 'mid']);
  assert.deepEqual(overBudget([], 'x', 0), []);
});

test('a kept footer never says that the session works or waits', () => {
  const kept = restingSession({ type: 'composer.session', working: true, waiting: true, compacting: true, compactQueued: true, effortAsk: { to: 'high' }, modePending: true, agents: 3, tasks: 2, clock: { visible: true, state: 'warn', minutes: 4 }, model: 'opus' });
  for (const key of ['working', 'waiting', 'compacting', 'compactQueued', 'modePending']) assert.equal(kept[key], false, key);
  assert.deepEqual([kept.agents, kept.tasks, kept.effortAsk, kept.clock.visible], [0, 0, null, false]);
  assert.equal(kept.model, 'opus', 'what does not run out stays');
});

/** Run the head script against a window whose IndexedDB is `indexedDB`. */
const run = (indexedDB, facts = { chat: 'c', form: '1', since: 0 }) => {
  const window = { indexedDB, setTimeout };
  vm.runInNewContext(storeScript(facts), { window });
  return window.familiarStore;
};

test('a page without a usable database starts as one without a copy', async () => {
  for (const indexedDB of [undefined, { open() { throw new Error('denied'); } }, { open() { const r = {}; setImmediate(() => r.onerror()); return r; } }, { open: () => ({}) }]) {
    const store = run(indexedDB);
    assert.deepEqual(JSON.parse(JSON.stringify(await store.ready)), {});
    assert.deepEqual(JSON.parse(JSON.stringify(await store.start)), { copy: null, sent: [] });
  }
});

test('nothing in the facts can end the script of the head', () => {
  assert.equal(storeScript({ chat: '</script><script>', form: '1', since: 0 }).includes('</script>'), false);
});
