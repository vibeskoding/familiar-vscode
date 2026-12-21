'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const protocol = require('../../src/core/panel-protocol');
const copy = require('../../src/core/panel-copy');

const SID = '00000000-0000-4000-8000-000000000001';
const state = (extra = {}) => ({ v: 1, sessionId: SID, title: 'Docs sweep', cwd: '/work/docs', bookmarksOpen: false, ...extra });

test('message: every host message carries the protocol version and its type, and an unknown type is refused', () => {
  assert.deepEqual(protocol.message('title', { title: 'x' }), { title: 'x', v: protocol.PROTOCOL_VERSION, type: 'title' });
  assert.throws(() => protocol.message('nope'), /unknown host message type/);
  const spoof = protocol.message('diff', { diff: null, v: 99, type: 'evil' });
  assert.equal(spoof.v, protocol.PROTOCOL_VERSION, 'a payload cannot overwrite the version');
  assert.equal(spoof.type, 'diff', 'a payload cannot overwrite the type');
});

test('parseInbound: accepts each known type, positive cases', () => {
  for (const type of ['ready', 'diff.open', 'history.open', 'addDir.pick', 'chat.new']) {
    assert.deepEqual(protocol.parseInbound({ v: 1, type }), { ok: true, msg: { v: 1, type } }, type);
  }
  assert.deepEqual(protocol.parseInbound({ v: 1, type: 'bookmarks.toggle', open: true }).msg, { v: 1, type: 'bookmarks.toggle', open: true });
  assert.deepEqual(protocol.parseInbound({ v: 1, type: 'bookmarks.toggle', open: false }).msg.open, false);
});

test('parseInbound: refuses what is not a message of this version (negative cases, each with its reason)', () => {
  const reason = (raw) => protocol.parseInbound(raw).reason;
  for (const raw of [undefined, null, 'ready', 7, [], [{ v: 1, type: 'ready' }]]) assert.equal(reason(raw), 'shape', JSON.stringify(raw));
  for (const v of [undefined, 0, 2, '1', null, 1.5]) assert.equal(reason({ v, type: 'ready' }), 'version', String(v));
  for (const type of [undefined, 42, '', 'init', 'READY', 'constructor', '__proto__', 'toString', 'hasOwnProperty']) assert.equal(reason({ v: 1, type }), 'type', String(type));
  for (const open of [undefined, null, 'true', 1, 0, {}]) assert.equal(reason({ v: 1, type: 'bookmarks.toggle', open }), 'payload', String(open));
});

test('parseInbound: keys the type does not declare are dropped, never passed on (a path or id from the webview is not trusted)', () => {
  const out = protocol.parseInbound({ v: 1, type: 'addDir.pick', path: '/etc', sessionId: SID, __proto__: { polluted: true } });
  assert.deepEqual(out.msg, { v: 1, type: 'addDir.pick' });
  assert.equal(({}).polluted, undefined);
});

test('parseState: a valid session state round-trips; unknown keys are dropped', () => {
  assert.deepEqual(protocol.parseState(state({ extra: 'x' })), state());
  assert.deepEqual(protocol.parseState(state({ bookmarksOpen: true })).bookmarksOpen, true);
  assert.equal(protocol.parseState(state({ bookmarksOpen: 'yes' })).bookmarksOpen, false, 'only a real true opens the pane');
});

test('parseState: a draft (new chat) state has a draft id and no session id; a missing cwd is allowed', () => {
  const draft = protocol.parseState({ v: 1, draftId: 'd1_a-B', title: 'New chat', bookmarksOpen: false });
  assert.deepEqual(draft, { v: 1, draftId: 'd1_a-B', title: 'New chat', bookmarksOpen: false });
  assert.equal(protocol.keyOfState(draft), 'draft:d1_a-B');
  assert.equal(protocol.keyOfState(protocol.parseState(state())), SID);
});

test('parseState: refuses a state it cannot trust', () => {
  const bad = [
    undefined, null, 'x', [],
    state({ v: 2 }), state({ v: undefined }), state({ v: '1' }),
    state({ sessionId: 'not-a-uuid' }), state({ sessionId: undefined }), state({ draftId: 'd1' }),
    { v: 1, draftId: 'has space', title: 't' }, { v: 1, draftId: '', title: 't' }, { v: 1, draftId: 'x'.repeat(65), title: 't' },
    state({ cwd: 'relative/path' }), state({ cwd: '/a\0b' }), state({ cwd: `/${'a'.repeat(5000)}` }),
    state({ title: 42 }), state({ title: 'x'.repeat(4097) }),
  ];
  for (const raw of bad) assert.equal(protocol.parseState(raw), undefined, JSON.stringify(raw) && JSON.stringify(raw).slice(0, 60));
});

test('parseState: a title is one clean line of at most 200 characters, with a fallback when nothing is left (Unicode, controls, bidi)', () => {
  assert.equal(protocol.parseState(state({ title: ' a\n\u202eb\u0007 ' })).title, 'a b');
  assert.equal(protocol.parseState(state({ title: '日本語 😀' })).title, '日本語 😀');
  assert.equal(protocol.parseState(state({ title: '\u0007\u202e ' })).title, 'session');
  assert.equal(protocol.parseState({ v: 1, draftId: 'd', title: '', bookmarksOpen: false }).title, 'New chat');
  assert.equal(protocol.parseState(state({ title: 'x'.repeat(protocol.MAX_TITLE_CHARS) })).title.length, protocol.MAX_TITLE_CHARS, 'limit');
  assert.equal(protocol.parseState(state({ title: 'x'.repeat(protocol.MAX_TITLE_CHARS + 1) })).title.length, protocol.MAX_TITLE_CHARS, 'limit + 1 is cut');
});

test('event: a typed host event keeps its type', () => {
  assert.deepEqual(protocol.event(protocol.EVENTS.addDirPicked, { path: '/x', type: 'evil' }), { path: '/x', type: 'addDir.picked' });
});

test('copy: fills placeholders, keeps an unfilled one, refuses an unknown key; the webview gets only its keys', () => {
  assert.equal(copy.copy('hdr.diff.tip', { files: 2, folder: 'docs', added: 12, removed: 3 }), '2 files changed in docs: 12 added, 3 removed. Click to review');
  assert.equal(copy.fill('a {x} {y}', { x: 1 }), 'a 1 {y}');
  assert.equal(copy.fill('{constructor}', {}), '{constructor}', 'an inherited key is not a value');
  assert.throws(() => copy.copy('nope.key'), /unknown copy key/);
  const forWebview = copy.webviewCopy();
  assert.deepEqual(Object.keys(forWebview), [...copy.WEBVIEW_KEYS]);
  for (const k of copy.WEBVIEW_KEYS) assert.ok(copy.COPY[k], `${k} exists`);
});

test('copy: no trademark word and no spark shape in a string', () => {
  for (const [key, value] of Object.entries(copy.COPY)) assert.doesNotMatch(value, /claude|anthropic|\u2728|sparkle/i, key);
});
