'use strict';
// The editor side of the terminal cards: the setting default, the one-time notice, the stop command, the notes after a change.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const h = require('../core/helpers');
const spoolAuth = require('../../src/core/spool-auth');
const { createFake, installFake, createContext, MANIFEST } = require('./fake-vscode');

test.after(h.cleanup);

const KEY = spoolAuth.generateKeys().publicKey;

function load({ version = '2.1.348' } = {}) {
  const fake = createFake();
  const hook = installFake(fake);
  const storage = h.tempDir('terminal-cards-');
  const context = createContext(storage);
  const calls = [];
  context.environmentVariableCollection = {
    clear() { calls.push('clear'); this.map.clear(); }, map: new Map(), persistent: true,
    prepend(name, value) { calls.push('prepend'); calls.told = fake.state.messages.length; this.map.set(name, value); },
  };
  const synced = [];
  const panels = { cards: { terminalInputs: async () => ({ spoolDir: `${storage}/hook/spool/shared`, hookDir: `${storage}/hook/bin`, publicKey: KEY }), syncAllApprovals: () => synced.push('sync') } };
  const cfg = () => fake.vscode.workspace.getConfiguration('familiar');
  const terminalCards = require('../../src/vscode/terminal-cards');
  const wired = terminalCards.register({ context, cfg, panels, life: undefined, cliVersion: () => version });
  const messages = () => fake.state.messages.map((m) => m.message);
  return { fake, context, panels, cfg, wired, calls, synced, storage, messages, terminalCards, done: hook.uninstall };
}

test('the setting is a boolean, machine scope, default off; the stop command is in the manifest and registered', () => {
  const prop = MANIFEST.contributes.configuration.properties['familiar.cards.terminalSessions'];
  assert.equal(prop.type, 'boolean');
  assert.equal(prop.default, false);
  assert.equal(prop.scope, 'machine');
  assert.equal(MANIFEST.contributes.configuration.properties['familiar.cards.keyAnswers'].default, false);
  assert.equal(MANIFEST.contributes.configuration.properties['familiar.cards.keyAnswers'].scope, 'machine');
  assert.ok(MANIFEST.contributes.commands.some((c) => c.command === 'familiar.stopTerminalCards'));
  const t = load();
  try {
    assert.ok('familiar.stopTerminalCards' in t.wired.commands);
  } finally {
    t.done();
  }
});

test('switched off by the user: apply sets nothing and says nothing', async () => {
  const t = load();
  try {
    t.fake.state.userSettings['familiar.cards.terminalSessions'] = false;
    assert.equal(await t.wired.apply(), 'off');
    assert.deepEqual(t.calls.filter((c) => c === 'prepend'), []);
    assert.deepEqual(t.messages(), []);
  } finally {
    t.done();
  }
});

test('turning the setting on sets the variable for new terminals and tells the user that open terminals need a restart, once', async () => {
  const t = load();
  try {
    t.fake.state.userSettings['familiar.cards.terminalSessions'] = true;
    assert.equal(await t.wired.apply(true), 'on');
    assert.equal(t.context.environmentVariableCollection.map.size, 1);
    assert.deepEqual(t.messages(), ['Terminals that are already open keep their old environment: open a new terminal (or restart the open ones) for this to take effect.']);
    await t.wired.apply(true);
    assert.equal(t.messages().length, 1, 'no second note');
  } finally {
    t.done();
  }
});

test('the setting already on at start-up sets the variable with the one-time notice but no restart note', async () => {
  const t = load();
  try {
    t.fake.state.userSettings['familiar.cards.terminalSessions'] = true;
    assert.equal(await t.wired.apply(), 'on');
    assert.deepEqual(t.messages().filter((m) => /already open keep/.test(m)), []);
    assert.equal(t.messages().length, 1);
  } finally {
    t.done();
  }
});

test('an old CLI: one note, no variable', async () => {
  const t = load({ version: '2.1.100' });
  try {
    t.fake.state.userSettings['familiar.cards.terminalSessions'] = true;
    assert.equal(await t.wired.apply(true), 'oldCli');
    assert.equal(t.context.environmentVariableCollection.map.size, 0);
    assert.equal(t.messages().length, 1);
    assert.match(t.messages()[0], /2\.1\.280 or later/);
    await t.wired.apply(true);
    assert.equal(t.messages().length, 1);
  } finally {
    t.done();
  }
});

test('the stop command turns the setting off, removes the variable and the folder and says what stays until a terminal restarts', async () => {
  const t = load();
  try {
    t.fake.state.userSettings['familiar.cards.terminalSessions'] = true;
    await t.wired.apply();
    assert.ok(fs.existsSync(t.wired.env.pluginDir));
    await t.wired.commands['familiar.stopTerminalCards']();
    assert.equal(t.fake.state.userSettings['familiar.cards.terminalSessions'], false);
    assert.equal(t.context.environmentVariableCollection.map.size, 0);
    assert.ok(!fs.existsSync(t.wired.env.pluginDir));
    assert.match(t.messages().pop(), /already open keep their old environment/);
  } finally {
    t.done();
  }
});

test('default settings: a fresh profile gets no variable, no plugin folder and no notice', async () => {
  const t = load();
  try {
    assert.equal(await t.wired.apply(), 'off');
    assert.deepEqual(t.calls.filter((c) => c === 'prepend'), []);
    assert.ok(!fs.existsSync(t.wired.env.pluginDir));
    assert.deepEqual(t.messages(), []);
    assert.equal(t.fake.state.userSettings['familiar.cards.terminalSessions'], undefined);
  } finally {
    t.done();
  }
});

test('setting on: one information notice, shown BEFORE the variable is first applied (activation), once, with nothing to answer and no setting written', async () => {
  const t = load();
  try {
    t.fake.state.userSettings['familiar.cards.terminalSessions'] = true;
    assert.equal(await t.wired.apply(), 'on');
    assert.equal(t.fake.state.messages.length, 1);
    assert.equal(t.calls.told, 1, 'the notice was already shown when the variable was put in place: no terminal carries it before the user was told');
    assert.equal(t.fake.state.messages[0].message, 'Familiar now watches approval requests of Claude Code sessions started in Visual Studio Code terminals. Turn off in settings.');
    assert.deepEqual(t.fake.state.messages[0].items || [], [], 'a notice, not a question');
    await t.wired.apply();
    await t.wired.apply();
    assert.equal(t.fake.state.messages.length, 1, 'told once');
  } finally {
    t.done();
  }
});

test('nothing is said when the setting is off or the user just turned it on; a profile with it on that was only asked before is told; a told profile is not', async () => {
  const off = load();
  try {
    off.fake.state.userSettings['familiar.cards.terminalSessions'] = false;
    await off.wired.apply();
    assert.equal(off.fake.state.messages.length, 0);
    assert.deepEqual(off.calls.filter((c) => c === 'prepend'), []);
  } finally {
    off.done();
  }
  const earlier = load();
  try {
    await earlier.context.globalState.update('familiar.terminalCards.asked', true);
    earlier.fake.state.userSettings['familiar.cards.terminalSessions'] = true;
    await earlier.wired.apply();
    assert.equal(earlier.fake.state.messages.length, 1, 'the old asked key does not count as told');
  } finally {
    earlier.done();
  }
  const told = load();
  try {
    assert.equal(told.terminalCards.ASKED_KEY, 'familiar.terminalCards.informed');
    await told.context.globalState.update(told.terminalCards.ASKED_KEY, true);
    told.fake.state.userSettings['familiar.cards.terminalSessions'] = true;
    await told.wired.apply();
    assert.equal(told.fake.state.messages.length, 0);
    assert.equal(told.calls.filter((c) => c === 'prepend').length, 1, 'the variable is still applied');
  } finally {
    told.done();
  }
  const own = load();
  try {
    own.fake.state.userSettings['familiar.cards.terminalSessions'] = false;
    await own.wired.apply();
    own.fake.state.userSettings['familiar.cards.terminalSessions'] = true;
    await own.wired.apply(true);
    assert.deepEqual(own.messages().filter((m) => /now watches/.test(m)), [], 'the user turned it on themselves: only the restart note');
    assert.equal(own.context.globalState.get(own.terminalCards.ASKED_KEY), true);
  } finally {
    own.done();
  }
});

test('a workspace cannot change it: the setting is machine scope, read from the user value (default off)', () => {
  const t = load();
  try {
    assert.equal(MANIFEST.contributes.configuration.properties['familiar.cards.terminalSessions'].scope, 'machine');
    assert.equal(t.cfg().get('cards.terminalSessions'), false);
  } finally {
    t.done();
  }
});

test('APPROVALS BUTTON: Turn on for terminals (for a user who turned the setting off) asks the consent question (exact text, Turn On and Not Now) and writes only on Turn On', async () => {
  const CONSENT_TEXT = 'Familiar will add one environment variable to the terminals it opens so that approval requests from Claude Code sessions started there can be answered in the Familiar panel. You can turn it off at any time.';
  const t = load();
  try {
    t.fake.state.userSettings['familiar.cards.terminalSessions'] = false;
    t.fake.state.answers.push('Not Now');
    await t.panels.cards.onTurnOn();
    assert.equal(t.fake.state.messages.length, 1, 'asked on the click');
    assert.equal(t.fake.state.messages[0].message, CONSENT_TEXT, 'the consent text is the one of O-4d');
    assert.deepEqual(t.fake.state.messages[0].items, ['Turn On', 'Not Now']);
    assert.notEqual(t.fake.state.userSettings['familiar.cards.terminalSessions'], true, 'Not Now writes nothing');
    t.fake.state.answers.push(undefined);
    await t.panels.cards.onTurnOn();
    assert.notEqual(t.fake.state.userSettings['familiar.cards.terminalSessions'], true, 'closing the question writes nothing');
    t.fake.state.answers.push('Turn On');
    await t.panels.cards.onTurnOn();
    assert.equal(t.fake.state.userSettings['familiar.cards.terminalSessions'], true);
    const asked = t.fake.state.messages.length;
    await t.panels.cards.onTurnOn();
    assert.equal(t.fake.state.messages.length, asked, 'with the setting on there is nothing to ask');
  } finally {
    t.done();
  }
});

test('APPROVALS BUTTON: the cards read the terminal setting and its state live, and every change of either recomputes the tabs', async () => {
  const t = load({ version: '2.1.100' });
  try {
    t.fake.state.userSettings['familiar.cards.terminalSessions'] = false;
    assert.deepEqual([t.panels.cards.terminals.enabled(), t.panels.cards.terminals.state()], [false, 'off']);
    t.fake.state.userSettings['familiar.cards.terminalSessions'] = true;
    assert.equal(t.panels.cards.terminals.enabled(), true);
    const before = t.synced.length;
    await t.wired.apply(true);
    assert.ok(t.synced.length > before, 'apply recomputes the open tabs');
    assert.equal(t.panels.cards.terminals.state(), 'oldCli');
    const count = t.synced.length;
    t.wired.onConfigChanged({ affectsConfiguration: (key) => key === 'familiar.cards.keyAnswers' });
    assert.equal(t.synced.length, count + 1, 'the key route setting changes the popover words');
    t.wired.onConfigChanged({ affectsConfiguration: () => false });
    assert.equal(t.synced.length, count + 1, 'another setting changes nothing');
  } finally {
    t.done();
  }
});
