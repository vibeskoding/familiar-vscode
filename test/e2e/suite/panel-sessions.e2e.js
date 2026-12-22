'use strict';
// The Familiar chat panel and its sessions (epic E7; contract FC-HDR-10 and the SES rules): the History popover lists every session of
// every folder, newest first, filters as the user types and opens the one chosen; New session starts a background session with
// `claude --bg` and NO prompt, in the folder picked, and the tab becomes that session; a tab follows its job when the session id
// changes (`/clear`) or the working folder changes (`/cd`). Everything runs against the fake CLI: the calls it received are the evidence.
// Skipped with its reason until epic E7 is in the build (lib/features.js).
const vscode = require('vscode');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const records = require('../lib/records');
const { PanelPage, tabLabels, panelTabs, cwdOf } = require('../lib/panel');
const { LOGIN, BILLING, NOTES, seed, basicConversation } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor, waitPast } = require('../lib/wait');
const { knownBug } = require('../lib/expect-fail');
const knownB6 = knownBug({ bug: 'E9-B6', owner: 'panel-e7', added: '2026-12-22', expires: '2027-01-05' });

const PICK_FOLDER = 'Choose the folder for the new session';
const SETTLE_MS = 2000;
const FRESH_ID = '12121212-1212-4212-8212-121212121212';

const optionLabels = (page) => page.inner((d) => [...d.querySelectorAll('#history-list .history-option .history-label')].map((o) => o.textContent));
const statusLine = (page) => page.inner((d) => d.getElementById('history-status').textContent);
const popOpen = (page) => page.inner((d) => !d.getElementById('history-pop').hidden);

/** Types `text` in the History search field (value and `input` event, as typing does). */
const typeSearch = (page, text) => page.inner((d, w, value) => {
  const el = d.getElementById('history-search');
  el.focus();
  el.value = value;
  el.dispatchEvent(new w.Event('input', { bubbles: true }));
}, text);

/** A key in the History search field; resolves whether the page left the event alone. */
const searchKey = (page, key) => page.inner((d, w, name) => d.getElementById('history-search').dispatchEvent(new w.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })), key);

describe('Chat panel: History, New session and following a session (E7)', needs('e2', 'e3', 'e7'), () => {
  let page;
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    records.stopAll();
    if (page) {
      if (!t.passed) await page.screenshot(t.name).catch(() => undefined);
      page.close();
      page = undefined;
    }
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  const openLogin = async () => {
    seed(LOGIN, basicConversation);
    page = await PanelPage.open(LOGIN);
    return page;
  };
  const openHistory = async () => {
    assert.equal(await page.click('#history'), true);
    await waitFor('the list to be drawn', async () => (await popOpen(page)) && (await optionLabels(page)).length > 1);
  };

  describe('History (FC-HDR-10)', () => {
    it('opens under the title row with every session of every folder, newest first, and says how many', async () => {
      await openLogin();
      await openHistory();
      const labels = await optionLabels(page);
      for (const name of [LOGIN.name, BILLING.name, NOTES.name]) assert.ok(labels.includes(name), `${name} in ${JSON.stringify(labels)}`);
      assert.ok(labels.indexOf(LOGIN.name) < labels.indexOf(BILLING.name) && labels.indexOf(BILLING.name) < labels.indexOf(NOTES.name), 'by last activity: 5 minutes, 2 hours, 1 day (fixtures/data.js)');
      assert.equal(await page.inner((d) => d.getElementById('history').getAttribute('aria-expanded')), 'true');
      assert.match(await statusLine(page), /^\d+ sessions/, 'a count line');
      assert.equal(new Set(labels).size, labels.length, 'one entry per session');
    });

    it('filters as the user types, says so when nothing matches, and gives the full list back when the field is cleared', async () => {
      await openLogin();
      await openHistory();
      const all = (await optionLabels(page)).length;
      await typeSearch(page, 'billing');
      await waitFor('the list to narrow to the billing session', async () => JSON.stringify(await optionLabels(page)) === JSON.stringify([BILLING.name]));
      await typeSearch(page, 'zzqxj');
      await waitFor('the no-match line', async () => (await statusLine(page)) === 'Nothing matches "zzqxj"');
      assert.deepEqual(await optionLabels(page), []);
      await typeSearch(page, '');
      await waitFor('the full list', async () => (await optionLabels(page)).length === all);
    });

    it('moves the highlight with the arrow keys and opens the highlighted session in its own tab on Enter; the old tab stays', async () => {
      await openLogin();
      await openHistory();
      await typeSearch(page, 'billing');
      await waitFor('one row', async () => (await optionLabels(page)).length === 1);
      assert.equal(await page.inner((d) => d.getElementById('history-search').getAttribute('aria-activedescendant')), 'history-option-0', 'the first row is highlighted');
      // The second tab takes the editor's focus and the first page may be torn down under the call (its DevTools connection ends): that is the Enter working.
      const left = await searchKey(page, 'Enter').catch(() => 'closed');
      assert.ok(left === false || left === 'closed', 'Enter is handled by the popover');
      await waitFor('the second tab', () => {
        const labels = tabLabels();
        if (labels.includes(BILLING.name) && labels.includes(LOGIN.name)) return true;
        throw new Error(`tabs: ${JSON.stringify(labels)}`);
      });
      assert.equal(panelTabs().length, 2);
    });

    it('choosing the session that is already open shows its tab and opens no second one', async () => {
      await openLogin();
      await openHistory();
      await typeSearch(page, LOGIN.name);
      await waitFor('the login row', async () => (await optionLabels(page)).includes(LOGIN.name));
      assert.equal(await page.inner((d) => { const o = [...d.querySelectorAll('#history-list .history-option')].find((x) => x.textContent.includes('login')); if (o) o.click(); return Boolean(o); }), true);
      await waitPast(SETTLE_MS, 'a second tab would appear within the host\'s next tick');
      assert.deepEqual(tabLabels(), [LOGIN.name]);
    });

    it('Escape closes the popover and puts the focus back on the History button (FC-HDR-10)', async () => {
      await openLogin();
      await openHistory();
      await searchKey(page, 'Escape');
      await waitFor('the popover to close', async () => !(await popOpen(page)));
      assert.equal(await page.inner((d) => d.activeElement && d.activeElement.id), 'history');
      assert.equal(await page.inner((d) => d.getElementById('history').getAttribute('aria-expanded')), 'false');
    });
  });

  describe('New session', () => {
    const newRows = () => JSON.parse(fs.readFileSync(session.fixture.stateFile, 'utf8')).sessions.filter((r) => r.state === 'blocked');

    it('is enabled once the panel is live; a click asks for the folder, starts `claude --bg` with no prompt there, and the new tab becomes that session', async () => {
      await openLogin();
      assert.equal(await page.wait('the button to be enabled', (d) => d.getElementById('new-chat').getAttribute('aria-disabled') === 'false'), true);
      assert.equal(await page.click('#new-chat'), true);
      await session.choose('alpha', 'alpha', { prompt: PICK_FOLDER });
      await waitFor('the new job to be listed', () => newRows().length === 1);
      const [row] = newRows();
      assert.equal(row.cwd, path.join(session.fixture.work, 'alpha'), 'started in the folder picked');
      const calls = session.actionCallsSinceReset().map((c) => c.args);
      // The panel starts the job with its approval-hook settings file (`--settings <file in Familiar's storage>`, epic E5); nothing else may follow.
      assert.equal(calls.length, 1, 'one call: no attach, stop or resume');
      const [bg, ...rest] = calls[0];
      assert.equal(bg, '--bg', 'a background start');
      assert.ok(rest.length === 0 || (rest.length === 2 && rest[0] === '--settings' && /vibeskoding\.familiar[\\/]hook[\\/]settings[\\/]/.test(rest[1])), `no prompt, no name: ${JSON.stringify(rest)}`);
      await waitFor('the tab of the new session next to the first', () => panelTabs().length === 2 || undefined);
      await waitPast(SETTLE_MS, 'a second start would be issued within the host\'s next tick');
      assert.equal(newRows().length, 1, 'one session, not two');
    });

    it('leaves everything as it was when the folder question is cancelled', async () => {
      await openLogin();
      await page.wait('the button to be enabled', (d) => d.getElementById('new-chat').getAttribute('aria-disabled') === 'false');
      await page.click('#new-chat');
      await waitFor('the folder question', async () => (await session.quickPlaceholder()) === PICK_FOLDER);
      await session.press('Escape');
      await waitPast(SETTLE_MS, 'a start would show within the host\'s next tick');
      assert.deepEqual(session.actionCallsSinceReset(), [], 'no CLI call');
      assert.equal(panelTabs().length, 1);
    });
  });

  describe('a tab follows its job', () => {
    knownB6(it)('/clear: the job gets a new session id and the same tab shows the new conversation', async () => {
      await openLogin();
      await page.wait('the first conversation', (d) => d.getElementById('tx-rows').innerText.includes('SameSite'));
      // The tab learns its job from the listing on a redraw; a /clear before that leaves nothing to follow, so let two listings pass first.
      await session.settle();
      seed({ sessionId: FRESH_ID }, (t) => {
        t.user('After the clear');
        t.text('A fresh start.');
      });
      session.setAgent(LOGIN.id, { sessionId: FRESH_ID });
      await vscode.commands.executeCommand('familiar.refresh');
      await page.wait('the new conversation in the same page', (d) => d.getElementById('tx-rows').innerText.includes('A fresh start.'));
      assert.equal(panelTabs().length, 1, 'the same tab, no second one');
    });

    it('/cd: the job moves to another folder, the transcript file moves with it, and the tab goes on showing new records', async () => {
      const file = seed(LOGIN, basicConversation);
      page = await PanelPage.open(LOGIN);
      await page.wait('the conversation', (d) => d.getElementById('tx-rows').innerText.includes('SameSite'));
      const moved = path.join(session.fixture.work, 'beta');
      const target = records.fileOf(session.fixture, LOGIN, moved);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.renameSync(file, target);
      session.setAgent(LOGIN.id, { cwd: moved });
      records.grow(target, { sessionId: LOGIN.sessionId, cwd: moved }, (t) => t.text('Written after the move.'), 100);
      await page.wait('the record written in the new folder', (d) => d.getElementById('tx-rows').innerText.includes('Written after the move.'));
      assert.equal(cwdOf(LOGIN).endsWith('alpha'), true, 'the fixture row itself did not change');
    });
  });
});
