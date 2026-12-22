'use strict';
// Open (epic E8, owner decision of 2026-12-22, docs/chat-panel-decisions.md D-4): a click on a session row, Open, and every button of a
// "needs input" notification open the session in a FAMILIAR panel tab of THIS window, whatever its folder: this project, a folder below
// it (nested), a folder above it, or an unrelated one. No other window opens, no "Move to This Project" question and no Attach
// question is asked, and nothing is stopped, started or attached. The tab says which project it belongs to when the folder is not
// inside a folder open here: its title ends in " · <folder name>".
// Fixture: the window has only `alpha` open. "Write release notes" is a stopped job of `beta` (unrelated folder); "Document the webhook
// retry policy" is a saved conversation of `alpha/docs` (nested); a session of the parent folder is added by the test.
//
// Not covered: Open Its Project and Move to This Project as buttons (E8 removed the question; the two commands that only move are in
// moving.e2e.js).
const assert = require('node:assert/strict');
const path = require('path');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const { BACKGROUND, SAVED } = require('../fixtures/data');
const session = require('../lib/session');
const { tabLabels, panelTabs, sessionArg } = require('../lib/panel');
const { seed, basicConversation } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor } = require('../lib/wait');
const { rounds } = require('../lib/repeat');

const [LOGIN, , NOTES] = BACKGROUND;
const [, NESTED] = SAVED;
const TAG = ' \u00b7 ';
const QUESTION = 'which is not open in this window';

/** Everything Familiar could do besides drawing the tab: calls to the CLI, terminals, window requests, chat panel URIs. */
function sideEffects() {
  return {
    cliOtherThanListing: session.callsSinceReset().filter((c) => c.args[0] !== 'agents').map((c) => c.args),
    terminals: vscode.window.terminals.map((t) => t.name),
    windowRequests: session.windowRequests(),
    panelRequests: session.panelRequests(),
  };
}

const NOTHING = { cliOtherThanListing: [], terminals: [], windowRequests: [], panelRequests: [] };

/** Waits for the one panel tab labelled `label` (the labels seen so far are the failure message). */
const tabOf = (label) => waitFor(`the panel tab "${label}"`, () => {
  const labels = tabLabels();
  if (labels.includes(label)) return true;
  throw new Error(`panel tabs: ${JSON.stringify(labels)}`);
});

for (const { title } of rounds('open-flow.e2e.js', 'Open goes to a Familiar panel tab of this window for any folder (E8)')) describe(title, needs('e2', 'e8'), () => {
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  it('a click on a session of an unrelated folder opens its tab at once, tagged with the folder, and asks nothing (D-4)', async () => {
    await session.expand('Background', 'beta');
    await session.openRow('Background', NOTES.name, { what: 'the tab of the beta session', until: () => tabLabels().includes(`${NOTES.name}${TAG}beta`) });
    assert.deepEqual(tabLabels(), [`${NOTES.name}${TAG}beta`], 'one tab, titled with the session and its folder');
    assert.deepEqual(await session.ownNotices(), [], 'no question, no offer: not "Open Its Project", not "Move to This Project", not "Attach to Terminal"');
    assert.deepEqual(sideEffects(), NOTHING, 'no other window, no terminal, nothing stopped or started, no panel of the Claude Code extension');
  });

  it('a session of a folder below this project (nested) opens in this window with no folder tag (D-4)', async () => {
    await session.expand('Projects', 'docs');
    await session.openRow('Projects', NESTED.title, { what: 'the tab of the nested session', until: () => tabLabels().includes(NESTED.title) });
    assert.deepEqual(tabLabels(), [NESTED.title], 'the title has no folder name: the folder is inside this one');
    assert.deepEqual(await session.ownNotices(), []);
    assert.deepEqual(sideEffects(), NOTHING);
  });

  it('a session of this project opens in its tab with no folder tag, and opening it again reuses the tab', async () => {
    await session.openRow('Background', LOGIN.name, { what: 'the tab of this project\'s session', until: () => tabLabels().includes(LOGIN.name) });
    assert.deepEqual(tabLabels(), [LOGIN.name]);
    await vscode.commands.executeCommand('familiar.openPanel', sessionArg(LOGIN));
    await session.settle();
    assert.equal(panelTabs().length, 1, 'the second open shows the tab that is there');
    assert.deepEqual(sideEffects().panelRequests, [], 'the panel of the Claude Code extension was never asked');
  });

  const PARENT = {
    id: 'f1e2d3c4', sessionId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', folder: '.', name: 'Session of the parent folder', state: 'stopped', alive: false,
    ageMs: 60 * 60 * 1000, detail: 'Idle', reply: 'Nothing running.',
  };

  it('a session of the PARENT of this window\'s folder opens here too, tagged with its folder (D-4: "a parent of one")', async () => {
    const parent = path.basename(session.fixture.work);
    session.addBackground(PARENT);
    await vscode.commands.executeCommand('familiar.refresh');
    await vscode.commands.executeCommand('familiar.openPanel', sessionArg(PARENT, session.fixture.work));
    await tabOf(`${PARENT.name}${TAG}${parent}`);
    assert.deepEqual(tabLabels(), [`${PARENT.name}${TAG}${parent}`]);
    assert.deepEqual(sideEffects(), NOTHING);
  });

  it('a stopped session of the parent folder is listed in Background, so a click can open it (D-4)', async () => {
    session.addBackground(PARENT);
    await vscode.commands.executeCommand('familiar.refresh');
    await session.settle();
    const everywhere = [...(await session.rows('Background')), ...(await session.rows('Projects')), ...(await session.rows('Archived'))];
    assert.ok(everywhere.some((r) => r.text.includes(PARENT.name)), `no row for the parent folder's session; rows: ${JSON.stringify(everywhere.map((r) => r.text))}`);
  });

  it('every button of a "needs input" notification opens the Familiar panel: Open shows the tab and attaches nothing', async () => {
    seed(LOGIN, basicConversation);
    await session.settle();
    session.setAgent(LOGIN.id, { state: 'waiting', waitingFor: 'permission prompt' });
    const notice = await waitFor('the needs-input notice', async () => (await session.ownNotices(LOGIN.name))[0]);
    assert.ok(notice.buttons.some((b) => b.label === 'Open'), `buttons: ${JSON.stringify(notice.buttons.map((b) => b.label))}`);
    assert.ok(await session.clickNoticeButton(LOGIN.name, 'Open'));
    await tabOf(LOGIN.name);
    const effects = sideEffects();
    assert.deepEqual(effects.cliOtherThanListing, [], 'a session that waits is never attached, stopped or resumed by opening it');
    assert.deepEqual([effects.terminals, effects.windowRequests, effects.panelRequests], [[], [], []]);
  });

  it('the setting familiar.otherFolderOpen no longer changes where Open goes (it is used only by Retry in Chat Panel)', async () => {
    const label = `${NOTES.name}${TAG}beta`;
    await session.expand('Background', 'beta');
    for (const mode of ['folderWindow', 'currentWindow', 'move']) {
      await session.familiar().update('otherFolderOpen', mode, vscode.ConfigurationTarget.Global);
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await waitFor('the tab to be closed', () => panelTabs().length === 0);
      await session.openRow('Background', NOTES.name, { what: `the tab with otherFolderOpen=${mode}`, until: () => tabLabels().includes(label) });
      assert.deepEqual(sideEffects(), NOTHING, `otherFolderOpen=${mode}`);
    }
    assert.deepEqual(await session.ownNotices(QUESTION), []);
  });
});
