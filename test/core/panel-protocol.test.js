'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const protocol = require('../../src/core/panel-protocol');
const copy = require('../../src/core/panel-copy');

const SID = '00000000-0000-4000-8000-000000000001';
// An absolute folder in the notation of the machine the test runs on (`/work/docs` is not absolute on Windows).
const CWD = path.resolve('/work/docs');
const state = (extra = {}) => ({ v: 1, sessionId: SID, title: 'Docs sweep', cwd: CWD, bookmarksOpen: false, ...extra });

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

// ---------- schemas ----------

test('check: every spec kind accepts what it describes and refuses its edges', () => {
  const { check } = protocol;
  assert.equal(check('boolean', true) && check('boolean', false), true);
  for (const bad of [0, 'true', null, undefined]) assert.equal(check('boolean', bad), false, String(bad));
  assert.equal(check('string', 'x'.repeat(4096)), true);
  assert.equal(check('string', 'x'.repeat(4097)), false, 'limit + 1');
  assert.equal(check({ string: 3 }, 'abc'), true);
  assert.equal(check({ string: 3 }, 'abcd'), false);
  assert.equal(check('uuid', SID) && !check('uuid', 'nope'), true);
  assert.equal(check({ int: [0, 1000] }, 0) && check({ int: [0, 1000] }, 1000), true);
  for (const bad of [-1, 1001, 1.5, '5', NaN]) assert.equal(check({ int: [0, 1000] }, bad), false, String(bad));
  assert.equal(check({ enum: ['a', 'b'] }, 'a'), true);
  assert.equal(check({ enum: ['a', 'b'] }, 'c'), false);
  assert.equal(check({ nullable: 'object' }, null) && check({ nullable: 'object' }, {}), true);
  assert.equal(check({ nullable: 'object' }, undefined), false);
  assert.equal(check({ optional: 'boolean' }, undefined) && check({ optional: 'boolean' }, true), true);
  assert.equal(check({ optional: 'boolean' }, 'x'), false);
  assert.equal(check({ shape: { a: 'boolean' } }, { a: true, extra: 1 }), true);
  assert.equal(check({ shape: { a: 'boolean' } }, { a: 1 }), false);
  assert.equal(check({ shape: { a: 'boolean' } }, null), false);
  for (const unknown of ['constructor', 'toString', '__proto__', undefined, null, 5, {}, { bogus: 1 }]) assert.equal(check(unknown, {}), false, `unknown spec ${String(unknown)}`);
});

test('every schema of the protocol uses only specs that exist (a typo shows here)', () => {
  const probe = (spec) => protocol.check(spec, {}) || protocol.check(spec, null) || protocol.check(spec, 'x') || protocol.check(spec, true) || protocol.check(spec, 0) || protocol.check(spec, undefined);
  for (const [type, schema] of [...Object.entries(protocol.INBOUND), ...Object.entries(protocol.OUTBOUND)]) {
    for (const [key, spec] of Object.entries(schema)) assert.ok(probe(spec) || spec.enum || spec.shape || spec.array, `${type}.${key} has a known spec`);
  }
});

test('host messages: each type validates its payload; init and controls carry the button states', () => {
  const controls = { addDir: 'soon', newChat: 'enabled' };
  assert.deepEqual(protocol.message('controls', controls), { ...controls, v: 1, type: 'controls' });
  const init = protocol.message('init', { state: { v: 1 }, diff: null, controls, extra: 'dropped' });
  assert.deepEqual(Object.keys(init).sort(), ['controls', 'diff', 'state', 'type', 'v']);
  assert.throws(() => protocol.message('controls', { addDir: 'maybe', newChat: 'enabled' }), /does not fit its schema/);
  assert.throws(() => protocol.message('controls', { addDir: 'soon' }), /does not fit its schema/);
  assert.throws(() => protocol.message('title', { title: 'x'.repeat(protocol.MAX_TITLE_CHARS + 1) }), /does not fit/);
  assert.doesNotThrow(() => protocol.message('title', { title: 'x'.repeat(protocol.MAX_TITLE_CHARS) }));
  assert.throws(() => protocol.message('diff', { diff: 'text' }), /does not fit/);
  assert.throws(() => protocol.message('constructor'), /unknown host message type/);
  assert.throws(() => protocol.message(undefined), /unknown host message type/);
});

test('parseInbound reads own properties only (an inherited key is not something the sender wrote)', () => {
  const inherited = Object.create({ open: true });
  inherited.v = 1;
  inherited.type = 'bookmarks.toggle';
  assert.deepEqual(protocol.parseInbound(inherited), { ok: false, reason: 'payload' });
});

// ---------- state versions ----------

test('migrate: an older state is brought up one version at a time; a missing or wrong step refuses', () => {
  const steps = { 0: (state) => ({ ...state, v: 1, title: state.name, name: undefined }) };
  const old = { v: 0, sessionId: SID, name: 'Docs sweep', bookmarksOpen: true };
  const restored = protocol.parseState(old, { migrations: steps });
  assert.deepEqual(restored, { v: 1, sessionId: SID, title: 'Docs sweep', bookmarksOpen: true });
  assert.equal(protocol.parseState(old), undefined, 'no step for version 0: the tab cannot be trusted');
  assert.equal(protocol.parseState(old, { migrations: { 0: (state) => ({ ...state, v: 5 }) } }), undefined, 'a step must move up by exactly one');
  assert.equal(protocol.parseState(old, { migrations: { 0: () => 'not a state' } }), undefined);
  assert.equal(protocol.parseState(old, { migrations: { 0: (state) => ({ ...state, v: 0 }) } }), undefined, 'a step that stays put cannot loop');
  assert.equal(protocol.parseState({ ...old, v: 2 }, { migrations: steps }), undefined, 'a newer state (a downgrade) is not understood');
});

test('migrate: a migrated state is validated like any other (a bad id after the step is refused)', () => {
  const steps = { 0: (state) => ({ ...state, v: 1, sessionId: 'broken' }) };
  assert.equal(protocol.parseState({ v: 0, sessionId: SID, title: 't' }, { migrations: steps }), undefined);
  assert.deepEqual(Object.keys(protocol.MIGRATIONS), [], 'no migration is defined yet: add one with the first bump of STATE_VERSION');
  for (const bad of [{ v: -1 }, { v: 0.5 }, { v: '0' }, { v: NaN }]) assert.equal(protocol.parseState({ ...bad, sessionId: SID, title: 't' }, { migrations: { 0: (x) => ({ ...x, v: 1 }) } }), undefined, JSON.stringify(bad));
});

test('check: an array spec takes a plain array of at most max items that each fit', () => {
  const spec = { array: { int: [0, 9] }, max: 3 };
  assert.equal(protocol.check(spec, []), true);
  assert.equal(protocol.check(spec, [0, 9, 5]), true);
  assert.equal(protocol.check(spec, [0, 1, 2, 3]), false, 'max + 1');
  assert.equal(protocol.check(spec, [10]), false, 'an item that does not fit');
  for (const bad of [undefined, null, 'x', {}, { length: 1, 0: 1 }, 5]) assert.equal(protocol.check(spec, bad), false, String(bad));
});

test('history: the page asks with words and a row number only, and the host answers with at most 100 rows', () => {
  assert.deepEqual(protocol.parseInbound({ v: 1, type: 'history.query', query: 'docs', extra: 1 }).msg, { v: 1, type: 'history.query', query: 'docs' });
  assert.deepEqual(protocol.parseInbound({ v: 1, type: 'history.query', query: '' }).ok, true);
  assert.equal(protocol.parseInbound({ v: 1, type: 'history.query', query: 'x'.repeat(201) }).reason, 'payload');
  assert.equal(protocol.parseInbound({ v: 1, type: 'history.query' }).reason, 'payload');
  assert.deepEqual(protocol.parseInbound({ v: 1, type: 'history.choose', n: 99 }).ok, true);
  for (const n of [-1, 100, 1.5, '1', null, undefined, NaN]) assert.equal(protocol.parseInbound({ v: 1, type: 'history.choose', n }).ok, false, String(n));
  assert.equal(protocol.parseInbound({ v: 1, type: 'history.choose', n: 0, sessionId: SID }).msg.sessionId, undefined, 'the page never names a session');
  assert.equal(protocol.parseInbound({ v: 1, type: 'history.close' }).ok, true);
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ n: i, label: `s${i}`, time: '5m', folder: 'docs' }));
  const answer = (extra) => protocol.message('history', { query: '', state: 'ready', total: 100, rows: rows(100), ...extra });
  assert.equal(answer().rows.length, 100);
  assert.throws(() => answer({ rows: rows(101) }), /does not fit/);
  assert.throws(() => answer({ state: 'done' }), /does not fit/);
  assert.throws(() => answer({ rows: [{ n: 0, label: 'x'.repeat(201), time: '', folder: '' }] }), /does not fit/);
  assert.throws(() => answer({ rows: [{ n: 100, label: 'x', time: '', folder: '' }] }), /does not fit/);
  assert.deepEqual(protocol.message('history', { query: 'q', state: 'loading', total: 0, rows: [] }).rows, []);
});

test('the state message carries the whole state for the page to save', () => {
  assert.deepEqual(protocol.message('state', { state: state({ jobId: 'aa000001' }) }), { state: state({ jobId: 'aa000001' }), v: 1, type: 'state' });
  assert.throws(() => protocol.message('state', { state: 'x' }), /does not fit/);
});

test('parseState: a job id is kept for a session, refused for a draft or when it is not a job id', () => {
  assert.equal(protocol.parseState(state({ jobId: 'aa000001' })).jobId, 'aa000001');
  assert.equal(protocol.parseState(state()).jobId, undefined, 'optional: an older tab has none');
  for (const jobId of ['', 'xyz', 'aa', 'a'.repeat(65), 5, null, '../x', 'aa000001 --x']) assert.equal(protocol.parseState(state({ jobId })), undefined, String(jobId));
  assert.equal(protocol.parseState({ v: 1, draftId: 'n1', title: 'New session', jobId: 'aa000001', bookmarksOpen: false }), undefined);
});

test('events: the new typed events keep their type', () => {
  for (const type of ['chat.started', 'session.followed', 'session.moved']) assert.ok(Object.values(protocol.EVENTS).includes(type), type);
});
