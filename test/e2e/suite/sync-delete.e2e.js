'use strict';
// Sidebar and chat panel drive each other: Delete from the sidebar row closes the open panel tab, and Delete from the panel's own menu closes
// its tab and takes the row off the sidebar.
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const { BACKGROUND } = require('../fixtures/data');
const session = require('../lib/session');
const { waitFor } = require('../lib/wait');
const { PanelPage, tabLabels } = require('../lib/panel');

const NOTES = BACKGROUND[2];
const DELETE = require('../../../package.json').contributes.commands.find((c) => c.command === 'familiar.deletePermanently').title;
const listed = async () => ((await session.rows('Background')) || []).some((r) => r.text.includes(NOTES.name));
const hasTab = () => tabLabels().some((label) => label.startsWith(NOTES.name));

async function answerDelete() {
  const text = `Delete "${NOTES.name}"?`;
  await waitFor('the question', async () => (await session.notices(text))[0]);
  assert.ok(hasTab(), 'the tab stays until the answer');
  assert.ok(await session.clickNoticeButton(text, 'Delete'));
}

describe('Delete drives the panel and the sidebar', () => {
  let page;
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name);
    if (page) page.close();
    page = undefined;
  });
  after(() => session.close());

  it('Delete from the sidebar row closes the open panel', async () => {
    page = await PanelPage.open(NOTES);
    await session.withoutPolling(async () => {
      await session.expand('Background', 'beta');
      await session.clickAction('Background', NOTES.name, DELETE, { what: 'the question', until: async () => (await session.notices(`Delete "${NOTES.name}"?`))[0] });
      await answerDelete();
      await waitFor('the panel tab to close', () => !hasTab());
      await waitFor('the row to leave Background', async () => !(await listed()));
    });
  });

  it('Delete from the panel menu closes the panel and takes the row off the sidebar', async () => {
    page = await PanelPage.open(NOTES);
    await session.expand('Background', 'beta');
    assert.equal(await page.click('#session-menu-button'), true);
    await page.wait('the menu item', (d) => Boolean(d.querySelector('#session-menu [data-item="delete"]')));
    assert.equal(await page.click('#session-menu [data-item="delete"]'), true);
    await answerDelete();
    await waitFor('the panel tab to close', () => !hasTab());
    await waitFor('the row to leave Background', async () => !(await listed()));
    assert.ok(!vscode.window.tabGroups.all.flatMap((g) => g.tabs).some((tab) => tab.label.startsWith(NOTES.name)));
  });
});
