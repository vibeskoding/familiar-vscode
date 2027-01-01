'use strict';
// The mode picker of the chat panel in a real window: a switch that cannot end in Bypass is made at once; one that can is asked by the host in a
// notification first (never a modal dialog); a switch that would pass a looser mode while a turn runs waits for the turn to end. Where the
// session's screen can be read (Linux, macOS) the fake attach draws it; elsewhere a switch is the one blind step of Shift+Tab, which is
// always asked and then locks the picker. Contract rules: FC-CMP-16 as superseded by D-mode-ask (docs/chat-panel-decisions.md).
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
const HELD = job(3, 'Wait for the turn');
const UNREAD = job(4, 'A screen with no mode');
// Familiar reads no screen on Windows: there the switch is the blind step.
const READABLE = process.platform !== 'win32';
/** Registers a test of what only a readable screen allows (the Node 20 runner of VS Code 1.94 takes no `skip` on a single test). */
const itReadable = READABLE ? it : () => undefined;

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

  const shownMode = (name) => page.wait(`the mode ${name}`, (d, w, text) => d.getElementById('cmp-mode-name').textContent.trim() === text, name);

  /**
   * The panel of a new job whose transcript runs in each of `modes` in turn, once its footer shows the last one. Its screen shows that mode
   * too, with what `screen` adds to the fake CLI's row; `screen: null` draws a screen with no mode.
   */
  async function openInMode(row, modes, shown, screen = {}) {
    session.addBackground(row);
    if (screen) session.setAgent(row.id, { mode: modes.at(-1), ...screen });
    seed(row, (t) => {
      basicConversation(t);
      for (const mode of modes) t.permissionMode(mode);
    });
    await listedIdle(row);
    page = await PanelPage.open(row);
    await page.composerReady('the composer to know the session is live');
    await shownMode(shown);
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
  const presses = () => frames().filter((f) => f.frame === 'cycleMode').length;
  const dialogShown = () => session.cdp().evaluate(() => Boolean(document.querySelector('.monaco-dialog-box')));
  const question = async () => (await session.ownNotices(QUESTION))[0];

  it(`a switch that cannot end in Bypass is ${READABLE ? 'made at once, with no question' : 'asked in a notification where the screen cannot be read'}`, async () => {
    await openInMode(STEP, ['default'], 'Ask first');
    await pick('Edit freely');
    if (!READABLE) {
      // A blind step can land in another mode than the one shown, so it is always asked.
      await waitFor('the host to ask', question);
      assert.equal(presses(), 0, 'nothing is pressed before the answer');
      await session.clickNoticeButton(QUESTION, 'Switch');
    }
    await pressed();
    assert.equal(attachedBytes(), `${ESC}[Z`, 'exactly one press of the cycle key');
    assert.equal(await question(), undefined, 'nothing is asked any more');
    assert.equal(await dialogShown(), false, 'and no dialog');
    if (READABLE) return shownMode('Edit freely');
    // Without a readable screen the press cannot be confirmed and the host holds the lock: choosing again presses nothing.
    await page.click('#cmp-mode');
    await page.inner((d) => [...d.querySelectorAll('#cmp-pop .cmp-row')].find((r) => r.getAttribute('aria-disabled') === 'false' && r.getAttribute('aria-checked') !== 'true')?.click());
    await waitPast(SETTLE_AND_CONFIRM_MS, 'a second press would take up to 1 s to open its terminal');
    assert.equal(presses(), 1, 'still one press');
    return page.wait('what the user is told', (d) => /mode change sent|mode is not known yet/i.test(d.body.innerText));
  });

  itReadable('a switch through a looser mode is refused while a turn runs and made once it is over, with agents below the status line', async () => {
    await openInMode(HELD, ['acceptEdits'], 'Edit freely', { agentTree: 2 });
    session.setAgent(HELD.id, { state: 'working', status: 'busy' });
    await pick('Ask first');
    await page.wait('what the user is told', (d) => d.body.innerText.includes('Wait for the turn to end: this switch passes through Bypass'));
    assert.equal(presses(), 0, 'nothing is pressed while the turn runs');
    session.setAgent(HELD.id, { state: 'done', status: 'idle' });
    await pick('Ask first');
    await waitFor('the walk to Ask first', () => presses() === 4, { timeoutMs: SEND_BOUND_MS });
    await shownMode('Ask first');
    assert.equal(await question(), undefined, 'nothing was asked');
  });

  itReadable('a screen that says no mode gets no press: the user is told', async () => {
    await openInMode(UNREAD, ['default'], 'Ask first', null);
    await pick('Edit freely');
    await page.wait('what the user is told', (d) => d.body.innerText.includes('The mode could not be read from the session. Try again'));
    assert.equal(presses(), 0);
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
