'use strict';
// The mode picker of the chat panel in a real window: a step that cannot end in Bypass is pressed at once; one that can is asked by the host in a
// notification first (never a modal dialog); a press locks the picker. The fake session's screen says no mode, so every switch here is the one
// blind step of Shift+Tab. Contract rules: FC-CMP-16 as superseded by D-mode-ask (docs/chat-panel-decisions.md).
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const session = require('../lib/session');
const { PanelPage } = require('../lib/panel');
const { seed, basicConversation, listedIdle, frames, attachedBytes, inputActivity } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor, waitPast } = require('../lib/wait');

const ESC = '\u001b';
const SEND_BOUND_MS = 25000;
// The input channel waits 1 s after it opens its terminal and confirms a message for 1.5 s before it sends once more.
const SETTLE_AND_CONFIRM_MS = 2800;
const QUESTION = 'Switch this session to';

/**
 * A running, idle job of this file alone: a press and a session seen in Bypass are remembered per session in the editor's state, which a
 * reset does not clear, so no other test may meet them.
 */
const job = (n, name) => ({ id: `0d0de00${n}`, sessionId: `77777777-7777-4777-8777-77777777777${n}`, name, state: 'done', status: 'idle', alive: true, ageMs: 60000, detail: 'Waiting for you', reply: 'Done.' });
const STEP = job(1, 'Step to edit freely');
const ASKED = job(2, 'Step into Bypass');

describe('Chat panel: the mode picker (E4)', needs('e2', 'e3', 'e4'), () => {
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

  /** The panel of a new job whose transcript runs in each of `modes` in turn, once its footer shows the last one. */
  async function openInMode(row, modes, shown) {
    session.addBackground(row);
    seed(row, (t) => {
      basicConversation(t);
      for (const mode of modes) t.permissionMode(mode);
    });
    await listedIdle(row);
    page = await PanelPage.open(row);
    await page.composerReady('the composer to know the session is live');
    await page.wait(`the mode ${shown}`, (d, w, name) => d.getElementById('cmp-mode-name').textContent.trim() === name, shown);
  }

  /** Opens the picker and clicks the row named `title`. */
  async function pick(title) {
    await page.click('#cmp-mode');
    await page.wait(`the ${title} row`, (d, w, name) => {
      const row = [...d.querySelectorAll('#cmp-pop .cmp-mode-row')].find((r) => r.querySelector('.cmp-mode-title').textContent === name);
      if (!row || row.getAttribute('aria-disabled') !== 'false') return false;
      row.click();
      return true;
    }, title);
  }

  /** The Shift+Tab frame at the fake attach; a failure names what the attach did see and what the user was told. */
  const pressed = () => waitFor('the Shift+Tab frame', () => frames().some((f) => f.frame === 'cycleMode'), { timeoutMs: SEND_BOUND_MS }).catch(async (err) => {
    const told = await page.inner((d) => d.getElementById('composer-region').innerText);
    throw new Error(`${err.message}\nattach log: ${JSON.stringify(session.attachLog())}\ncomposer: ${JSON.stringify(told)}`);
  });
  const dialogShown = () => session.cdp().evaluate(() => Boolean(document.querySelector('.monaco-dialog-box')));
  const question = async () => (await session.ownNotices(QUESTION))[0];

  it('a step that cannot end in Bypass is pressed at once, with no question, and the picker is then locked', async () => {
    await openInMode(STEP, ['default'], 'Ask first');
    await pick('Edit freely');
    await pressed();
    assert.equal(attachedBytes(), `${ESC}[Z`, 'exactly one press of the cycle key');
    assert.equal(await question(), undefined, 'nothing was asked');
    assert.equal(await dialogShown(), false, 'and no dialog');
    // The screen of this session says no mode, so the press cannot be confirmed and the host holds the lock: choosing again presses nothing.
    await page.click('#cmp-mode');
    await page.inner((d) => [...d.querySelectorAll('#cmp-pop .cmp-row')].find((r) => r.getAttribute('aria-disabled') === 'false' && r.getAttribute('aria-checked') !== 'true')?.click());
    await waitPast(SETTLE_AND_CONFIRM_MS, 'a second press would take up to 1 s to open its terminal');
    assert.equal(frames().filter((f) => f.frame === 'cycleMode').length, 1, 'still one press');
    await page.wait('what the user is told', (d) => /mode change sent|mode is not known yet/i.test(d.body.innerText));
  });

  it('a step into Bypass is asked in a notification, not a dialog: closed writes nothing, Switch presses once', async () => {
    await openInMode(ASKED, ['bypassPermissions', 'plan'], 'Plan only');
    await pick('Bypass');
    const asked = await waitFor('the host to ask', question);
    assert.ok(asked.text.includes('Switch this session to Bypass?'), asked.text);
    assert.equal(await dialogShown(), false, 'no modal dialog');
    await vscode.commands.executeCommand('notifications.clearAll');
    await waitFor('the question to go', async () => !(await question()));
    await waitPast(SETTLE_AND_CONFIRM_MS, 'a press that would be written takes up to 1 s to open its terminal');
    assert.deepEqual(inputActivity(), [], 'closing it wrote nothing (the screen is read through an attach, which writes nothing)');

    await pick('Bypass');
    await waitFor('the host to ask again', question);
    await session.clickNoticeButton(QUESTION, 'Switch');
    await pressed();
    assert.equal(attachedBytes(), `${ESC}[Z`, 'exactly one press of the cycle key');
  });
});
