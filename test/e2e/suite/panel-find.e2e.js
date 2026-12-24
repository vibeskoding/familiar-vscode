'use strict';
// Find in a real window: Ctrl+F (Cmd+F on a Mac) opens and closes History in the Familiar panel with real key events, which the webview
// forwards to VS Code's keybinding service; editors and the sidebar keep their own Find, and a user's keybindings.json wins.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const { PanelPage } = require('../lib/panel');
const { LOGIN, seed } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor } = require('../lib/wait');

const ALT = 1;
const CTRL = 2;
const META = 4;
const MOD = process.platform === 'darwin' ? META : CTRL;
const FIND = { key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, modifiers: MOD };
const REBOUND = { key: 'h', code: 'KeyH', windowsVirtualKeyCode: 72, modifiers: CTRL | ALT };
const ESCAPE = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };
const SETTLE_MS = 500;

/** A real key, sent to the DevTools target `cdp` (the panel's webview or the workbench page), as the keyboard would. */
async function chord(cdp, event) {
  await Promise.all(['rawKeyDown', 'keyUp'].map((type) => cdp.send('Input.dispatchKeyEvent', { type, ...event })));
}

const state = (page) => page.inner((d) => ({ open: !d.getElementById('history-pop').hidden, focus: d.activeElement ? d.activeElement.id : '' }));
const opened = (page) => waitFor('History open with its search field focused', async () => {
  const now = await state(page);
  return now.open && now.focus === 'history-search';
});
const closed = (page) => waitFor('History closed with the focus in the message box', async () => {
  const now = await state(page);
  return !now.open && now.focus === 'cmp-text';
});
const focusBox = (page) => page.inner((d) => d.getElementById('cmp-text').focus());
const pause = () => new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
const drawn = (selector) => waitFor(`${selector} in the workbench`, () => session.cdp().evaluate((s) => Boolean(document.querySelector(s)), selector));

describe('Chat panel: Find opens History', needs('e2', 'e3'), () => {
  let page;
  const keybindings = () => path.join(session.fixture.userData, 'User', 'keybindings.json');

  before(() => session.open());
  beforeEach(async () => {
    await session.reset();
    seed(LOGIN, (t) => {
      t.user('Fix the login form');
      t.text('Done.');
    });
    page = await PanelPage.open(LOGIN);
    await page.wait('the page to be revealed', (d) => d.documentElement.hasAttribute('data-ready'));
    await focusBox(page);
  });
  afterEach(async (t) => {
    fs.rmSync(keybindings(), { force: true });
    if (!t.passed) await session.screenshot(t.name).catch(() => undefined);
    if (page) page.close();
    page = undefined;
  });
  after(() => session.close());

  it('opens and closes from the message box with the same key, and with Esc', async () => {
    await chord(page.cdp, FIND);
    await opened(page);
    await chord(page.cdp, FIND);
    await closed(page);
    await chord(page.cdp, FIND);
    await opened(page);
    await chord(page.cdp, ESCAPE);
    await closed(page);
  });

  it('leaves Find to a text editor and to the sidebar tree', async () => {
    await vscode.commands.executeCommand('familiar.projects.focus');
    await waitFor('the focus in the sidebar', () => session.cdp().evaluate(() => Boolean(document.activeElement && document.activeElement.closest('.part.sidebar'))));
    await chord(session.cdp(), FIND);
    await pause();
    assert.equal((await state(page)).open, false, 'History stays shut while the sidebar has the focus');

    const doc = await vscode.workspace.openTextDocument({ content: 'alpha beta' });
    await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside });
    await chord(session.cdp(), FIND);
    await drawn('.part.editor .find-widget.visible');
    assert.equal((await state(page)).open, false, 'History stays shut in a text editor');
  });

  it('follows the user\'s own keybinding: the new key opens History and the removed one does not', async () => {
    fs.writeFileSync(keybindings(), JSON.stringify([
      { key: process.platform === 'darwin' ? 'cmd+f' : 'ctrl+f', command: '-familiar.panel.history' },
      { key: 'ctrl+alt+h', command: 'familiar.panel.history' },
    ]));
    // VS Code reads the file when it changes; press until the new binding is in.
    await waitFor('the rebound key to open History', async () => {
      if (!(await state(page)).open) await chord(page.cdp, REBOUND);
      await pause();
      return (await state(page)).open;
    });
    await chord(page.cdp, REBOUND);
    await closed(page);
    await chord(page.cdp, FIND);
    await pause();
    assert.equal((await state(page)).open, false, 'the removed Ctrl+F binding does nothing, the page included');
  });
});
