'use strict';
// The two switches of epic E8 (owner, 2026-12-22; docs/chat-panel-decisions.md D-5): Open in Terminal on by default, the hand-off off:
//   familiar.attachInTerminal.enabled  gates Open in Terminal;
//   familiar.officialPanel.enabled     gates Retry in Chat Panel, Send to Background and the hand-off to the Claude Code panel.
// While a switch is off its commands are absent from the Command Palette and from the row menu (a `when` on `config.familiar.<switch>`), and
// a command that still runs (a keybinding, a task, a `command:` link) is refused with ONE note that names the setting, before anything is
// asked, started or opened. Each use reads the setting again, and only the boolean `true` counts as on.
// Oracles: the manifest titles (package.json), the sentences of D-5 and src/vscode/switches.js, the default in `package.json`.
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const session = require('../lib/session');
const { tabLabels } = require('../lib/panel');
const { needs } = require('../lib/features');
const { waitFor, waitPast } = require('../lib/wait');

const ATTACH = { setting: 'attachInTerminal.enabled', command: 'familiar.attach' };
const OFFICIAL = { setting: 'officialPanel.enabled', commands: ['familiar.sendToBackground', 'familiar.openInChatPanel'] };
const titleOf = (command) => session.MANIFEST.contributes.commands.find((c) => c.command === command).title;
const refusal = (what, setting) => `${what} is off. Turn on the setting familiar.${setting} to use it.`;
const PALETTE_FILTER_MS = 1500;
const F10 = 121;
const HOME = 36;
const SHIFT = 8;
const LOGIN_ROW = 'Fix the login bug';

const setting = (name, value) => session.familiar().update(name, value, vscode.ConfigurationTarget.Global);
const nativeMenus = () => process.platform === 'darwin' || vscode.workspace.getConfiguration('window').get('titleBarStyle') === 'native';

/** The rows the command palette lists for `query` after the filter has been applied. */
async function paletteFor(query) {
  await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
  await vscode.commands.executeCommand('workbench.action.showCommands');
  await session.type(query);
  await waitPast(PALETTE_FILTER_MS, 'the palette filters as the text is typed; an absent entry cannot be waited for');
  return session.quickRows();
}

/** The entries of the open row menu, as drawn; [] when none is open. */
const menuEntries = () => session.cdp().evaluate(() => [...document.querySelectorAll('.context-view .monaco-menu .action-item .action-label')]
  .filter((a) => a.getClientRects().length > 0).map((a) => a.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean));

/** Opens the menu of the first Background row from the keyboard (Shift+F10) and resolves its entries; closes it again. */
async function rowMenu() {
  const cdp = session.cdp();
  await vscode.commands.executeCommand('familiar.background.focus');
  // An earlier test that opened a Projects row leaves that list as the focused one, and the focus command alone then keeps the keys on Projects
  // (seen with open-flow before this file): put the focus on the Background list itself.
  await cdp.evaluate(() => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header')].find((h) => /background/i.test(h.textContent));
    const list = header && header.parentElement.querySelector('.monaco-list');
    if (list) list.focus();
  });
  await waitFor('the Background list to hold the focus', () => cdp.evaluate(() => Boolean(document.activeElement && document.activeElement.closest('.part.sidebar .monaco-list'))));
  await waitFor('the first row to take the focus', async () => {
    await cdp.press('Home', HOME);
    return cdp.evaluate((name) => {
      // Each list keeps its own focused row (Projects too, after a test opened one of its rows): read the Background list's.
      const header = [...document.querySelectorAll('.part.sidebar .pane-header')].find((h) => /background/i.test(h.textContent));
      const row = header && header.parentElement.querySelector('.monaco-list-row.focused');
      return Boolean(row && row.textContent.includes(name));
    }, LOGIN_ROW);
  });
  for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'F10', code: 'F10', windowsVirtualKeyCode: F10, modifiers: SHIFT });
  const entries = await waitFor('the row menu', () => menuEntries().then((e) => (e.length ? e : undefined)));
  await cdp.press('Escape', 27);
  await waitFor('the menu to close', async () => (await menuEntries()).length === 0);
  return entries;
}

/** What a refused command must not have done. */
const nothingHappened = () => ({
  cliOtherThanListing: session.actionCallsSinceReset().map((c) => c.args),
  terminals: vscode.window.terminals.map((t) => t.name),
  tabs: tabLabels(),
  windowRequests: session.windowRequests(),
  panelRequests: session.panelRequests(),
});
const NOTHING = { cliOtherThanListing: [], terminals: [], tabs: [], windowRequests: [], panelRequests: [] };

describe('The two switches: Open in Terminal and the Claude Code panel hand-off (E8)', needs('e8'), () => {
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  it('Open in Terminal is on and the hand-off off by default (package.json), and a setting that is not the boolean true counts as off', async () => {
    const props = session.MANIFEST.contributes.configuration.properties;
    for (const key of ['familiar.attachInTerminal.enabled', 'familiar.officialPanel.enabled']) {
      assert.equal(props[key].type, 'boolean', key);
      assert.equal(props[key].default, key === 'familiar.attachInTerminal.enabled', `${key} default (owner decisions 2026-12-22)`);
    }
    assert.equal(session.familiar().get(ATTACH.setting), true);
    assert.equal(session.familiar().get(OFFICIAL.setting), false);
    await setting(ATTACH.setting, 'true');
    await vscode.commands.executeCommand(ATTACH.command);
    const notes = await waitFor('the refusal for the string "true"', async () => {
      const found = await session.ownNotices('Open in Terminal is off');
      return found.length ? found : undefined;
    });
    assert.equal(notes.length, 1, 'the string "true" does not switch it on');
  });

  it('the Command Palette lists Open in Terminal, Send to Background and Retry in Chat Panel only while their switch is on', async () => {
    const entries = [[ATTACH, ['familiar.attach']], [OFFICIAL, OFFICIAL.commands]];
    for (const [flag, commands] of entries) {
      await setting(flag.setting, true);
      for (const command of commands) {
        const on = await paletteFor(`Familiar: ${titleOf(command)}`);
        assert.ok(on.some((r) => r.includes(`Familiar: ${titleOf(command)}`)), `${command} is listed with its switch on: ${JSON.stringify(on)}`);
      }
      await setting(flag.setting, false);
      for (const command of commands) {
        const off = await paletteFor(`Familiar: ${titleOf(command)}`);
        assert.ok(!off.some((r) => r.includes(titleOf(command))), `${command} is not listed with its switch off: ${JSON.stringify(off)}`);
      }
    }
  });

  it('a command that still runs while its switch is off is refused with one note that names the setting, and nothing starts', async () => {
    const cases = [
      ['familiar.attach', refusal('Open in Terminal', ATTACH.setting)],
      ['familiar.sendToBackground', refusal('The hand-off to the Claude Code panel', OFFICIAL.setting)],
      ['familiar.openInChatPanel', refusal('The hand-off to the Claude Code panel', OFFICIAL.setting)],
    ];
    await setting(ATTACH.setting, false);
    for (const [command, note] of cases) {
      await vscode.commands.executeCommand('notifications.clearAll');
      await vscode.commands.executeCommand(command);
      await waitFor(`the note of ${command}`, async () => (await session.ownNotices(note)).length > 0);
      assert.equal((await session.ownNotices()).length, 1, `${command}: one note, no question`);
      assert.notEqual(await session.quickPlaceholder(), session.NO_ROW_PICKER, `${command}: no session picker was opened (the refusal comes first)`);
    }
    await session.settle();
    assert.deepEqual(nothingHappened(), NOTHING);
  });

  it('the row menu of a Background job offers Open in Terminal only while its switch is on', async () => {
    // macOS and native title bars draw the menu outside the page: it cannot be read (the `when` clauses are in the manifest test).
    if (nativeMenus()) return undefined;
    await waitFor('the login row', async () => (await session.backgroundTexts()).some((x) => x.includes(LOGIN_ROW)));
    assert.ok((await rowMenu()).includes(titleOf(ATTACH.command)), 'offered by default');
    await setting(ATTACH.setting, false);
    await waitFor('the entry to leave', async () => !(await rowMenu()).includes(titleOf(ATTACH.command)), { timeoutMs: 30000 });
    await setting(ATTACH.setting, true);
    await waitFor('the menu to follow the setting', async () => (await rowMenu()).includes(titleOf(ATTACH.command)), { timeoutMs: 30000 });
    await setting(ATTACH.setting, false);
    await waitFor('the entry to leave again', async () => !(await rowMenu()).includes(titleOf(ATTACH.command)), { timeoutMs: 30000 });
    return undefined;
  });

  it('New Session opens a Familiar panel tab while the Claude Code switch is off: no terminal, no URI for the other extension, no other window', async () => {
    await vscode.commands.executeCommand('familiar.newSession');
    await waitFor('a Familiar panel tab', () => tabLabels().length === 1);
    await session.settle();
    const seen = nothingHappened();
    assert.deepEqual([seen.terminals, seen.windowRequests, seen.panelRequests], [[], [], []]);
  });

  it('New Session keeps the hand-off to the other extension while its switch is on (the stand-in receives the request)', async () => {
    await setting(OFFICIAL.setting, true);
    await vscode.commands.executeCommand('familiar.newSession');
    await waitFor('the request at the stand-in panel', () => session.panelRequests().length > 0 || undefined);
    assert.equal(tabLabels().length, 0, 'no Familiar tab');
  });
});
