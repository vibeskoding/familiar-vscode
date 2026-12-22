'use strict';
// The editor side of the terminal cards: the setting default, the first-run question, the stop command, the notes after a change.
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
    prepend(name, value) { calls.push('prepend'); this.map.set(name, value); },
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
  assert.ok(MANIFEST.contributes.commands.some((c) => c.command === 'familiar.stopTerminalCards'));
  const t = load();
  try {
    assert.ok('familiar.stopTerminalCards' in t.wired.commands);
  } finally {
    t.done();
  }
});

test('off by default: apply sets nothing and says nothing', async () => {
  const t = load();
  try {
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

test('the setting already on at start-up sets the variable without a restart note', async () => {
  const t = load();
  try {
    t.fake.state.userSettings['familiar.cards.terminalSessions'] = true;
    assert.equal(await t.wired.apply(), 'on');
    assert.deepEqual(t.messages(), []);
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

test('first run: the question explains it in plain words, is asked once, and Turn On writes the user setting', async () => {
  const t = load();
  try {
    t.fake.state.answers.push('Turn On');
    await t.panels.cards.onTab();
    const asked = t.fake.state.messages[0];
    assert.equal(asked.message, 'Familiar will add one environment variable to the terminals it opens so that approval requests from Claude Code sessions started there can be answered in the Familiar panel. You can turn it off at any time.');
    assert.deepEqual(asked.items, ['Turn On', 'Not Now']);
    assert.equal(t.fake.state.userSettings['familiar.cards.terminalSessions'], true);
    await t.panels.cards.onTab();
    assert.equal(t.fake.state.messages.length, 1, 'asked once');
  } finally {
    t.done();
  }
});

test('first run: Not Now, closing the question and an already-on setting turn nothing on and are not asked again', async () => {
  for (const answer of ['Not Now', undefined]) {
    const t = load();
    try {
      if (answer) t.fake.state.answers.push(answer);
      await t.panels.cards.onTab();
      assert.notEqual(t.fake.state.userSettings['familiar.cards.terminalSessions'], true);
      await t.panels.cards.onTab();
      assert.equal(t.fake.state.messages.length, 1);
    } finally {
      t.done();
    }
  }
  const on = load();
  try {
    on.fake.state.userSettings['familiar.cards.terminalSessions'] = true;
    await on.panels.cards.onTab();
    assert.equal(on.fake.state.messages.length, 0);
  } finally {
    on.done();
  }
});

test('a workspace cannot turn it on: the setting is machine scope, read from the user value', () => {
  const t = load();
  try {
    assert.equal(MANIFEST.contributes.configuration.properties['familiar.cards.terminalSessions'].scope, 'machine');
    assert.equal(t.cfg().get('cards.terminalSessions'), false);
  } finally {
    t.done();
  }
});

test('APPROVALS BUTTON: Turn on for terminals runs the same consent question (exact text, Turn On and Not Now), even after the first-run question was answered, and writes only on Turn On', async () => {
  const { CONSENT_TEXT } = require('../../src/vscode/terminal-env');
  const t = load();
  try {
    t.fake.state.answers.push('Not Now');
    await t.panels.cards.onTab();
    assert.equal(t.fake.state.messages.length, 1);
    t.fake.state.answers.push('Not Now');
    await t.panels.cards.onTurnOn();
    assert.equal(t.fake.state.messages.length, 2, 'asked again on the click');
    assert.equal(t.fake.state.messages[1].message, CONSENT_TEXT, 'the consent text is not bypassed or reworded');
    assert.deepEqual(t.fake.state.messages[1].items, ['Turn On', 'Not Now']);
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
