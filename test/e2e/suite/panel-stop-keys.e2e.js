'use strict';
// Esc stops the running turn from anywhere in the Familiar tab, with real key events sent to the workbench page as the keyboard sends them
// (Chromium gives a key to the focused frame, the webview's included): the caret in the box, a click in the transcript, a footer button, after
// closing a popover, after the tab was revealed again, and the tab's own title in the editor tabs. Each Esc must reach the session as one Esc.
const assert = require('node:assert/strict');
const vscode = require('vscode');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const { PanelPage } = require('../lib/panel');
const { LOGIN, seed, basicConversation, makeIdle, frames } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor, waitPast } = require('../lib/wait');

const CTRL = 2;
const META = 4;
const ESCAPE = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };
const COMMAND_MENU = { key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, modifiers: process.platform === 'darwin' ? META : CTRL };
const STOP_BOUND_MS = 15000;
// The input channel opens its terminal (about 1 s) before it writes: a test that shows no Esc was written outwaits it.
const NO_WRITE_MS = 2500;
const FOCUS_NOTE_MS = 300;

/** One real key press on the workbench page: the browser hands it to whatever has the focus, a webview frame included. */
async function keyboard(event) {
  await session.cdp().send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event });
  await session.cdp().send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
}

/** A real left click on the empty part of the transcript, under its last item (the same frame offset as PanelPage.pointer). */
async function clickEmptyTranscript(panel) {
  const at = await panel.inner((d) => {
    const items = [...d.querySelectorAll('#tx-rows .tx-item')];
    const last = items[items.length - 1].getBoundingClientRect();
    const box = d.getElementById('cmp-box').getBoundingClientRect();
    return { x: Math.round(last.left + 40), y: Math.round((last.bottom + box.top) / 2) };
  });
  const offset = await panel.cdp.send('Runtime.evaluate', { expression: "(() => { const r = document.getElementById('active-frame').getBoundingClientRect(); return { x: r.left, y: r.top }; })()", returnByValue: true });
  const click = { x: at.x + offset.result.value.x, y: at.y + offset.result.value.y, button: 'left', clickCount: 1 };
  await panel.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: click.x, y: click.y });
  await panel.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...click });
  await panel.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...click });
}

const escapes = () => frames().filter((f) => f.frame === 'escape').length;
/** Where the keyboard focus is, for a failure message: the workbench's element and whether the panel's own document has the focus. */
const focusReport = async (panel) => {
  const workbench = await session.cdp().evaluate(() => (document.activeElement ? `${document.activeElement.tagName}.${String(document.activeElement.className).slice(0, 60)}` : 'nothing'));
  const inner = panel ? await panel.inner((d) => `${d.hasFocus()} ${d.activeElement ? `${d.activeElement.tagName}#${d.activeElement.id}.${String(d.activeElement.className).slice(0, 40)}` : ''}`).catch((e) => e.message) : '';
  return `workbench focus ${workbench}; panel document focus ${inner}`;
};
const stopped = (panel) => waitFor('the Esc at the fake attach', () => escapes() >= 1, { timeoutMs: STOP_BOUND_MS }).catch(async (err) => {
  throw new Error(`${err.message}; ${await focusReport(panel)}`);
});

describe('Chat panel: Esc stops the turn from anywhere in the tab', needs('e2', 'e3', 'e4'), () => {
  let page;
  before(() => session.open());
  beforeEach(async () => {
    await session.reset();
    seed(LOGIN, basicConversation);
    page = await PanelPage.open(LOGIN);
    await page.wait('the Stop button', (d) => !d.getElementById('cmp-stop').hidden && d.getElementById('cmp-stop').getAttribute('aria-disabled') === 'false');
    await page.wait('the page to be revealed', (d) => d.documentElement.hasAttribute('data-ready'));
  });
  afterEach(async (t) => {
    if (page) {
      if (!t.passed) await page.screenshot(t.name).catch(() => undefined);
      page.close();
      page = undefined;
    }
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  it('from the message box', async () => {
    await page.inner((d) => d.getElementById('cmp-text').focus());
    await keyboard(ESCAPE);
    await stopped(page);
  });

  it('after a click in the transcript (the click gives the box the focus, click-focus.js)', async () => {
    await clickEmptyTranscript(page);
    await keyboard(ESCAPE);
    await stopped(page);
  });

  it('with nothing focused on the page (its body)', async () => {
    assert.equal(await page.inner((d) => {
      if (d.activeElement) d.activeElement.blur();
      return d.activeElement === d.body;
    }), true);
    await keyboard(ESCAPE);
    await stopped(page);
  });

  it('from a footer button', async () => {
    await page.inner((d) => d.getElementById('cmp-model').focus());
    await keyboard(ESCAPE);
    await stopped(page);
  });

  it('closes an open popover first, then stops with the next press', async () => {
    await page.inner((d) => d.getElementById('cmp-text').focus());
    await keyboard(COMMAND_MENU);
    await page.wait('the Command menu', (d) => !d.getElementById('cmp-pop').hidden);
    await keyboard(ESCAPE);
    await page.wait('the menu to close', (d) => d.getElementById('cmp-pop').hidden);
    await waitPast(NO_WRITE_MS, 'the first Esc only closed the menu');
    assert.equal(escapes(), 0);
    await keyboard(ESCAPE);
    await stopped(page);
  });

  it('from the tab title in the editor tabs', async () => {
    const focused = await session.cdp().evaluate(() => {
      const tab = document.querySelector('.editor-group-container.active .tabs-container .tab.active');
      if (!tab) return false;
      tab.focus();
      return document.activeElement === tab;
    });
    assert.equal(focused, true, 'the active tab title has the focus');
    // The page tells the host that it lost the focus (panel.focus); a person's next key comes later than this.
    await waitPast(FOCUS_NOTE_MS, 'the page tells the host it lost the focus');
    await keyboard(ESCAPE);
    await stopped(page).catch(async (err) => {
      // Tells a keybinding that did not fire from a command that does not reach the page.
      await vscode.commands.executeCommand('familiar.panel.escape');
      const direct = await waitFor('the Esc of the command', () => escapes() >= 1, { timeoutMs: STOP_BOUND_MS }).then(() => 'works', () => 'fails too');
      throw new Error(`${err.message}; the command run directly ${direct}`);
    });
  });
  it('right after the tab is revealed again (its page is drawn anew), with no click in it', async () => {
    await vscode.commands.executeCommand('workbench.action.files.newUntitledFile');
    await waitFor('the text editor to have the focus', () => session.cdp().evaluate(() => Boolean(document.activeElement && document.activeElement.closest('.monaco-editor'))));
    page.close();
    await vscode.commands.executeCommand('familiar.openPanel', { session: { sessionId: LOGIN.sessionId, name: LOGIN.name || LOGIN.title, cwd: `${session.fixture.work}/${LOGIN.folder || 'alpha'}` } });
    page = await PanelPage.connect(LOGIN.name || LOGIN.title);
    await page.wait('the Stop button', (d) => !d.getElementById('cmp-stop').hidden && d.getElementById('cmp-stop').getAttribute('aria-disabled') === 'false');
    await keyboard(ESCAPE);
    await stopped(page);
  });

});

describe('Chat panel: Esc twice on an idle session with an empty box opens /rewind', needs('e2', 'e3', 'e4'), () => {
  let page;
  const rewindShown = () => page.inner((d) => {
    const title = d.getElementById('cv-title');
    return Boolean(title) && !title.closest('[hidden]') && /rewind/i.test(title.textContent);
  });
  before(() => session.open());
  beforeEach(async () => {
    await session.reset();
    seed(LOGIN, basicConversation);
    makeIdle(LOGIN);
    page = await PanelPage.open(LOGIN);
    await page.wait('the idle composer', (d) => d.getElementById('cmp-stop').hidden && !d.getElementById('cmp-box').hasAttribute('data-offline'));
    await page.wait('the page to be revealed', (d) => d.documentElement.hasAttribute('data-ready'));
    await page.inner((d) => d.getElementById('cmp-text').focus());
  });
  afterEach(async (t) => {
    if (page) {
      if (!t.passed) await page.screenshot(t.name).catch(() => undefined);
      page.close();
      page = undefined;
    }
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  it('two presses open the rewind view and write nothing to the session', async () => {
    await keyboard(ESCAPE);
    await keyboard(ESCAPE);
    await waitFor('the rewind view', rewindShown);
    assert.equal(escapes(), 0, 'no Esc reaches the session');
  });

  it('a held key is one press, and two presses far apart are two first presses', async () => {
    await session.cdp().send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...ESCAPE });
    await session.cdp().send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...ESCAPE, autoRepeat: true });
    await session.cdp().send('Input.dispatchKeyEvent', { type: 'keyUp', ...ESCAPE });
    await waitPast(1000, 'past the double press window');
    await keyboard(ESCAPE);
    await waitPast(NO_WRITE_MS, 'the view would open within this');
    assert.equal(await rewindShown(), false);
  });
});
