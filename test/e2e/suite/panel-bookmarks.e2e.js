'use strict';
// The Bookmarks pane of the Familiar chat panel (epic E7b; contract BMK, FC-BMK-03 to 16): the header button opens and closes the pane;
// the bookmark icon under a reply saves it (three fields, no text: the text is read from the transcript when the list opens); the pane lists
// the bookmarks of this session or of all sessions, shows the whole reply of the one selected, removes with Undo, and keeps them when the
// tab is closed and opened again. Skipped with its reason until epic E7b is in the build (lib/features.js); the selectors below are the
// ones of that epic's page (`src/webview/bookmarks.js`) and are the place to fix when it names something differently.
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const { PanelPage, closePanels, panelTabs } = require('../lib/panel');
const { LOGIN, BILLING, seed, basicConversation } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor } = require('../lib/wait');

const REPLY = 'The session cookie lacked SameSite.';
const BOOKMARK_BUTTON = '#tx-rows [data-act="bookmark"]';
const pressed = (page, selector) => page.inner((d, w, sel) => { const el = d.querySelector(sel); return el ? el.getAttribute('aria-pressed') : null; }, selector);
const paneOpen = (page) => page.inner((d) => !d.getElementById('pane').hidden);
const rows = (page) => page.inner((d) => [...d.querySelectorAll('#pane .bm-row')].map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
const emptyTitle = (page) => page.inner((d) => { const e = d.querySelector('#pane .bm-empty:not([hidden]) .bm-empty-title'); return e ? e.textContent : null; });

describe('Chat panel: the Bookmarks pane (E7b)', needs('e2', 'e3', 'e7b'), () => {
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

  const open = async (row = LOGIN) => {
    seed(row, basicConversation);
    page = await PanelPage.open(row);
    await page.wait('the reply', (d) => d.getElementById('tx-rows').innerText.includes('SameSite'));
    return page;
  };
  const bookmarkReply = async () => {
    assert.equal(await page.click(BOOKMARK_BUTTON), true, 'the reply has a bookmark icon');
    await waitFor('the icon to be pressed', async () => (await pressed(page, BOOKMARK_BUTTON)) === 'true');
  };

  it('the header button opens the pane with an empty state and closes it again (FC-BMK-01, 02)', async () => {
    await open();
    assert.equal(await paneOpen(page), false, 'closed at first');
    assert.equal(await pressed(page, '#bookmark'), 'false');
    await page.click('#bookmark');
    await waitFor('the pane', () => paneOpen(page));
    assert.equal(await pressed(page, '#bookmark'), 'true');
    await waitFor('the empty state', async () => (await emptyTitle(page)) !== null);
    assert.match(await emptyTitle(page), /No bookmarks/);
    await page.click('#bookmark');
    await waitFor('the pane to close', async () => !(await paneOpen(page)));
  });

  it('the icon under a reply saves it: the pane lists it with the start of the reply, and it survives closing the tab (FC-BMK-08, 13)', async () => {
    await open();
    await bookmarkReply();
    await page.click('#bookmark');
    await waitFor('one row', async () => (await rows(page)).length === 1);
    assert.ok((await rows(page))[0].includes('The session cookie'), `the row holds the reply: ${(await rows(page))[0]}`);
    page.close();
    page = undefined;
    await closePanels();
    await waitFor('the tab to be gone', () => panelTabs().length === 0);
    await open();
    assert.equal(await pressed(page, BOOKMARK_BUTTON), 'true', 'the reply is still bookmarked after reopening');
  });

  it('selecting a row shows the whole reply; removing it offers Undo, and Undo brings it back (FC-BMK-04, 05, 07)', async () => {
    await open();
    await bookmarkReply();
    await page.click('#bookmark');
    await waitFor('one row', async () => (await rows(page)).length === 1);
    await page.click('#pane .bm-row');
    await page.wait('the reply in the detail', (d, w, text) => d.querySelector('#pane .bm-detail') && d.querySelector('#pane .bm-detail').innerText.includes(text), REPLY);
    assert.equal(await page.click('#pane .bm-toggle'), true, 'the detail has a button that removes the bookmark');
    await page.wait('the undo bar', (d) => { const bar = d.querySelector('#pane .bm-undo'); return bar && !bar.hidden; });
    assert.equal(await pressed(page, BOOKMARK_BUTTON), 'false', 'the reply is no longer marked');
    assert.equal(await page.inner((d) => { const b = d.querySelector('#pane .bm-undo button'); if (b) b.click(); return Boolean(b); }), true);
    await waitFor('the bookmark to return', async () => (await pressed(page, BOOKMARK_BUTTON)) === 'true');
  });

  it('"This session" shows only this session\'s bookmarks and "All sessions" shows the others with their session titles (FC-BMK-03)', async () => {
    await open(LOGIN);
    await bookmarkReply();
    page.close();
    page = undefined;
    await closePanels();
    await open(BILLING);
    await page.click('#bookmark');
    await waitFor('the empty state of this session', async () => /No bookmarks in this session/.test((await emptyTitle(page)) || ''));
    await page.click('#pane .bm-seg[data-scope="all"]');
    await waitFor('the bookmark of the other session', async () => (await rows(page)).some((r) => r.includes(LOGIN.name)));
  });
});
