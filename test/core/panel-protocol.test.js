'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const protocol = require('../../src/core/panel-protocol');
const copy = require('../../src/core/panel-copy');

const SID = '00000000-0000-4000-8000-000000000001';
// An absolute folder in the notation of the machine the test runs on (`/work/docs` is not absolute on Windows).
const CWD = path.resolve('/work/docs');
const state = (extra = {}) => ({ v: 2, sessionId: SID, title: 'Docs sweep', cwd: CWD, bookmarksOpen: false, ...extra });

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
  assert.deepEqual(protocol.parseState(state({ extra: 'x' })), state({ scroll: null }), 'unknown keys are dropped and a missing scroll is null');
  assert.deepEqual(protocol.parseState(state({ bookmarksOpen: true })).bookmarksOpen, true);
  assert.equal(protocol.parseState(state({ bookmarksOpen: 'yes' })).bookmarksOpen, false, 'only a real true opens the pane');
});

test('parseState: a draft (new chat) state has a draft id and no session id; a missing cwd is allowed', () => {
  const draft = protocol.parseState({ v: 2, draftId: 'd1_a-B', title: 'New session', bookmarksOpen: false });
  assert.deepEqual(draft, { v: 2, draftId: 'd1_a-B', title: 'New session', bookmarksOpen: false, scroll: null });
  assert.equal(protocol.keyOfState(draft), 'draft:d1_a-B');
  assert.equal(protocol.keyOfState(protocol.parseState(state())), SID);
});

test('parseState: refuses a state it cannot trust', () => {
  const bad = [
    undefined, null, 'x', [],
    state({ v: 3 }), state({ v: undefined }), state({ v: '2' }),
    state({ sessionId: 'not-a-uuid' }), state({ sessionId: undefined }), state({ draftId: 'd1' }),
    { v: 2, draftId: 'has space', title: 't' }, { v: 2, draftId: '', title: 't' }, { v: 2, draftId: 'x'.repeat(65), title: 't' },
    state({ cwd: 'relative/path' }), state({ cwd: '/a\0b' }), state({ cwd: `/${'a'.repeat(5000)}` }),
    state({ title: 42 }), state({ title: 'x'.repeat(4097) }),
  ];
  for (const raw of bad) assert.equal(protocol.parseState(raw), undefined, JSON.stringify(raw) && JSON.stringify(raw).slice(0, 60));
});

test('parseState: a title is one clean line of at most 200 characters, with a fallback when nothing is left (Unicode, controls, bidi)', () => {
  assert.equal(protocol.parseState(state({ title: ' a\n\u202eb\u0007 ' })).title, 'a b');
  assert.equal(protocol.parseState(state({ title: '日本語 😀' })).title, '日本語 😀');
  assert.equal(protocol.parseState(state({ title: '\u0007\u202e ' })).title, 'session');
  assert.equal(protocol.parseState({ v: 2, draftId: 'd', title: '', bookmarksOpen: false }).title, 'New session');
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
  // `CLAUDE.md` is the name of a file the agent reads, "Claude TUI" is the owner's name for the CLI's own screen (2027-01-02), "What Claude remembers" the reference's label: plain-text references (owner decision 2026-12-22); ids and keys stay free of the word.
  for (const [key, value] of Object.entries(copy.COPY)) assert.doesNotMatch(value.replace(/CLAUDE\.md|Claude TUI|What Claude remembers/g, ''), /claude|anthropic|\u2728|sparkle/i, key);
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
    for (const [key, spec] of Object.entries(schema)) assert.ok(probe(spec) || spec.enum || spec.shape || spec.array || (spec.nullable && (spec.nullable.shape || spec.nullable.enum)), `${type}.${key} has a known spec`);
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
  const steps = { 1: (state) => ({ ...state, v: 2, title: state.name, name: undefined }) };
  const old = { v: 1, sessionId: SID, name: 'Docs sweep', bookmarksOpen: true };
  const restored = protocol.parseState(old, { migrations: steps });
  assert.deepEqual(restored, { v: 2, sessionId: SID, title: 'Docs sweep', bookmarksOpen: true, scroll: null });
  assert.equal(protocol.parseState(old, { migrations: {} }), undefined, 'no step for version 1: the tab cannot be trusted');
  assert.equal(protocol.parseState(old, { migrations: { 1: (state) => ({ ...state, v: 5 }) } }), undefined, 'a step must move up by exactly one');
  assert.equal(protocol.parseState(old, { migrations: { 1: () => 'not a state' } }), undefined);
  assert.equal(protocol.parseState(old, { migrations: { 1: (state) => ({ ...state, v: 1 }) } }), undefined, 'a step that stays put cannot loop');
  assert.equal(protocol.parseState({ ...old, v: 3 }, { migrations: steps }), undefined, 'a newer state (a downgrade) is not understood');
});

test('migrate: a migrated state is validated like any other (a bad id after the step is refused)', () => {
  const steps = { 1: (state) => ({ ...state, v: 2, sessionId: 'broken' }) };
  assert.equal(protocol.parseState({ v: 1, sessionId: SID, title: 't' }, { migrations: steps }), undefined);
  assert.deepEqual(Object.keys(protocol.MIGRATIONS), ['1'], 'one step so far: 1 to 2 adds the scroll position');
  for (const bad of [{ v: -1 }, { v: 0.5 }, { v: '1' }, { v: NaN }]) assert.equal(protocol.parseState({ ...bad, sessionId: SID, title: 't' }, { migrations: { 1: (x) => ({ ...x, v: 2 }) } }), undefined, JSON.stringify(bad));
});

// ---------- E3: nested values, the transcript messages and the scroll state ----------

const walk = (spec, visit) => {
  visit(spec);
  if (!spec || typeof spec !== 'object') return;
  for (const inner of [spec.optional, spec.nullable, spec.array]) if (inner !== undefined) walk(inner, visit);
  if (spec.shape) for (const inner of Object.values(spec.shape)) walk(inner, visit);
};

test('O-1: no inbound schema uses the opaque object spec, so a nested value always lists every key it accepts', () => {
  for (const [type, schema] of Object.entries(protocol.INBOUND)) {
    for (const [key, spec] of Object.entries(schema)) walk(spec, (s) => assert.notEqual(s, 'object', `${type}.${key} is an opaque object`));
  }
});

test('O-1: sanitize rebuilds a shape and an array from the keys the schema names, at every depth', () => {
  const spec = { shape: { a: { shape: { b: 'boolean', c: { array: { shape: { d: { int: [0, 9] } } }, max: 3 } } } } };
  const dirty = { a: { b: true, evil: 1, c: [{ d: 1, x: 'y', __proto__: { p: 1 } }, { d: 2 }] }, top: 1 };
  assert.deepEqual(protocol.sanitize(spec, dirty), { a: { b: true, c: [{ d: 1 }, { d: 2 }] } });
  assert.equal(Object.prototype.hasOwnProperty.call(protocol.sanitize(spec, dirty).a, 'evil'), false);
  assert.equal(protocol.sanitize(spec, { a: { b: true, c: [{ d: 10 }] } }), protocol.MISFIT, 'a nested value out of range');
  assert.equal(protocol.sanitize(spec, { a: { b: true, c: [{ d: 1 }, { d: 1 }, { d: 1 }, { d: 1 }] } }), protocol.MISFIT, 'array limit + 1');
  assert.deepEqual(protocol.sanitize(spec, { a: { b: false, c: [{ d: 1 }, { d: 1 }, { d: 1 }] } }).a.c.length, 3, 'array limit');
  assert.equal(protocol.sanitize({ array: 'boolean', max: 2 }, 'not an array'), protocol.MISFIT);
  assert.deepEqual(protocol.sanitize({ array: 'boolean', max: 0 }, []), []);
});

test('transcript.scroll: the nested scroll position keeps only its three keys; each is range checked (limit and limit + 1)', () => {
  const ok = protocol.parseInbound({ v: 1, type: 'transcript.scroll', scroll: { anchor: 5, offset: -3, stick: false, path: '/etc/passwd' }, sessionId: SID });
  assert.deepEqual(ok.msg, { v: 1, type: 'transcript.scroll', scroll: { anchor: 5, offset: -3, stick: false } });
  const reason = (scroll) => protocol.parseInbound({ v: 1, type: 'transcript.scroll', scroll }).reason;
  assert.equal(protocol.parseInbound({ v: 1, type: 'transcript.scroll', scroll: { anchor: protocol.MAX_INDEX, offset: 1000000, stick: true } }).ok, true);
  for (const scroll of [{ anchor: protocol.MAX_INDEX + 1, offset: 0, stick: true }, { anchor: -1, offset: 0, stick: true }, { anchor: 0, offset: 1000001, stick: true }, { anchor: 1.5, offset: 0, stick: true }, { anchor: 0, offset: 0, stick: 'yes' }, { anchor: 0, offset: 0 }, null, 'x', []]) {
    assert.equal(reason(scroll), 'payload', JSON.stringify(scroll));
  }
});

test('transcript inbound messages: indexes are bounded, text limits hold at the boundary, unknown keys are dropped', () => {
  const parse = (type, body) => protocol.parseInbound({ v: 1, type, ...body });
  assert.deepEqual(parse('transcript.want', { epoch: 3, from: 0, to: 60, extra: 1 }).msg, { v: 1, type: 'transcript.want', epoch: 3, from: 0, to: 60 });
  assert.equal(parse('transcript.want', { epoch: -1, from: 0, to: 1 }).ok, false);
  assert.equal(parse('transcript.want', { epoch: 1, from: 0, to: protocol.MAX_INDEX + 1 }).ok, false);
  assert.equal(parse('transcript.full', { epoch: 1, item: 2, row: protocol.MAX_INDEX }).ok, true, 'a row of a very long group is reachable');
  assert.equal(parse('transcript.full', { epoch: 1, item: 2, row: protocol.MAX_INDEX + 1 }).ok, false);
  assert.equal(parse('transcript.full', { epoch: 1, item: 2, row: 0, part: 'cmd' }).msg.part, 'cmd');
  for (const part of ['out', 'cmd', 'msg', 'hook', 'desc']) assert.equal(parse('transcript.full', { epoch: 1, item: 2, row: 0, part }).msg.part, part);
  assert.equal(parse('transcript.full', { epoch: 1, item: 2, row: 0, part: 'other' }).ok, false);
  assert.equal(parse('transcript.clip', { text: 'x'.repeat(300001) }).ok, true, 'a long table or code block can be copied whole');
  assert.deepEqual(parse('transcript.rows', { epoch: 1, item: 3, from: 200, to: 400, extra: 1 }).msg, { v: 1, type: 'transcript.rows', epoch: 1, item: 3, from: 200, to: 400 });
  assert.equal(parse('transcript.rows', { epoch: 1, item: 3, from: -1, to: 4 }).ok, false);
  assert.equal(parse('transcript.link', { url: 'x'.repeat(2048) }).ok, true);
  assert.equal(parse('transcript.link', { url: 'x'.repeat(2049) }).ok, false);
  assert.equal(parse('transcript.bookmark', { epoch: 1, id: 'x'.repeat(64) }).ok, true);
  assert.equal(parse('transcript.bookmark', { epoch: 1, id: 'x'.repeat(65) }).ok, false);
  for (const type of ['transcript.copy', 'transcript.open']) assert.deepEqual(parse(type, { epoch: 1, item: 9, path: '/x' }).msg, { v: 1, type, epoch: 1, item: 9 });
  assert.equal(parse('transcript.file', { epoch: 1, item: 'a', row: 0 }).ok, false);
});

test('transcript host messages: a window of items, an append and the init carry only their declared keys; too many items are a programming error', () => {
  const items = [{ k: 'user', i: 0 }];
  assert.deepEqual(protocol.message('transcript.items', { epoch: 1, from: 0, items, extra: 1 }), { epoch: 1, from: 0, items, v: 1, type: 'transcript.items' });
  assert.throws(() => protocol.message('transcript.items', { epoch: 1, from: 0, items: Array.from({ length: 101 }, () => ({})) }), /does not fit/);
  const init = protocol.message('transcript.init', {
    epoch: 2, status: 'ready', n: 1, est: [28], from: 0, items, copy: { strings: {}, verbs: [] }, bookmarks: ['a'], scroll: { anchor: 0, offset: 0, stick: true, evil: 1 }, working: { since: 5, phase: 'run', evil: 1 },
  });
  assert.deepEqual(init.scroll, { anchor: 0, offset: 0, stick: true });
  assert.deepEqual(init.working, { since: 5, phase: 'run' });
  assert.throws(() => protocol.message('transcript.init', { ...init, status: 'bogus' }), /does not fit/);
  assert.throws(() => protocol.message('transcript.init', { ...init, est: [0] }), /does not fit/, 'a height is at least 1');
  assert.deepEqual(protocol.message('transcript.working', { working: null }).working, null);
  assert.deepEqual(protocol.message('transcript.bookmarks', { ids: ['a', 'b'] }).ids, ['a', 'b']);
});

test('transcript.reveal: the host names the entry to scroll to by epoch and index, bounded', () => {
  assert.deepEqual(protocol.message('transcript.reveal', { epoch: 3, item: 12, extra: 1 }), { epoch: 3, item: 12, v: 1, type: 'transcript.reveal' });
  assert.throws(() => protocol.message('transcript.reveal', { epoch: 3, item: -1 }), /does not fit/);
  assert.throws(() => protocol.message('transcript.reveal', { epoch: 3, item: protocol.MAX_INDEX + 1 }), /does not fit/);
});

test('state version 2: the scroll position is cleaned, bad values become null, and a version 1 state migrates with scroll null', () => {
  assert.deepEqual(protocol.parseState(state({ scroll: { anchor: 4, offset: 7, stick: false, extra: 1 } })).scroll, { anchor: 4, offset: 7, stick: false });
  for (const bad of [{ anchor: -1, offset: 0, stick: true }, { anchor: 'a', offset: 0, stick: true }, 'x', 5, [], { anchor: 1 }]) assert.equal(protocol.parseState(state({ scroll: bad })).scroll, null, JSON.stringify(bad));
  assert.equal(protocol.parseState(state({ scroll: undefined })).scroll, null);
  const migrated = protocol.parseState({ v: 1, sessionId: SID, title: 'Docs sweep', cwd: CWD, bookmarksOpen: true });
  assert.deepEqual(migrated, { v: 2, sessionId: SID, title: 'Docs sweep', cwd: CWD, bookmarksOpen: true, scroll: null });
  assert.equal(protocol.STATE_VERSION, 2);
});

test('check: an array spec takes a plain array of at most max items that each fit', () => {
  const spec = { array: { int: [0, 9] }, max: 3 };
  assert.equal(protocol.check(spec, []), true);
  assert.equal(protocol.check(spec, [0, 9, 5]), true);
  assert.equal(protocol.check(spec, [0, 1, 2, 3]), false, 'max + 1');
  assert.equal(protocol.check(spec, [10]), false, 'an item that does not fit');
  for (const bad of [undefined, null, 'x', {}, { length: 1, 0: 1 }, 5]) assert.equal(protocol.check(spec, bad), false, String(bad));
});

test('history: the page asks with words, an optional row count and an entry index only; the host answers with rows that carry a role, a snippet and its marks', () => {
  assert.deepEqual(protocol.parseInbound({ v: 1, type: 'history.query', query: 'docs', extra: 1 }).msg, { v: 1, type: 'history.query', query: 'docs' });
  assert.deepEqual(protocol.parseInbound({ v: 1, type: 'history.query', query: '' }).ok, true);
  assert.equal(protocol.parseInbound({ v: 1, type: 'history.query', query: 'x'.repeat(5000) }).ok, true, 'a long search is not refused');
  assert.equal(protocol.parseInbound({ v: 1, type: 'history.query', query: '', rows: 300 }).msg.rows, 300);
  for (const rows of [0, -1, 1.5, '1']) assert.equal(protocol.parseInbound({ v: 1, type: 'history.query', query: '', rows }).ok, false, String(rows));
  assert.equal(protocol.parseInbound({ v: 1, type: 'history.query' }).reason, 'payload');
  assert.deepEqual(protocol.parseInbound({ v: 1, type: 'history.choose', i: 99 }).ok, true);
  for (const i of [-1, 1.5, '1', null, undefined, NaN]) assert.equal(protocol.parseInbound({ v: 1, type: 'history.choose', i }).ok, false, String(i));
  assert.equal(protocol.parseInbound({ v: 1, type: 'history.choose', i: 0, sessionId: SID }).msg.sessionId, undefined, 'the page never names a session');
  assert.equal(protocol.parseInbound({ v: 1, type: 'history.close' }).ok, true);
  const row = (n, extra) => ({ n, i: n * 2, role: 'you', label: `m${n}`, marks: [], lead: false, trail: false, pics: 0, time: '09:05', tip: '2026-12-22 09:05 +07:00', ...extra });
  const rows = (n) => Array.from({ length: n }, (_, k) => row(k));
  const answer = (extra) => protocol.message('history', { query: '', state: 'ready', mode: 'recent', more: false, rows: rows(100), ...extra });
  assert.equal(answer().rows.length, 100);
  assert.equal(answer({ rows: rows(1000) }).rows.length, 1000, 'more pages, more rows');
  assert.throws(() => answer({ state: 'done' }), /does not fit/);
  assert.throws(() => answer({ mode: 'other' }), /does not fit/);
  assert.throws(() => answer({ rows: [row(0, { role: 'tool' })] }), /does not fit/);
  assert.throws(() => answer({ rows: [row(0, { marks: [[1, 2, 3]] })] }), /does not fit/);
  assert.doesNotThrow(() => answer({ rows: [row(0, { role: 'ai', marks: [[0, 2], [5, 9]], lead: true, trail: true, pics: 2 })], state: 'searching', mode: 'search' }));
  assert.deepEqual(protocol.message('history', { query: 'q', state: 'loading', mode: 'recent', more: false, rows: [] }).rows, []);
});

test('recall: the page asks for pages of its earlier messages; the host sends pages and the changed tail', () => {
  assert.equal(protocol.parseInbound({ v: 1, type: 'recall.want', below: null, count: 100 }).ok, true);
  assert.equal(protocol.parseInbound({ v: 1, type: 'recall.want', below: 41, count: 100 }).msg.below, 41);
  for (const bad of [{ below: -1, count: 1 }, { below: 1.5, count: 1 }, { below: 1, count: 501 }, { below: 1 }, { count: 5 }]) assert.equal(protocol.parseInbound({ v: 1, type: 'recall.want', ...bad }).ok, false, JSON.stringify(bad));
  const item = { i: 3, text: 'caf\u00e9\nline two' };
  assert.deepEqual(protocol.message('recall.page', { below: null, items: [item], end: false, extra: 1 }).items, [item]);
  assert.deepEqual(protocol.message('recall.tail', { from: 3, items: [item] }).from, 3);
  assert.throws(() => protocol.message('recall.page', { below: null, items: [{ i: -1, text: '' }], end: true }), /does not fit/);
  assert.equal(protocol.message('transcript.reveal', { epoch: 1, item: 4, terms: ['cafe'] }).terms[0], 'cafe');
  assert.equal(protocol.message('transcript.reveal', { epoch: 1, item: 4 }).terms, undefined, 'the terms are optional (a bookmark jump has none)');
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

test('chat width: the page asks with one of three names, and the host says one of them', () => {
  const ask = (width) => protocol.parseInbound({ v: protocol.PROTOCOL_VERSION, type: 'panel.setWidth', width }).ok;
  assert.deepEqual(['normal', 'wide', 'full', 'huge', true, null, undefined].map(ask), [true, true, true, false, false, false, false]);
  assert.equal(protocol.message('panel.width', { width: 'full' }).width, 'full');
  assert.throws(() => protocol.message('panel.width', { width: 'yes' }));
});

test('transcript.scroll: the saved line is optional, cleaned and bounded', () => {
  const ask = (line) => protocol.parseInbound({ v: protocol.PROTOCOL_VERSION, type: 'transcript.scroll', scroll: { anchor: 1, offset: 2, stick: false, line } });
  const line = { path: [0, 3], above: -40, height: 80 };
  assert.deepEqual(ask({ ...line, evil: 1 }).msg.scroll.line, line);
  assert.equal(ask({ ...line, path: Array(64).fill(0) }).ok, true);
  for (const bad of [{ ...line, path: Array(65).fill(0) }, { ...line, path: [-1] }, { ...line, height: 0 }, { ...line, above: 1.5 }, 'x']) assert.equal(ask(bad).ok, false, JSON.stringify(bad));
});
