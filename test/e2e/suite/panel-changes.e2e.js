'use strict';
// The header's diff pill and the changes view it opens (epic E2, D-18 of docs/chat-panel-decisions.md, 2026-12-22): the pill is the sum, over
// the session's Edit, MultiEdit and Write calls, of the lines each call added and removed, read from the transcript. No repository is read, so a
// folder that is not a git repository has a pill too; the pill hides when the session has no edit; a click opens one multi-file changes tab.
// The expected figures come from the calls this test writes into the transcript, not from what the panel draws.
// Contract rules: FC-HDR-02, 05, 07, 08, CHG-01, CHG-05 (feature-contracts.md).
const assert = require('node:assert/strict');
const vscode = require('vscode');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const { PanelPage, closePanels, cwdOf } = require('../lib/panel');
const { LOGIN, seed } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor, waitPast } = require('../lib/wait');
const path = require('path');

const MINUS = '−';
const SETTLE_MS = 2500;
// An Edit that keeps "one" and replaces "two" by two lines (+2 -1), and a Write of a new four-line file (+4): +6 -1 over two files.
const EDIT = { old_string: 'one\ntwo', new_string: 'one\ntwo changed\nextra' };
const WRITE = { content: 'n1\nn2\nn3\nn4\n' };
const EXPECT = { files: 2, added: 6, removed: 1 };

const pillOf = (page) => page.inner((d) => {
  const pill = d.getElementById('pill');
  return { hidden: pill.hidden, text: pill.innerText.replace(/\s+/g, ''), title: pill.title, aria: pill.getAttribute('aria-label') || '' };
});

describe('Chat panel: the diff pill and the changes view (E2, D-18)', needs('e2'), () => {
  let page;
  let folder;
  before(() => session.open());
  beforeEach(async () => {
    await session.reset();
    folder = cwdOf(LOGIN);
  });
  afterEach(async (t) => {
    if (page) {
      if (!t.passed) await page.screenshot(t.name).catch(() => undefined);
      page.close();
      page = undefined;
    }
    if (!t.passed) await session.screenshot(t.name);
    await closePanels();
    await waitFor('the tabs to close', () => vscode.window.tabGroups.all.every((g) => g.tabs.length === 0));
  });
  after(() => session.close());

  const seedEdits = () => seed(LOGIN, (t) => {
    t.user('Change the files');
    t.tool('Edit', { file_path: path.join(folder, 'a.txt'), ...EDIT }, 'The file was edited');
    t.tool('Write', { file_path: path.join(folder, 'b.txt'), ...WRITE }, 'File created');
    t.text('Done.');
  });

  it('shows the lines the session added and removed over its edits, with a tooltip that names files and figures, in a folder that is not a git repository (FC-HDR-02, 07)', async () => {
    seedEdits();
    page = await PanelPage.open(LOGIN);
    const pill = await waitFor('the pill', async () => {
      const p = await pillOf(page);
      return p.hidden ? undefined : p;
    });
    assert.equal(pill.text, `+${EXPECT.added}${MINUS}${EXPECT.removed}`, 'lines added and removed over the Edit and the Write');
    assert.ok(pill.title.includes(`${EXPECT.files} files`), `the tooltip names the number of files: ${pill.title}`);
    assert.ok(pill.title.includes(`${EXPECT.added} added, ${EXPECT.removed} removed`), pill.title);
    assert.ok(pill.aria.includes(`${EXPECT.added} lines added`) && pill.aria.includes(`${EXPECT.removed} lines removed`), `the accessible name says the same: ${pill.aria}`);
  });

  it('shows no pill for a session that edited nothing (FC-HDR-05)', async () => {
    seed(LOGIN, (t) => {
      t.user('Just talk');
      t.text('Sure.');
    });
    page = await PanelPage.open(LOGIN);
    await page.wait('the transcript', (d) => d.getElementById('tx-rows').innerText.includes('Sure.'));
    await waitPast(SETTLE_MS, 'the pill is read once the panel opens and then on every poll; a late one would show within a poll');
    assert.equal((await pillOf(page)).hidden, true);
  });

  it('opens the changes view on a click: one tab titled with the session and the file count, in the editor area (FC-HDR-08, CHG-01, CHG-05)', async () => {
    seedEdits();
    page = await PanelPage.open(LOGIN);
    await waitFor('the pill', async () => !(await pillOf(page)).hidden);
    assert.equal(await page.click('#pill'), true);
    const title = `Changes in ${LOGIN.name} · ${EXPECT.files} files`;
    // VS Code adds its own "(N files)" to the label of a multi-file diff editor: the tab is the title, then that suffix.
    const changesTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.label === title || t.label.startsWith(`${title} (`));
    await waitFor('the changes tab', () => {
      if (changesTabs().length) return true;
      throw new Error(`tabs: ${JSON.stringify(vscode.window.tabGroups.all.flatMap((g) => g.tabs).map((t) => t.label))}, wanted "${title}"`);
    });
    assert.equal(changesTabs().length, 1, 'one tab');
    // The changes tab took the editor group's focus, so the panel's webview is hidden and its page does not answer: show the panel again (a
    // new page) and click the pill a second time.
    page.close();
    page = await PanelPage.open(LOGIN);
    await waitFor('the pill again', async () => !(await pillOf(page)).hidden);
    assert.equal(await page.click('#pill'), true, 'a second click reuses the tab');
    await waitFor('the tab to be opened again', async () => changesTabs().length === 1);
  });
});
