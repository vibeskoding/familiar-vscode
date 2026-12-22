'use strict';
// The Familiar chat panel header: the diff pill and the changes view it opens (epic E2; the pill counts the git diff of the session's
// folder, owner decision OD-1). The folder is a real git repository built under the fixture's `alpha` folder (one file changed, one new),
// so the expected figures come from the files this test wrote, not from the panel.
// Contract rules: FC-HDR-02, 05, 06, 07, 08, CHG-01, CHG-05 (docs/chat-panel/contract/feature-contracts.md).
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const vscode = require('vscode');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const { PanelPage, closePanels } = require('../lib/panel');
const records = require('../lib/records');
const { LOGIN, basicConversation } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor } = require('../lib/wait');
const { removeTree } = require('../../support/remove-tree');

const MINUS = '\u2212';
// 3 committed lines; the working copy replaces "two" and "three" by "two changed", "extra a" and "extra b" (+3 -2), and a new untracked file adds four
// lines (FC-HDR-06: untracked files that are not ignored count their lines as added): +7 -2 over two files.
const COMMITTED = ['one', 'two', 'three'];
const EDITED = ['one', 'two changed', 'extra a', 'extra b'];
const NEW_FILE = ['n1', 'n2', 'n3', 'n4'];
const EXPECT = { files: 2, added: 3 + NEW_FILE.length, removed: 2 };

/** git with no configuration of the user's or the machine's, so nothing outside the repository is read. */
function git(cwd, ...args) {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: path.join(session.fixture.root, 'no-gitconfig'), GIT_CONFIG_SYSTEM: path.join(session.fixture.root, 'no-gitconfig'), GIT_TERMINAL_PROMPT: '0' };
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, env, encoding: 'utf8', timeout: 20000 });
}

function makeRepo(name, working) {
  const dir = path.join(session.fixture.workspace, name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  fs.writeFileSync(path.join(dir, 'a.txt'), `${COMMITTED.join('\n')}\n`);
  git(dir, 'add', 'a.txt');
  git(dir, 'commit', '-q', '-m', 'first');
  if (working) {
    fs.writeFileSync(path.join(dir, 'a.txt'), `${EDITED.join('\n')}\n`);
    fs.writeFileSync(path.join(dir, 'b.txt'), `${NEW_FILE.join('\n')}\n`);
  }
  return dir;
}

const pillOf = (page) => page.inner((d) => {
  const pill = d.getElementById('pill');
  return { hidden: pill.hidden, text: pill.innerText.replace(/\s+/g, ''), title: pill.title, aria: pill.getAttribute('aria-label') || '' };
});

describe('Chat panel: the diff pill and the changes view (E2)', needs('e2'), () => {
  let page;
  const repos = [];
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    if (page) {
      if (!t.passed) await page.screenshot(t.name).catch(() => undefined);
      page.close();
      page = undefined;
    }
    if (!t.passed) await session.screenshot(t.name);
    // One panel per session: the next test opens the same session in another folder, so this tab must be gone first.
    await closePanels();
    await waitFor('the tabs to close', () => vscode.window.tabGroups.all.every((g) => g.tabs.length === 0));
  });
  after(() => {
    for (const dir of repos) removeTree(dir);
    return session.close();
  });

  const openIn = async (dir) => {
    repos.push(dir);
    // The panel takes the folder from the job's listing row, not from the open command: move the job and its transcript into the repository.
    records.writeSession(session.fixture, LOGIN, dir, basicConversation);
    session.setAgent(LOGIN.id, { cwd: dir });
    await vscode.commands.executeCommand('familiar.refresh');
    await session.settle(); // the panel reads the folder from the listing Familiar holds: two fresh listings make it the new one
    page = await PanelPage.open(LOGIN, { cwd: dir });
    return dir;
  };

  it('shows lines added and removed against the last commit, untracked files counted as added, with a tooltip that names files, figures and folder (FC-HDR-02, 06, 07)', async () => {
    const dir = makeRepo('gitwork', true);
    await openIn(dir);
    const pill = await waitFor('the pill', async () => {
      const p = await pillOf(page);
      return p.hidden ? undefined : p;
    });
    assert.equal(pill.text, `+${EXPECT.added}${MINUS}${EXPECT.removed}`, 'tracked and untracked lines added, lines removed');
    assert.ok(pill.title.includes(`${EXPECT.files} files changed in gitwork`), `the tooltip names the files and the folder: ${pill.title}`);
    assert.ok(pill.title.includes(`${EXPECT.added} added, ${EXPECT.removed} removed`), pill.title);
    assert.ok(pill.aria.includes(`${EXPECT.added} lines added`) && pill.aria.includes(`${EXPECT.removed} lines removed`), `the accessible name says the same: ${pill.aria}`);
  });

  it('shows no pill for a session whose folder has no changes (FC-HDR-05)', async () => {
    await openIn(makeRepo('gitclean', false));
    await page.wait('the header', (d) => d.getElementById('title').textContent.trim() !== '');
    // The pill is read once when the panel opens; the transcript and the pill poll are both done when the first read has been applied.
    await waitFor('the panel to settle', async () => (await page.items()).length === 2);
    const pill = await pillOf(page);
    assert.equal(pill.hidden, true);
  });

  it('opens the changes view on a click: one tab titled with the session and the file count, in the editor area (FC-HDR-08, CHG-01, CHG-05)', async () => {
    const dir = await openIn(makeRepo('gitwork2', true));
    await waitFor('the pill', async () => !(await pillOf(page)).hidden);
    assert.equal(await page.click('#pill'), true);
    const title = `Changes in ${LOGIN.name} \u00b7 ${EXPECT.files} files`;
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
    page = await PanelPage.open(LOGIN, { cwd: dir });
    await waitFor('the pill again', async () => !(await pillOf(page)).hidden);
    assert.equal(await page.click('#pill'), true, 'a second click reuses the tab');
    await waitFor('the tab to be opened again', async () => changesTabs().length === 1);
  });
});
