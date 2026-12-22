'use strict';
// The Familiar chat panel in a real VS Code build: open a session in the panel and check that the page loaded. This is the one check no
// other test can make: only a real webview host hands the extension a real `cspSource` (a list such as `'self' https://*.vscode-cdn.net`),
// and a page built with a source it refuses shows "This session could not load" instead of a header. The unit tests build the page with
// sources of their own and passed while every tab failed in VS Code.
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const { SAVED } = require('../fixtures/data');
const session = require('../lib/session');
const { findWebview } = require('../lib/webview');
const { waitFor } = require('../lib/wait');
const path = require('path');

const SESSION = SAVED[0];
const COULD_NOT_LOAD = 'could not load';
const PAGE_MS = 45000;

describe('The Familiar chat panel loads', () => {
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name);
  });
  after(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    session.close();
  });

  it('opens a session in the panel: the header and the transcript are drawn, and no "could not load" notice appears', async () => {
    await vscode.commands.executeCommand('familiar.openPanel', { session: { sessionId: SESSION.sessionId, name: SESSION.title, cwd: path.join(session.fixture.work, SESSION.folder) } });
    const page = await findWebview(session.fixture.debugPort, () => Boolean(document.getElementById('panel') && document.getElementById('title') && document.getElementById('tx-rows')), { timeoutMs: PAGE_MS });
    try {
      const drawn = await waitFor('the transcript to be drawn', () => page.evaluate(() => {
        const user = document.querySelector('.tx-item.user .bubble-text');
        const reply = document.querySelector('.tx-item.reply .md');
        return user && reply ? { title: document.getElementById('title').textContent, user: user.textContent, reply: reply.textContent.trim(), header: Boolean(document.querySelector('.header .actions')) } : undefined;
      }), { timeoutMs: PAGE_MS });
      assert.equal(drawn.title, SESSION.title, 'the header shows the session title');
      assert.equal(drawn.header, true, 'the header buttons are there');
      assert.equal(drawn.user, SESSION.title, 'the first prompt is drawn');
      assert.equal(drawn.reply, SESSION.reply, 'the reply is drawn as text');
      const rawKeys = await page.evaluate(() => /\b(?:trn|tool|work|tbl|code|fmt|st|bm|shell|err|link|hdr)\.[a-z][A-Za-z.]*\b/.test(document.body.innerText));
      assert.equal(rawKeys, false, 'no raw copy key shows in the page');
    } finally {
      page.close();
    }
    const notices = await session.notices(COULD_NOT_LOAD);
    assert.deepEqual(notices.map((n) => n.text), [], 'no "could not load" notice');
    assert.equal(vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => /familiar\.panel/.test(String(t.input && t.input.viewType))).length, 1, 'one panel tab is open');
  });
});
