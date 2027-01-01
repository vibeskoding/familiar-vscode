'use strict';
// Open Claude TUI by the keyboard in a real window (and Open Terminal by the menu): Ctrl+Shift+T (Cmd+Shift+T on a Mac) in the chat attaches that chat's own session in a
// terminal that takes the focus, and pressing it again shows the same terminal; with Open Claude TUI off it keeps
// its job in VS Code, Reopen Closed Editor.
const assert = require('node:assert/strict');
const path = require('path');
const vscode = require('vscode');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const { PanelPage, panelTabs, cwdOf } = require('../lib/panel');
const { LOGIN, seed, attachedBytes, listedIdle, makeIdle } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor, waitPast } = require('../lib/wait');

const CTRL = 2;
const META = 4;
const SHIFT = 8;
const COMMAND_KEY = process.platform === 'darwin' ? META : CTRL;
const T_KEY = { code: 'KeyT', windowsVirtualKeyCode: 84 };
const TERMINAL_KEY = { ...T_KEY, key: 'T', modifiers: COMMAND_KEY | SHIFT };
/** A character typed on the keyboard, wherever the focus is. */
const TYPED = { key: 'q', code: 'KeyQ', windowsVirtualKeyCode: 81, text: 'q' };
const SETTING = 'attachInTerminal.enabled';
const NOTHING_HAPPENS_MS = 1500;

/** One key press. The terminal it opens covers the chat, whose page (and connection) can be gone before the key is up again (Windows CI): that is no failure. */
async function press(cdp, event) {
  let gone = false;
  cdp.closed.then(() => { gone = true; });
  try {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...event });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event, text: undefined });
  } catch (e) {
    if (!gone) throw e;
  }
}

const terminalsOfLogin = () => vscode.window.terminals.filter((t) => t.name.includes(LOGIN.name));
const focusBox = (page) => page.inner((d) => d.getElementById('cmp-text').focus());
const fileTab = (file) => vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) => t.input?.uri?.fsPath === file.fsPath);

describe('Chat panel: Ctrl+Shift+T opens the session of the chat in a terminal', needs('e2', 'e3', 'e4', 'e8'), () => {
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

  it('Open Terminal of the session menu opens a plain terminal in the folder of the session and touches nothing else', async () => {
    const before = [...vscode.window.terminals];
    const opened = () => vscode.window.terminals.filter((t) => !before.includes(t));
    await openChat();
    assert.equal(await page.click('#session-menu-button'), true);
    await page.wait('the menu item', (d) => Boolean(d.querySelector('#session-menu [data-item="shell"]')));
    assert.equal(await page.click('#session-menu [data-item="shell"]'), true);
    await waitFor('a new terminal with the keyboard', () => opened().length === 1 && vscode.window.activeTerminal === opened()[0]);
    assert.deepEqual(Object.keys(opened()[0].creationOptions), ['cwd']);
    assert.equal(path.resolve(opened()[0].creationOptions.cwd), path.resolve(cwdOf(LOGIN)));
    await waitPast(NOTHING_HAPPENS_MS, 'input to the session would have arrived by now');
    assert.equal(attachedBytes(), '', 'nothing is typed into the session');
    opened()[0].dispose();
  });

  it('is left to VS Code while Open Claude TUI is off: Reopen Closed Editor answers and no terminal starts', async () => {
    await session.familiar().update(SETTING, false, vscode.ConfigurationTarget.Global);
    await openChat();
    const file = vscode.Uri.file(path.join(session.fixture.work, 'alpha', 'reopened.txt'));
    await vscode.workspace.fs.writeFile(file, Buffer.from('closed once\n'));
    // Beside the chat, which stays in view with its page; the file's own tab is closed, whatever has the focus.
    await vscode.window.showTextDocument(file, { preview: false, viewColumn: vscode.ViewColumn.Two });
    await vscode.window.tabGroups.close(await waitFor('the tab of the file', () => fileTab(file)));
    await waitFor('the file to go', () => !fileTab(file));
    await focusBox(page);
    await press(page.cdp, TERMINAL_KEY);
    await waitFor('the closed file back', () => vscode.window.activeTextEditor?.document.uri.fsPath === file.fsPath);
    await waitPast(NOTHING_HAPPENS_MS, 'a terminal of the session would have opened by now');
    assert.deepEqual(terminalsOfLogin(), []);
  });
});
