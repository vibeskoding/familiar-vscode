'use strict';
// The diffs of the files a session edited (epic E6; contract CHG and TRN): "Show in editor" on an Edit or Write row opens Visual Studio
// Code's own diff editor with the before and after text rebuilt from the transcript, and the header's "Files edited in this session"
// button lists the files and opens the diff of the one picked. Both sides are read-only documents of the `familiar-diff:` scheme; nothing
// is written to the user's files. The expected text is what the test wrote into the transcript and onto the disk, not what the diff shows.
// Skipped with its reason until epic E6 is in the build (lib/features.js).
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const session = require('../lib/session');
const { PanelPage, cwdOf } = require('../lib/panel');
const { LOGIN, seed } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor } = require('../lib/wait');

const SCHEME = 'familiar-diff';
const BEFORE = 'const a = 1;';
const AFTER = 'const a = 2;\nconst b = 3;';
const OTHER_BEFORE = 'let x = 0;';
const OTHER_AFTER = 'let x = 1;';
const TITLE = /^b\.js \u00b7 (this edit|edit text only|all edits in this session)$/;

const diffTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.input instanceof vscode.TabInputTextDiff);
const textOf = async (uri) => (await vscode.workspace.openTextDocument(uri)).getText();

describe('Chat panel: diffs of the edited files (E6)', needs('e2', 'e3', 'e6'), () => {
  let page;
  let files;
  before(() => session.open());
  beforeEach(async () => {
    await session.reset();
    const cwd = cwdOf(LOGIN);
    files = { b: path.join(cwd, 'src', 'b.js'), c: path.join(cwd, 'src', 'c.js') };
    fs.mkdirSync(path.join(cwd, 'src'), { recursive: true });
    fs.writeFileSync(files.b, `${AFTER}\n`);
    fs.writeFileSync(files.c, `${OTHER_AFTER}\n`);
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

  const seedEdits = (...which) => seed(LOGIN, (t) => {
    t.user('Change the constants');
    if (which.includes('b')) t.tool('Edit', { file_path: files.b, old_string: BEFORE, new_string: AFTER }, 'The file was edited');
    if (which.includes('c')) t.tool('Edit', { file_path: files.c, old_string: OTHER_BEFORE, new_string: OTHER_AFTER }, 'The file was edited');
    t.text('Done.');
  });

  it('Show in editor on an Edit row opens a diff editor of the edit: the old text on the left, the new on the right, read-only, nothing written (E6)', async () => {
    seedEdits('b');
    page = await PanelPage.open(LOGIN);
    await waitFor('the group', () => page.inner((d) => d.querySelector('.group-head')));
    assert.equal(await page.click('.group-head'), true);
    await page.wait('the button on the edit row', (d) => d.querySelector('.row-diff'));
    const label = await page.inner((d) => d.querySelector('.row-diff').getAttribute('aria-label'));
    assert.equal(label, 'Show in editor');
    assert.equal(await page.click('.row-diff'), true);
    const tab = await waitFor('the diff tab', () => diffTabs()[0]);
    assert.match(tab.label, TITLE, 'titled with the file and what the diff shows');
    assert.equal(tab.input.original.scheme, SCHEME, 'the left side is a virtual document');
    assert.equal(tab.input.modified.scheme, SCHEME, 'and so is the right one');
    assert.ok((await textOf(tab.input.original)).includes(BEFORE), 'the left side holds the text before the edit');
    assert.ok((await textOf(tab.input.modified)).includes('const a = 2;'), 'the right side holds the text after it');
    assert.equal(fs.readFileSync(files.b, 'utf8'), `${AFTER}\n`, 'the file on disk was not touched');
    assert.equal(diffTabs().length, 1, 'one diff');
  });

  it('the Files edited button lists each edited file once; picking one opens its diff, Esc opens none (E6)', async () => {
    seedEdits('b', 'c');
    page = await PanelPage.open(LOGIN);
    await page.wait('the transcript', (d) => d.getElementById('tx-rows').innerText.includes('Done.'));
    assert.equal(await page.click('#edited-files'), true);
    await waitFor('the list of files', async () => {
      const rows = await session.quickRows();
      return rows.some((r) => r.includes('b.js')) && rows.some((r) => r.includes('c.js')) ? rows : undefined;
    });
    const rows = await session.quickRows();
    assert.equal(rows.filter((r) => r.includes('b.js')).length, 1, 'each file once');
    await session.press('Escape');
    assert.equal(diffTabs().length, 0, 'Esc opens nothing');
    assert.equal(await page.click('#edited-files'), true);
    await waitFor('the list again', async () => (await session.quickRows()).some((r) => r.includes('b.js')));
    await session.choose('b.js', 'b.js');
    const tab = await waitFor('the diff of the file picked', () => diffTabs()[0]);
    assert.match(tab.label, TITLE);
    assert.ok((await textOf(tab.input.modified)).includes('const b = 3;'));
  });

  it('with no edit in the session the button says so in one notice and opens nothing (E6)', async () => {
    seed(LOGIN, (t) => {
      t.user('Just talk');
      t.text('Sure.');
    });
    page = await PanelPage.open(LOGIN);
    await page.wait('the transcript', (d) => d.getElementById('tx-rows').innerText.includes('Sure.'));
    assert.equal(await page.click('#edited-files'), true);
    await waitFor('the notice', async () => (await session.ownNotices('No files edited in this session yet')).length === 1);
    assert.equal(diffTabs().length, 0);
  });
});
