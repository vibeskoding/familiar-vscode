'use strict';
// The approvals button of the header: the host's rules (src/core/approvals.js) and the page's words and buttons for each state (media/panel/card-logic.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const approvals = require('../../src/core/approvals');
const logic = require('../../src/core/card-logic');
const cardCopy = require('../../src/core/card-copy');
const pluginEnv = require('../../src/core/plugin-env');
const protocol = require('../../src/core/card-protocol');

const facts = (over = {}) => ({ pending: 0, bypass: false, covered: true, terminals: 'on', keys: true, ...over });

test('routeOf: bypass wins, then a covered session, then the reason it is not covered (true and false cases)', () => {
  assert.equal(approvals.routeOf({ bypass: true, covered: false, terminals: 'off' }), 'bypass');
  assert.equal(approvals.routeOf({ bypass: false, covered: true, terminals: 'off' }), 'hook', 'a covered session is watched whatever the terminal setting says');
  assert.equal(approvals.routeOf({ bypass: false, covered: false, terminals: 'off' }), 'terminalsOff');
  assert.equal(approvals.routeOf({ bypass: false, covered: false, terminals: 'unsupported' }), 'terminalsUnsupported');
  assert.equal(approvals.routeOf({ bypass: false, covered: false, terminals: 'on' }), 'elsewhere');
});

test('terminalsOf: an old CLI or Windows beats the setting; otherwise the setting decides', () => {
  assert.equal(approvals.terminalsOf(true, 'oldCli'), 'unsupported');
  assert.equal(approvals.terminalsOf(false, 'unsupportedPlatform'), 'unsupported');
  assert.equal(approvals.terminalsOf(true, 'on'), 'on');
  assert.equal(approvals.terminalsOf(true, 'waiting'), 'on');
  assert.equal(approvals.terminalsOf(true, 'failed'), 'on');
  assert.equal(approvals.terminalsOf(false, 'off'), 'off');
  assert.equal(approvals.terminalsOf(undefined, 'off'), 'off');
});

test('stateOf and needsYou: a waiting request wins over everything; none waiting is watched or not by the route; the badge shares the one rule', () => {
  assert.equal(approvals.needsYou(0), false);
  assert.equal(approvals.needsYou(1), true);
  assert.equal(approvals.describe(facts({ pending: 1 })).state, 'pending');
  assert.equal(approvals.describe(facts({ pending: 1, covered: false, terminals: 'off' })).state, 'pending', 'a read-only card waits too');
  assert.equal(approvals.describe(facts()).state, 'watching');
  assert.equal(approvals.describe(facts({ bypass: true })).state, 'watching');
  assert.equal(approvals.describe(facts({ covered: false })).state, 'off');
  assert.deepEqual(approvals.describe(facts({ covered: false, terminals: 'off', keys: false })), { state: 'off', route: 'terminalsOff', keys: false, attachable: false, all: 'off', terminals: 'off' });
  assert.equal(approvals.describe(facts({ keys: undefined })).keys, false, 'only a real true counts');
});

test('every state and route the host can send is one the protocol and the page accept', () => {
  assert.deepEqual(protocol.OUTBOUND['card.approvals'].state.enum, approvals.STATES);
  assert.deepEqual(protocol.OUTBOUND['card.approvals'].route.enum, approvals.ROUTES);
  for (const route of approvals.ROUTES) for (const state of approvals.STATES) {
    assert.ok(logic.approvalsOf({ state, route, keys: true }), `${state} ${route}`);
  }
});

test('approvalsOf: only the exact shape passes; anything else is null', () => {
  assert.deepEqual(logic.approvalsOf({ state: 'off', route: 'elsewhere', keys: false, extra: 1 }), { state: 'off', route: 'elsewhere', keys: false, attachable: false });
  for (const bad of [null, undefined, 5, 'off', [], {}, { state: 'off', route: 'elsewhere' }, { state: 'on', route: 'hook', keys: true }, { state: 'off', route: 'hook ', keys: true }, { state: 'off', route: 'hook', keys: 1 }]) assert.equal(logic.approvalsOf(bad), null, JSON.stringify(bad));
});

test('the bypass note is true: it never says that no approval is needed, and says a request can still appear', () => {
  const note = cardCopy.COPY['card.notice.bypass'];
  assert.doesNotMatch(note, /no approvals?\b[^.]*\bneeded|not needed|never asks/i);
  assert.match(note, /^Bypass mode: .*request can still appear here$/);
});

test('approvalsView: one sentence for every state, the key route added only when it is off, and one button for the next step where there is one', () => {
  const view = (state, route, keys = true, attachable = false) => logic.approvalsView({ state, route, keys, attachable });
  assert.deepEqual(view('watching', 'hook'), { name: 'card.appr.watching', watched: true, lines: ['card.appr.s.watching'], actions: [] });
  assert.deepEqual(view('watching', 'hook', false).lines, ['card.appr.s.watching', 'card.appr.keys']);
  assert.deepEqual(view('watching', 'hook', false, true).actions, [{ type: 'approvals.settings', label: 'card.appr.settings' }]);
  assert.deepEqual(view('watching', 'bypass', false, true), { name: 'card.appr.watching', watched: true, lines: ['card.notice.bypass'], actions: [] });
  assert.deepEqual(view('pending', 'elsewhere', true, true), { name: 'card.appr.pending', watched: false, lines: ['card.appr.s.pending'], actions: [] });
  assert.deepEqual(view('pending', 'bypass'), { name: 'card.appr.pending', watched: true, lines: ['card.appr.s.pending'], actions: [] }, 'a request waits in bypass: the popover says so, not the mode note');
  for (const route of approvals.ROUTES) assert.ok(!view('pending', route).lines.includes('card.notice.bypass'), `${route}: no mode note while a request waits`);
  assert.deepEqual(view('off', 'terminalsOff', false, true), { name: 'card.appr.off', watched: false, lines: ['card.appr.r.terminalsOff'], actions: [{ type: 'approvals.turnOn', label: 'card.appr.turnOn' }] });
  assert.deepEqual(view('off', 'elsewhere').lines, ['card.appr.r.elsewhere']);
  assert.deepEqual(view('off', 'elsewhere', false).lines, ['card.appr.r.elsewhereNoKeys'], 'no card is offered with answering by keys off');
  for (const route of ['terminalsUnsupported', 'elsewhere', 'nokey', 'nospool']) {
    assert.deepEqual(view('off', route).actions, [], `${route}: a session with no live job has nothing Familiar can open`);
    assert.deepEqual(view('off', route, true, true).actions, [{ type: 'approvals.openTerminal', label: 'act.openTerminal' }], route);
  }
  for (const state of approvals.STATES) for (const route of approvals.ROUTES) for (const keys of [true, false]) for (const attachable of [true, false]) {
    const v = view(state, route, keys, attachable);
    assert.ok(v.actions.length <= 1 && v.lines.length <= 2, 'one button, two sentences at most');
    for (const key of [v.name, ...v.lines, ...v.actions.map((a) => a.label)]) assert.ok(Object.hasOwn(cardCopy.COPY, key) && cardCopy.WEBVIEW_KEYS.includes(key), `${key} is page copy`);
  }
});

test('the words say what is true: the unsupported line names the real minimum CLI version, and no line makes the terminal the only way', () => {
  assert.ok(cardCopy.COPY['card.appr.r.terminalsUnsupported'].includes(pluginEnv.MIN_CLI_VERSION));
  assert.match(cardCopy.COPY['card.appr.off'], /Click for what to do$/);
  for (const key of Object.keys(cardCopy.COPY).filter((k) => k.startsWith('card.appr.r.'))) assert.match(cardCopy.COPY[key], /^Not watched: .*[Aa]nswer .*(where (the session|it) runs)\.$/, `${key} says what to do`);
  assert.equal(cardCopy.COPY['card.appr.watching'], 'Approvals: watching this session');
  assert.equal(cardCopy.COPY['card.appr.pending'], 'Approvals: a request is waiting');
  for (const key of Object.keys(cardCopy.COPY).filter((k) => k.startsWith('card.appr.'))) assert.doesNotMatch(cardCopy.COPY[key], /in the terminal|terminal only|answer it there/i, key);
});

test('fail closed: a window that cannot answer (no key, no spool) is never watching, whatever covers the session; a waiting request still shows', () => {
  for (const unavailable of ['nokey', 'nospool']) {
    assert.deepEqual(approvals.describe(facts({ unavailable })), { state: 'off', route: unavailable, keys: true, attachable: false, all: 'off', terminals: 'on' });
    assert.equal(approvals.describe(facts({ unavailable, pending: 1 })).state, 'pending');
  }
  assert.equal(approvals.describe(facts({ unavailable: 'nokey', bypass: true })).route, 'bypass', 'a mode that asks for nothing has nothing to lose');
  assert.equal(approvals.describe(facts({ unavailable: undefined })).state, 'watching');
  assert.equal(approvals.describe(facts({ unavailable: 'bogus' })).state, 'watching', 'only the two known reasons count');
  for (const route of ['nokey', 'nospool']) {
    const view = logic.approvalsView({ state: 'off', route, keys: true });
    assert.deepEqual([view.watched, view.lines, view.actions], [false, [`card.appr.r.${route}`], []]);
  }
});

test('watch all: the popover says which sessions are watched and offers the matching button; nothing without the host\'s word', () => {
  const view = (all, over = {}) => logic.approvalsView({ state: 'off', route: 'elsewhere', keys: true, attachable: false, terminals: 'on', all, ...over });
  const types = (v) => (v.watch || []).map((b) => b.label);
  assert.deepEqual(view('off').lines.slice(1), ['card.appr.all.editor']);
  assert.equal(view('off').watch[0].hint, 'card.appr.all.what', 'what the button does is said at the button');
  assert.equal(view('off', { terminals: 'off' }).lines[1], 'card.appr.all.familiar');
  assert.deepEqual(types(view('off')), ['card.appr.watchAll']);
  assert.deepEqual([view('on').lines[1], types(view('on'))], ['card.appr.all.on', ['card.appr.stopAll']]);
  assert.deepEqual(types(view('stale')), ['card.appr.renewAll', 'card.appr.stopAll']);
  assert.deepEqual(types(view('disabled')), ['card.appr.stopAll']);
  for (const all of ['link', 'unreadable']) assert.deepEqual([view(all).lines[1], types(view(all))], ['card.appr.all.blocked', []]);
  assert.deepEqual(types(view('unsupported')), []);
  assert.deepEqual(view('on', { route: 'nokey' }).lines, ['card.appr.r.nokey'], 'a window that cannot answer makes no claim of scope');
  assert.equal(view(undefined).watch, undefined);
  assert.equal(logic.approvalsOf({ state: 'off', route: 'elsewhere', keys: true, all: 'bogus' }).all, undefined);
  assert.deepEqual(protocol.OUTBOUND['card.approvals'].all.enum, approvals.ALL_STATES);
  for (const key of ['card.appr.all.on', 'card.appr.all.editor', 'card.appr.all.familiar', 'card.appr.all.what', 'card.appr.watchAll', 'card.appr.stopAll', 'card.appr.renewAll', 'card.appr.all.stale', 'card.appr.all.disabled', 'card.appr.all.blocked']) {
    assert.ok(cardCopy.WEBVIEW_KEYS.includes(key), key);
  }
});
