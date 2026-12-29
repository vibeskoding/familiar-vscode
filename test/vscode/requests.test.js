'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { handleRequest } = require('../../src/vscode/requests');

const SESSION_ID = '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
const ROOT = path.parse(process.cwd()).root;
const FOLDER = path.join(ROOT, 'work', 'app');
const ELSEWHERE = path.join(ROOT, 'work', 'other');

/** Deps that record what a request did; `listing` is the sessions the current listing shows. */
function deps({ trusted = true, listing = [], tabs = [] } = {}) {
  const calls = { open: [], focus: [], newChat: 0, lookups: [] };
  return {
    calls,
    trusted: () => trusted,
    folders: () => [FOLDER],
    knownSession: async (id) => { calls.lookups.push(id); return listing.find((s) => s.sessionId === id); },
    chatTabs: () => tabs,
    focusTab: async (tab) => { calls.focus.push(tab.label); },
    openNewChat: async () => { calls.newChat += 1; },
    open: async (s) => { calls.open.push(s.sessionId); },
  };
}

test('open acts on a listed session whose folder is open in this window', async () => {
  const d = deps({ listing: [{ sessionId: SESSION_ID, cwd: FOLDER }] });
  await handleRequest({ action: 'open', sessionId: SESSION_ID, folder: FOLDER }, d);
  assert.deepEqual(d.calls.open, [SESSION_ID]);
});

test('open ignores a session the listing does not show', async () => {
  const d = deps({ listing: [] });
  await handleRequest({ action: 'open', sessionId: SESSION_ID, folder: FOLDER }, d);
  assert.deepEqual(d.calls.open, []);
});

test('open ignores a listed session whose folder is not open here, even when the request names an open folder', async () => {
  const d = deps({ listing: [{ sessionId: SESSION_ID, cwd: ELSEWHERE }] });
  await handleRequest({ action: 'open', sessionId: SESSION_ID, folder: FOLDER }, d);
  assert.deepEqual(d.calls.open, []);
});

test('open ignores an invalid session id without even looking it up', async () => {
  const d = deps({ listing: [{ sessionId: '../../x', cwd: FOLDER }] });
  for (const sessionId of ['../../x', '', undefined, 42, `${SESSION_ID}0`, SESSION_ID.slice(1)]) {
    await handleRequest({ action: 'open', sessionId, folder: FOLDER }, d);
  }
  assert.deepEqual(d.calls.open, []);
  assert.deepEqual(d.calls.lookups, []);
});

test('focus raises an existing chat tab and never creates one', async () => {
  const d = deps({ tabs: [{ label: 'Fix the login bug' }] });
  await handleRequest({ action: 'focus', name: 'Fix the login bug', folder: FOLDER }, d);
  await handleRequest({ action: 'focus', name: 'No such tab', folder: FOLDER }, d);
  await handleRequest({ action: 'focus', folder: FOLDER }, d);
  await handleRequest({ action: 'focus', name: { label: 'Fix the login bug' }, folder: FOLDER }, d);
  assert.deepEqual(d.calls.focus, ['Fix the login bug']);
  assert.equal(d.calls.newChat, 0);
  assert.deepEqual(d.calls.open, []);
});

test('focus raises no tab when two chats have the title', async () => {
  const d = deps({ tabs: [{ label: 'Chat' }, { label: 'Other' }, { label: 'Chat' }] });
  await handleRequest({ action: 'focus', name: 'Chat', folder: FOLDER }, d);
  assert.deepEqual(d.calls.focus, []);
  await handleRequest({ action: 'focus', name: 'Other', folder: FOLDER }, d);
  assert.deepEqual(d.calls.focus, ['Other']);
});

test('new starts a chat only in a trusted workspace', async () => {
  const trusted = deps({ trusted: true });
  await handleRequest({ action: 'new', folder: FOLDER }, trusted);
  assert.equal(trusted.calls.newChat, 1);
  const restricted = deps({ trusted: false });
  await handleRequest({ action: 'new', folder: FOLDER }, restricted);
  assert.equal(restricted.calls.newChat, 0);
});

test('an unknown action does nothing', async () => {
  const d = deps({ listing: [{ sessionId: SESSION_ID, cwd: FOLDER }], tabs: [{ label: 'x' }] });
  for (const action of ['stop', 'kill', 'delete', 'rm', 'respawn', undefined, '__proto__']) {
    await handleRequest({ action, sessionId: SESSION_ID, name: 'x', folder: FOLDER }, d);
  }
  assert.deepEqual([d.calls.open, d.calls.focus, d.calls.newChat], [[], [], 0]);
});
