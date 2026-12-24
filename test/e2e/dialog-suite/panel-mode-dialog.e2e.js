'use strict';
// The mode picker of the chat panel (FC-CMP-16): the host asks in a MODAL dialog, names the step, presses once and then locks the picker.
// These tests live apart from suite/panel-send.e2e.js on purpose: VS Code refuses every modal dialog in a window started with
// --extensionTestsPath (skipDialogs = isExtensionDevelopment && extensionTestsLocationURI: "DialogService: refused to show dialog in tests"),
// so the host's question never shows there. This folder runs in a window without that flag, through fixtures/dialog-runner and run.js
// (runDialogSuite). The dialog is read and answered over DevTools in the real workbench (.monaco-dialog-box), the real modal.
// Contract rule: FC-CMP-16 (docs/chat-panel/contract/feature-contracts.md).
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const session = require('../lib/session');
const { PanelPage } = require('../lib/panel');
const { LOGIN, BILLING, seed, basicConversation, makeIdle, frames, attachedBytes, inputActivity } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor, waitPast } = require('../lib/wait');

const ESC = '\u001b';
const SEND_BOUND_MS = 25000;
// The input channel waits 1 s after it opens its terminal and confirms a message for 1.5 s before it sends once more.
const SETTLE_AND_CONFIRM_MS = 2800;

describe('Chat panel: mode picker dialog (E4)', needs('e2', 'e3', 'e4'), () => {
  let page;
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    if (page) {
      if (!t.passed) await page.screenshot(t.name).catch(() => undefined);
      page.close();
      page = undefined;
    }
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  /** The panel of `row` with `build` as its transcript, idle (a finished turn). */
  async function openSession(row, { build = basicConversation } = {}) {
    seed(row, build);
    makeIdle(row);
    page = await PanelPage.open(row);
    await page.wait('the composer to know the session is live', (d) => d.getElementById('cmp-text') && !d.getElementById('cmp-box').hasAttribute('data-offline'));
    return page;
  }

  describe('the mode picker (FC-CMP-16)', () => {
    /** Waits for the press at the fake attach; a failure names what the attach did see and what the user was told. */
    const pressed = () => waitFor('the Shift+Tab frame', () => frames().some((f) => f.frame === 'cycleMode'), { timeoutMs: SEND_BOUND_MS }).catch(async (err) => {
      const attached = session.attachLog().map((e) => `${e.at} ${e.kind} ${e.frame || ''} ${e.pid || ''} ${e.text === undefined ? '' : JSON.stringify(e.text)}`);
      const calls = session.cliCalls().filter((c) => c.args[0] === 'attach').map((c) => c.at);
      const told = await page.inner((d) => d.getElementById('composer-region').innerText);
      throw new Error(`${err.message}\nattach calls: ${JSON.stringify(calls)}\nattach log: ${JSON.stringify(attached)}\ncomposer: ${JSON.stringify(told)}`);
    });
    const modeSeed = (t) => {
      basicConversation(t);
      t.permissionMode('default');
    };
    // The current mode's row is checked and can be picked (it only closes the menu); the next step is the other enabled row.
    /** Opens the picker, clicks the next step and resolves that row's label. */
    const pickNext = async () => {
      await page.click('#cmp-mode');
      const next = await page.wait('the next mode row', (d) => {
        const row = [...d.querySelectorAll('#cmp-pop .cmp-row')].find((r) => r.getAttribute('aria-disabled') === 'false' && r.getAttribute('aria-checked') !== 'true');
        return row ? row.innerText.split('\n')[0].trim() : null;
      });
      await page.inner((d) => [...d.querySelectorAll('#cmp-pop .cmp-row')].find((r) => r.getAttribute('aria-disabled') === 'false' && r.getAttribute('aria-checked') !== 'true').click());
      return next;
    };
    const dialog = () => session.cdp().evaluate(() => {
      const box = document.querySelector('.monaco-dialog-box');
      return box ? { kind: 'modal', text: box.innerText, buttons: [...box.querySelectorAll('.dialog-buttons .monaco-button')].map((b) => b.textContent.trim()) } : null;
    });
    /** The question the host asks: a modal dialog, or (what a non-modal host notification is) a notice with the question and its buttons. */
    const question = async () => {
      const modal = await dialog();
      if (modal) return modal;
      const [notice] = await session.ownNotices('Switch this session to');
      return notice ? { kind: 'notice', text: notice.text, buttons: notice.buttons.map((b) => b.label) } : null;
    };
    const answer = async (asked, label) => {
      if (asked.kind === 'notice') return session.clickNoticeButton('Switch this session to', label);
      return session.cdp().evaluate((wanted) => {
        const button = [...document.querySelectorAll('.monaco-dialog-box .dialog-buttons .monaco-button')].find((b) => b.textContent.trim() === wanted);
        if (button) button.click();
        return Boolean(button);
      }, label);
    };
    /** Declines: Cancel on a modal; a notice has no cancel button, it is closed. */
    const decline = async (asked) => {
      const cancel = asked.buttons.find((b) => /cancel/i.test(b));
      if (cancel) return answer(asked, cancel);
      await vscode.commands.executeCommand('notifications.clearAll');
      return true;
    };
    const configuration = () => vscode.workspace.getConfiguration('window');

    // The host's modal is drawn in the page only with the custom dialog style (macOS defaults to native dialogs, which no test can read).
    before(() => configuration().update('dialogStyle', 'custom', vscode.ConfigurationTarget.Global));
    after(() => configuration().update('dialogStyle', undefined, vscode.ConfigurationTarget.Global));

    // A step that was pressed is remembered per session (in the editor's state, across tabs and reloads: FC-CMP-16), so each test has its own session.
    const readyPicker = async (row) => {
      await openSession(row, { build: modeSeed });
      await page.wait('a known mode', (d) => d.getElementById('cmp-mode-name').textContent.trim() !== '' && !/unknown/i.test(d.getElementById('cmp-mode-name').textContent));
    };

    it('asks through the host, naming the step, before any press: declining writes nothing, confirming presses once, and the picker locks (FC-CMP-16)', async () => {
      await readyPicker(BILLING);
      const step = await pickNext();
      const asked = await waitFor('the host to ask', question);
      assert.ok(asked.text.includes(step), `the question names the step "${step}": ${JSON.stringify(asked.text)}`);
      assert.equal(await decline(asked), true);
      await waitFor('the question to go', async () => !(await question()));
      await waitPast(SETTLE_AND_CONFIRM_MS, 'a press that would be written takes up to 1 s to open its terminal');
      assert.deepEqual(inputActivity(), [], 'declining wrote nothing (the screen is read through an attach, which writes nothing)');

      await pickNext();
      const again = await waitFor('the host to ask again', question);
      const confirm = again.buttons.find((b) => !/cancel/i.test(b));
      assert.ok(confirm, `a confirming button: ${JSON.stringify(again.buttons)}`);
      assert.equal(await answer(again, confirm), true);
      await pressed();
      assert.equal(attachedBytes(), `${ESC}[Z`, 'exactly one press of the cycle key');
    });

    it('asks in a modal dialog of the host, not in a notification the user can miss (FC-CMP-16: "a modal dialog of the host")', async () => {
      await readyPicker(LOGIN);
      await pickNext();
      const asked = await waitFor('the host to ask', question);
      assert.equal(asked.kind, 'modal', `the question is ${asked.kind}: ${JSON.stringify(asked.text)}`);
      await decline(asked);
    });

    it('after one confirmed press the picker is locked: no row starts a second change and the reason says a change is in progress (FC-CMP-16)', async () => {
      await readyPicker(LOGIN);
      await pickNext();
      const asked = await waitFor('the host to ask', question);
      assert.equal(await answer(asked, asked.buttons.find((b) => !/cancel/i.test(b))), true);
      await pressed();
      // Where screens can be read at all (Linux, macOS) every row stays enabled; this fake session's screen says no mode, so the press could not be
      // confirmed and the host holds the lock: choosing again presses nothing and says why.
      await page.click('#cmp-mode');
      await page.inner((d) => [...d.querySelectorAll('#cmp-pop .cmp-row')].find((r) => r.getAttribute('aria-disabled') === 'false' && r.getAttribute('aria-checked') !== 'true')?.click());
      await waitPast(SETTLE_AND_CONFIRM_MS, 'a second press would take up to 1 s to open its terminal');
      assert.equal(frames().filter((f) => f.frame === 'cycleMode').length, 1, 'still one press');
      assert.equal(await question(), null, 'and nothing is asked');
      await page.wait('what the user is told', (d) => /mode change sent|mode is not known yet/i.test(d.body.innerText));
    });
  });
});
