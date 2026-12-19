'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Store } = require('../../src/vscode/store');

/** A memento like VS Code's: get, update (undefined deletes) and keys. */
function memento() {
  const map = new Map();
  return {
    map,
    get: (k) => map.get(k),
    keys: () => [...map.keys()],
    update: async (k, v) => { if (v === undefined) map.delete(k); else map.set(k, v); },
  };
}

test('an empty store has no groups, assignments or marks', () => {
  assert.deepEqual(new Store(memento()).get(), { groups: [], assign: {}, archived: {}, unarchivedAt: {}, alias: {} });
});

test('groups, assignments and marks round-trip', async () => {
  const store = new Store(memento());
  await store.update((s) => { s.groups.push('backend'); s.assign['id:1'] = 'backend'; s.archived['id:2'] = 123; s.unarchivedAt['id:3'] = 456; });
  assert.deepEqual(store.get(), { groups: ['backend'], assign: { 'id:1': 'backend' }, archived: { 'id:2': 123 }, unarchivedAt: { 'id:3': 456 }, alias: {} });
});

test('two windows changing different sessions do not overwrite each other', async () => {
  const shared = memento();
  const windowA = new Store(shared);
  const windowB = new Store(shared);
  const seenByB = windowB.get();
  await windowA.update((s) => { s.archived['id:1'] = 1; });
  // Window B decides from a state read before A wrote; only its own key changes.
  await windowB.update((s) => { s.assign['id:2'] = 'g'; });
  assert.deepEqual(seenByB.archived, {});
  assert.deepEqual(windowA.get().archived, { 'id:1': 1 });
  assert.deepEqual(windowA.get().assign, { 'id:2': 'g' });
});

test('only altered keys are written, and deleting a key removes it', async () => {
  const shared = memento();
  const store = new Store(shared);
  await store.update((s) => { s.assign.a = 'g'; s.assign.b = 'g'; });
  const writes = [];
  const original = shared.update;
  shared.update = async (k, v) => { writes.push([k, v]); return original(k, v); };
  await store.update((s) => { delete s.assign.a; });
  assert.deepEqual(writes, [['familiar.assign.a', undefined]]);
  assert.deepEqual(store.get().assign, { b: 'g' });
  writes.length = 0;
  await store.update(() => undefined);
  assert.deepEqual(writes, [], 'a no-op change writes nothing');
});

test('renaming a group moves its assignments, deleting one leaves its sessions ungrouped', async () => {
  const store = new Store(memento());
  await store.update((s) => { s.groups = ['old', 'keep']; s.assign.x = 'old'; s.assign.y = 'keep'; });
  await store.update((s) => {
    s.groups = s.groups.map((g) => (g === 'old' ? 'new' : g));
    for (const k of Object.keys(s.assign)) if (s.assign[k] === 'old') s.assign[k] = 'new';
  });
  assert.deepEqual(store.get().assign, { x: 'new', y: 'keep' });
  await store.update((s) => {
    s.groups = s.groups.filter((g) => g !== 'new');
    for (const k of Object.keys(s.assign)) if (s.assign[k] === 'new') delete s.assign[k];
  });
  assert.deepEqual(store.get(), { groups: ['keep'], assign: { y: 'keep' }, archived: {}, unarchivedAt: {}, alias: {} });
});

test('keys of other extensions or of the same prefix without a dot are ignored', () => {
  const shared = memento();
  shared.map.set('other.assign.x', 'g');
  shared.map.set('familiar.assignx', 'g');
  shared.map.set('familiar.groups', ['g']);
  assert.deepEqual(new Store(shared).get(), { groups: ['g'], assign: {}, archived: {}, unarchivedAt: {}, alias: {} });
});

test('folder aliases are keyed by the folder path, shared by every window, and reset by deleting the key', async () => {
  const shared = memento();
  const windowA = new Store(shared);
  const windowB = new Store(shared);
  await windowA.update((s) => { s.alias['/w/repo'] = 'Billing'; });
  await windowB.update((s) => { s.alias['C:\\w\\other'] = 'Other'; });
  assert.deepEqual(windowA.get().alias, { '/w/repo': 'Billing', 'C:\\w\\other': 'Other' });
  assert.equal(shared.map.get('familiar.alias./w/repo'), 'Billing');
  await windowB.update((s) => { delete s.alias['/w/repo']; });
  assert.deepEqual(windowA.get().alias, { 'C:\\w\\other': 'Other' });
  assert.equal(shared.map.has('familiar.alias./w/repo'), false);
});
