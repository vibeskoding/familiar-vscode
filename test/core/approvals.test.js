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
  assert.deepEqual(approvals.describe(facts({ covered: false, terminals: 'off', keys: false })), { state: 'off', route: 'terminalsOff', keys: false });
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
  assert.deepEqual(logic.approvalsOf({ state: 'off', route: 'elsewhere', keys: false, extra: 1 }), { state: 'off', route: 'elsewhere', keys: false });
  for (const bad of [null, undefined, 5, 'off', [], {}, { state: 'off', route: 'elsewhere' }, { state: 'on', route: 'hook', keys: true }, { state: 'off', route: 'hook ', keys: true }, { state: 'off', route: 'hook', keys: 1 }]) assert.equal(logic.approvalsOf(bad), null, JSON.stringify(bad));
});

test('approvalsView: the words and the buttons of every state; a button only for a setting that is actually off, never more than two', () => {
  const view = (state, route, keys = true) => logic.approvalsView({ state, route, keys });
  assert.deepEqual(view('watching', 'hook'), { name: 'card.appr.watching', watched: true, lines: ['card.appr.s.watching', 'card.appr.r.hook'], actions: [] });
  assert.deepEqual(view('watching', 'hook', false).lines, ['card.appr.s.watching', 'card.appr.r.hook', 'card.appr.keys']);
  assert.deepEqual(view('watching', 'hook', false).actions, [{ type: 'approvals.settings', label: 'card.appr.settings' }], 'the key route is off: settings, and nothing to turn on for terminals');
  assert.deepEqual(view('watching', 'bypass', false), { name: 'card.appr.watching', watched: true, lines: ['card.notice.bypass'], actions: [] });
  assert.deepEqual(view('pending', 'hook').lines, ['card.appr.s.pending', 'card.appr.r.hook']);
  assert.equal(view('pending', 'hook').name, 'card.appr.pending');
  const off = view('off', 'terminalsOff');
  assert.deepEqual([off.name, off.watched, off.lines], ['card.appr.off', false, ['card.appr.s.off', 'card.appr.r.terminalsOff']]);
  assert.deepEqual(off.actions.map((a) => a.type), ['approvals.turnOn', 'approvals.settings']);
  for (const route of ['terminalsUnsupported', 'elsewhere']) {
    assert.deepEqual(view('off', route).actions, [], `${route}: no setting would change it, so no button`);
    assert.deepEqual(view('off', route, false).actions.map((a) => a.type), ['approvals.settings'], `${route} with the key route off`);
  }
  assert.deepEqual(view('pending', 'elsewhere').lines, ['card.appr.s.pending', 'card.appr.r.elsewhere']);
  for (const state of approvals.STATES) for (const route of approvals.ROUTES) for (const keys of [true, false]) {
    const v = view(state, route, keys);
    assert.ok(v.actions.length <= 2, 'at most two buttons');
    for (const key of [v.name, ...v.lines, ...v.actions.map((a) => a.label)]) assert.ok(Object.hasOwn(cardCopy.COPY, key) && cardCopy.WEBVIEW_KEYS.includes(key), `${key} is page copy`);
  }
});

test('the words say what is true: the unsupported line names the real minimum CLI version, and no line makes the terminal the only way', () => {
  assert.ok(cardCopy.COPY['card.appr.r.terminalsUnsupported'].includes(pluginEnv.MIN_CLI_VERSION));
  assert.match(cardCopy.COPY['card.appr.off'], /Click to see how$/);
  assert.equal(cardCopy.COPY['card.appr.watching'], 'Approvals: watching this session');
  assert.equal(cardCopy.COPY['card.appr.pending'], 'Approvals: a request is waiting');
  for (const key of Object.keys(cardCopy.COPY).filter((k) => k.startsWith('card.appr.'))) assert.doesNotMatch(cardCopy.COPY[key], /in the terminal|terminal only|answer it there/i, key);
});

test('fail closed: a window that cannot answer (no key, no spool) is never watching, whatever covers the session; a waiting request still shows', () => {
  for (const unavailable of ['nokey', 'nospool']) {
    assert.deepEqual(approvals.describe(facts({ unavailable })), { state: 'off', route: unavailable, keys: true });
    assert.equal(approvals.describe(facts({ unavailable, pending: 1 })).state, 'pending');
  }
  assert.equal(approvals.describe(facts({ unavailable: 'nokey', bypass: true })).route, 'bypass', 'a mode that asks for nothing has nothing to lose');
  assert.equal(approvals.describe(facts({ unavailable: undefined })).state, 'watching');
  assert.equal(approvals.describe(facts({ unavailable: 'bogus' })).state, 'watching', 'only the two known reasons count');
  for (const route of ['nokey', 'nospool']) {
    const view = logic.approvalsView({ state: 'off', route, keys: true });
    assert.deepEqual([view.watched, view.lines, view.actions], [false, ['card.appr.s.off', `card.appr.r.${route}`], []], 'words, no button: no setting would change it');
  }
});
