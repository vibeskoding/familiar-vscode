'use strict';
// The composer's `/` menu in a real window: a command whose screen only the terminal shows (the CLI writes no record while it is open, and
// none at all for some), a command queued behind a turn, and a command the panel has its own control for. Every row of the menu has its own
// expectation in test/page/slash-menu.test.js and test/vscode/slash-menu.test.js.
const assert = require('node:assert/strict');
const fs = require('fs');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const session = require('../lib/session');
const { PanelPage } = require('../lib/panel');
const { LOGIN, BILLING, seed, basicConversation, makeIdle, frames } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor } = require('../lib/wait');

const SEND_BOUND_MS = 25000;
// The screen is shown in the user's own attach of the session (extension.js `showAttach`, the terminal Open in Terminal uses), not in the hidden
// "Familiar input" one, whose size is the session's when it attached (owner report, 2026-12-25).
const OWN_ATTACH = 'claude · ';
const ESC = '\u001b';

const notice = (page) => page.inner((d) => d.getElementById('cmp-notice').innerText.trim());
const pasted = (text) => frames().filter((f) => f.frame === 'paste' && f.text === text);
const screenOpen = (row) => JSON.parse(fs.readFileSync(session.fixture.stateFile, 'utf8')).sessions.some((s) => s.id === row.id && s.waitingFor === 'dialog open');
/** The open view of a command: it is titled by the view's name (core/composer-copy.js `cmd.title.*`) and then the command itself. */
const commandView = (page, name, command) => page.wait(`the view of ${command}`, (d, w, heading, typed) => {
  const title = d.querySelector('.cv-layer:not([hidden]) #cv-title');
  const part = (selector) => title && title.querySelector(selector) && title.querySelector(selector).textContent;
  return part('.cv-name') === heading && part('.cv-command') === typed;
}, name, command);

async function choose(page, id) {
  await page.click('#cmp-cmds');
  await page.wait('the menu', (d) => Boolean(d.querySelector('#cmp-pop .cmp-row')));
  // The menu can still be filling (commands arrive after it opens), which moves its rows: wait for the row instead of looking once.
  await waitFor(`the ${id} row on top where it is clicked`, () => page.pointer(`#cmp-opt-${id}`), { timeoutMs: SEND_BOUND_MS });
}

describe('Chat panel: the / menu (E4)', needs('e2', 'e3', 'e4'), () => {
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

  async function openSession(row, { working = false } = {}) {
    seed(row, basicConversation);
    if (!working) makeIdle(row);
    page = await PanelPage.open(row);
    await page.composerReady('the composer to know the session is live');
    return page;
  }

  /** The session's own terminal is in front with the command's screen and the panel says why; Esc there closes it. */
  async function closeScreen(command, row) {
    await waitFor('the screen to open', () => screenOpen(row), { timeoutMs: SEND_BOUND_MS });
    const shown = await waitFor('the session\'s own terminal in front', () => {
      // By this session's name: the active terminal can still be the one an earlier test left, already disposed.
      const front = vscode.window.activeTerminal;
      return front && front.name === `${OWN_ATTACH}${row.name}` && front.exitStatus === undefined ? front : undefined;
    }, { timeoutMs: SEND_BOUND_MS });
    await waitFor('the reason', async () => (await notice(page)).startsWith(`${command} opened a screen`), { timeoutMs: SEND_BOUND_MS });
    shown.sendText(ESC, false);
    await waitFor('the screen to close', () => !screenOpen(row), { timeoutMs: SEND_BOUND_MS });
  }

  /** A command whose screen only the terminal has (or a view's Open in terminal): the panel types it only on the click. */
  async function askForTerminal(id, command, heading = 'In the CLI') {
    await choose(page, id);
    await commandView(page, heading, command);
    assert.equal(pasted(command).length, 0, 'nothing is typed before the click');
    assert.equal(await page.click('.cv-layer .cv-foot .dgs-rec'), true, 'the view has the button that opens the terminal');
  }

  it('a view\'s Open in terminal types the command only on the click, once, and shows the terminal', async () => {
    await openSession(BILLING);
    await askForTerminal('usage', '/usage', 'Usage');
    await closeScreen('/usage', BILLING);
    assert.equal(pasted('/usage').length, 1);
  });

  it('while a turn runs the command is said to be queued, and its screen is shown when the turn ends', async () => {
    await openSession(LOGIN, { working: true });
    await askForTerminal('usage', '/usage', 'Usage');
    await waitFor('the queued note', async () => (await notice(page)).startsWith('/usage is queued'), { timeoutMs: SEND_BOUND_MS });
    makeIdle(LOGIN);
    await closeScreen('/usage', LOGIN);
    assert.equal(pasted('/usage').length, 1);
  });

  it('a command the panel has a view for opens it and types nothing', async () => {
    await openSession(BILLING);
    await choose(page, 'mcp');
    await commandView(page, 'MCP servers', '/mcp');
    assert.equal(frames().length, 0);
  });

  it('typed /model opens the panel\'s own picker and types nothing', async () => {
    await openSession(BILLING);
    await page.setText('/model');
    await page.key('Enter');
    await page.wait('the model picker', (d) => d.getElementById('cmp-pop').dataset.kind === 'model' && !d.getElementById('cmp-pop').hidden);
    assert.equal(frames().length, 0);
  });
});
