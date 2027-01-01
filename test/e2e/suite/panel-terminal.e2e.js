'use strict';
// Open in Terminal by the keyboard in a real window: Ctrl+T (Cmd+T on a Mac) in the chat attaches that chat's own session in a terminal
// that takes the focus, and pressing it again shows the same terminal; with Open in Terminal off the key keeps its job in VS Code.
const assert = require('node:assert/strict');
const vscode = require('vscode');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const { PanelPage, panelTabs } = require('../lib/panel');
const { LOGIN, seed, attachedBytes, listedIdle, makeIdle } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor, waitPast } = require('../lib/wait');

const CTRL = 2;
const META = 4;
const TERMINAL_KEY = { key: 't', code: 'KeyT', windowsVirtualKeyCode: 84, modifiers: process.platform === 'darwin' ? META : CTRL };
/** A character typed on the keyboard, wherever the focus is. */
const TYPED = { key: 'q', code: 'KeyQ', windowsVirtualKeyCode: 81, text: 'q' };
const SETTING = 'attachInTerminal.enabled';
const NOTHING_HAPPENS_MS = 1500;

async function press(cdp, event) {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...event });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event, text: undefined });
}

const terminalsOfLogin = () => vscode.window.terminals.filter((t) => t.name.includes(LOGIN.name));
const focusBox = (page) => page.inner((d) => d.getElementById('cmp-text').focus());

describe('Chat panel: Ctrl+T opens the session of the chat in a terminal', needs('e2', 'e3', 'e4', 'e8'), () => {
  let page;

  before(() => session.open());
  beforeEach(async () => {
    await session.reset();
    makeIdle(LOGIN);
    seed(LOGIN, (t) => {
      t.user('Fix the login form');
      t.text('Done.');
    });
    await listedIdle(LOGIN);
  });
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name).catch(() => undefined);
    await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
    if (page) page.close();
    page = undefined;
  });
  after(() => session.close());

  async function openChat() {
    if (page) page.close();
    page = await PanelPage.open(LOGIN);
    await page.composerReady('the composer to know the session is live');
    await focusBox(page);
  }

  it('attaches that session, gives the terminal the keyboard and keeps the chat tab; a second press shows the same terminal', async () => {
    await openChat();
    await press(page.cdp, TERMINAL_KEY);
    await waitFor('the terminal of the session', () => terminalsOfLogin().length === 1 && vscode.window.activeTerminal === terminalsOfLogin()[0]);
    await waitFor('the attach of the id of this session', () => session.attachLog().some((e) => e.kind === 'attach' && e.job === LOGIN.id));
    assert.deepEqual(terminalsOfLogin()[0].creationOptions.shellArgs.slice(-2), ['attach', LOGIN.id]);
    await waitFor('what is typed to reach the session', async () => {
      if (!attachedBytes().includes('q')) await press(session.cdp(), TYPED);
      return attachedBytes().includes('q');
    });
    assert.equal(panelTabs().length, 1, 'the chat tab stays open');

    const [first] = terminalsOfLogin();
    await openChat();
    await press(page.cdp, TERMINAL_KEY);
    await waitFor('the same terminal in front again', () => vscode.window.tabGroups.activeTabGroup.activeTab.input instanceof vscode.TabInputTerminal);
    assert.deepEqual(terminalsOfLogin(), [first]);
  });

  it('is left to VS Code while Open in Terminal is off: its own Ctrl+T answers and no terminal starts', async () => {
    await session.familiar().update(SETTING, false, vscode.ConfigurationTarget.Global);
    await openChat();
    await press(page.cdp, TERMINAL_KEY);
    // Go to Symbol in Workspace: the quick input with the symbol prefix.
    await waitFor('the quick input of VS Code', () => session.cdp().evaluate(() => {
      const input = document.querySelector('.quick-input-widget input');
      return Boolean(input) && input.offsetParent !== null && input.value.startsWith('#');
    }));
    await waitPast(NOTHING_HAPPENS_MS, 'a terminal of the session would have opened by now');
    assert.deepEqual(terminalsOfLogin(), []);
  });
});
