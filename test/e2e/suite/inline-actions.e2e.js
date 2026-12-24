'use strict';
// The inline Stop, Kill and Delete buttons of session rows and the Stop All, Kill All and Delete All buttons of parent rows
// (needs the inline-actions change). A row shows its buttons while the mouse is over it, so each test moves the mouse over the
// row, as a user does, and reads the buttons the page draws. Expected buttons come from the agreed design (the commands'
// manifest titles), never from what the extension prints.
//
// Not covered: Kill (the fake CLI has no process-kill call; the unit tests cover it), and Delete on a session that also runs in
// a chat panel or a terminal (refused; unit tests).
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const { BACKGROUND, SAVED, MINUTE_MS } = require('../fixtures/data');
const session = require('../lib/session');
const { waitFor } = require('../lib/wait');
const { rounds } = require('../lib/repeat');
const { removeTreeAsync } = require('../../support/remove-tree');

const titleOf = (command) => session.MANIFEST.contributes.commands.find((c) => c.command === command).title;
const [STOP, KILL, DELETE] = ['familiar.stop', 'familiar.kill', 'familiar.deletePermanently'].map(titleOf);
const [STOP_ALL, KILL_ALL, DELETE_ALL] = ['familiar.group.stop', 'familiar.group.kill', 'familiar.group.delete'].map(titleOf);

const [LOGIN, , NOTES] = BACKGROUND;
const [PAGINATION] = SAVED;
// A running job of its own process (the fake `claude stop` ends it), in the workspace folder, and one in `beta`.
const LIVE = {
  id: 'f6a7b8c9', sessionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', folder: 'alpha', name: 'Run to be deleted',
  state: 'working', alive: true, ageMs: MINUTE_MS, detail: 'Working', reply: 'Working on it.',
};
const LIVE_BETA = { ...LIVE, id: 'a7b8c9d0', sessionId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', folder: 'beta', name: 'Live job in beta' };

/** Every call the fake CLI received since the reset except the listings. */
/** The notice that contains `text`, waited for; a timeout lists the notices that were shown instead and what the fake CLI was asked since `since` listings. */
const questionWith = (text, since = session.agentsCalls()) => waitFor(`the notice "${text}"`, async () => {
  const [found] = await session.notices(text);
  if (found) return found;
  throw new Error(`shown instead: ${JSON.stringify(await session.toasts())}; listings since the click: ${session.agentsCalls() - since}; other calls: ${JSON.stringify(calls())}`);
});

const calls = () => session.callsSinceReset().filter((c) => c.args[0] !== 'agents').map((c) => c.args);

/** True when the transcript of `sessionId` is in Familiar's trash (the delete moved it there). */
const inTrash = (sessionId) => {
  const trash = path.join(session.fixture.configDir, 'trash');
  return fs.existsSync(trash) && fs.readdirSync(trash, { recursive: true }).some((f) => String(f).endsWith(`${sessionId}.jsonl`));
};

for (const { title } of rounds('inline-actions.e2e.js', 'Inline Stop, Kill and Delete buttons')) describe(title, () => {
  before(() => session.open());
  beforeEach(async () => {
    await session.reset();
    // reset() restores projects and jobs; a trash left by an earlier delete would let a later check pass for the wrong reason.
    await removeTreeAsync(path.join(session.fixture.configDir, 'trash'));
  });
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  it('a running Background row shows Stop, Kill and Delete, in that order; hovering starts nothing', async () => {
    assert.deepEqual(await session.hoverActions('Background', LOGIN.name), [STOP, KILL, DELETE]);
    assert.deepEqual(calls(), [], 'showing the buttons calls nothing');
  });

  it('a stopped Background row shows Delete only', async () => {
    await session.expand('Background', 'beta');
    assert.deepEqual(await session.hoverActions('Background', NOTES.name), [DELETE]);
  });

  it('a saved Projects row shows Delete only', async () => {
    assert.deepEqual(await session.hoverActions('Projects', PAGINATION.title), [DELETE]);
  });

  it('a session open in a chat panel shows no button, where a running job next to it does', async () => {
    // A chat panel session is an interactive process that is a child of this window's extension host.
    session.changeSessions((all) => [...all, {
      kind: 'interactive', sessionId: PAGINATION.sessionId, cwd: `${session.fixture.work}/alpha`, name: PAGINATION.title, pid: session.startProcess(), startedAt: Date.now(),
    }]);
    await session.settle();
    await waitFor('the chat panel session in Background', async () => ((await session.rows('Background')) || []).some((r) => r.text.includes(PAGINATION.title)));
    assert.deepEqual(await session.hoverActions('Background', LOGIN.name), [STOP, KILL, DELETE], 'the control: a running job shows its buttons');
    assert.deepEqual(await session.hoverActions('Background', PAGINATION.title), []);
    assert.deepEqual(calls(), []);
  });

  it('a parent row shows Delete All; with a running session below it also Stop All and Kill All', async () => {
    assert.deepEqual(await session.hoverActions('Background', 'beta'), [DELETE_ALL], 'nothing runs in beta');
    session.addBackground(LIVE_BETA);
    await session.settle();
    await waitFor('beta to hold two sessions', async () => ((await session.rows('Background')) || []).some((r) => /^beta\s*· 2$/.test(r.text)));
    assert.deepEqual(await session.hoverActions('Background', 'beta'), [STOP_ALL, KILL_ALL, DELETE_ALL]);
    assert.deepEqual(await session.hoverActions('Projects', 'docs'), [DELETE_ALL], 'a Projects folder: nothing runs in it');
    assert.deepEqual(calls(), []);
  });

  it('a custom group of Background shows Stop All, Kill All and Delete All while a session in it runs', async () => {
    await session.familiar().update('background.groupBy', 'custom', vscode.ConfigurationTarget.Global);
    // Ungrouped appears only next to a group of the user's own.
    const creating = vscode.commands.executeCommand('familiar.newGroup');
    // A command that ended without the box was dismissed (something took the focus); one that did not end never showed it.
    let ended = false;
    creating.then(() => { ended = true; }, () => { ended = true; });
    await waitFor('the group name box', async () => {
      const shown = await session.quickPlaceholder();
      if (shown === 'e.g. backend') return true;
      throw new Error(`placeholder ${JSON.stringify(shown)}, the command ${ended ? 'ended' : 'is still waiting'}, groupBy ${session.familiar().get('background.groupBy')}`);
    });
    await session.type('backend');
    await session.press('Enter');
    await creating;
    await waitFor('the Ungrouped group', async () => ((await session.rows('Background')) || []).some((r) => r.text.startsWith('Ungrouped')));
    assert.deepEqual(await session.hoverActions('Background', 'Ungrouped'), [STOP_ALL, KILL_ALL, DELETE_ALL]);
    // The group is kept in global state: take it away so that later tests start without one.
    const removing = vscode.commands.executeCommand('familiar.deleteGroup', { label: 'backend' });
    await waitFor('the delete group question', async () => (await session.notices('Delete group "backend"?'))[0]);
    assert.ok(await session.clickNoticeButton('Delete group "backend"?', 'Delete Group'));
    await removing;
  });

  it('Delete that reaches Familiar without its row asks which session: the sign clickAction treats as a lost click', async () => {
    // Pins what session.js (clickUntilEffect) looks for: if the picker's placeholder changes, a click that lost its row would fail the test instead of being repeated.
    // The command returns only when the pick is answered, so it is not awaited until the pick is closed.
    const running = vscode.commands.executeCommand('familiar.deletePermanently');
    await waitFor(`the quick pick "${session.NO_ROW_PICKER}"`, async () => (await session.quickPlaceholder()) === session.NO_ROW_PICKER);
    assert.deepEqual(calls(), [], 'asking which session starts nothing');
    await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
    await running;
  });

  it('the inline Delete of a stopped session asks once; yes deletes it, calls rm for its stopped job and nothing else', async () => {
    // No polling: a redraw between reading a button's place and clicking it would send the click to the row.
    await session.withoutPolling(async () => {
      await session.expand('Background', 'beta');
      const text = `Delete "${NOTES.name}"?`;
      const question = await session.clickAction('Background', NOTES.name, DELETE, { what: `the notice "${text}"`, until: async () => (await session.notices(text))[0] });
      assert.deepEqual(question.buttons.map((b) => b.label), ['Delete']);
      assert.equal((await session.ownNotices()).length, 1, 'one notification: the click on the button did not also open the session');
      assert.deepEqual(calls(), [], 'nothing runs before the answer');
      assert.ok(await session.clickNoticeButton(text, 'Delete'));
      await waitFor('the session to leave Background', async () => !((await session.rows('Background')) || []).some((r) => r.text.includes(NOTES.name)));
      const done = await questionWith(`Deleted "${NOTES.name}"`);
      assert.deepEqual(done.buttons.map((b) => b.label), ['Restore']);
      assert.deepEqual(calls(), [['rm', NOTES.id]], 'the stopped job is removed from the agent view; nothing is stopped, restarted or opened');
      assert.ok(inTrash(NOTES.sessionId), 'the conversation is in Familiar\'s trash');
    });
  });

  it('the inline Delete of a running session asks "Stop and Delete"; nothing stops before the answer, then it stops, deletes and removes the row', async () => {
    session.addBackground(LIVE);
    await session.settle();
    await session.withoutPolling(async () => {
      assert.deepEqual(await session.hoverActions('Background', LIVE.name), [STOP, KILL, DELETE]);
      const text = `Stop and delete "${LIVE.name}"?`;
      const question = await session.clickAction('Background', LIVE.name, DELETE, { what: `the notice "${text}"`, until: async () => (await session.notices(text))[0] });
      assert.deepEqual(question.buttons.map((b) => b.label), ['Stop and Delete']);
      assert.match(question.text, /Still busy: it is working right now/, 'the work that stopping ends is named');
      assert.deepEqual(calls(), [], 'nothing is stopped before the answer');
      assert.ok(await session.clickNoticeButton(text, 'Stop and Delete'));
      await waitFor('the session to leave Background', async () => !((await session.rows('Background')) || []).some((r) => r.text.includes(LIVE.name)));
      // The row leaves Background as soon as the job is stopped and removed; the files move after that. The notice marks the end of the delete.
      const done = await questionWith(`Deleted "${LIVE.name}"`);
      assert.deepEqual(done.buttons.map((b) => b.label), ['Restore']);
      assert.deepEqual(calls(), [['stop', LIVE.id], ['rm', LIVE.id]]);
      assert.ok(inTrash(LIVE.sessionId), 'the conversation is in Familiar\'s trash');
    });
  });
});
