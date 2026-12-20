'use strict';
// Remove from Background asks nothing, hides the row at once and offers Restore (needs the background-ux change). The
// launcher shortens the restore window from 60 s to RESTORE_WINDOW_MS through FAMILIAR_RESTORE_WINDOW_MS, so the test
// does not wait a minute; without a Restore the fake CLI must then receive `rm <job id>` exactly once, with one, never.
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const { BACKGROUND } = require('../fixtures/data');
const session = require('../lib/session');
const { waitFor, waitPast } = require('../lib/wait');
const { rounds } = require('../lib/repeat');

const NOTES = BACKGROUND[2];
const RESTORE_WINDOW_MS = Number(process.env.FAMILIAR_RESTORE_WINDOW_MS);
const AFTER_WINDOW_MS = 2000;
const SAFETY_MS = 1000;
const rmCalls = () => session.callsSinceReset().filter((c) => c.args[0] === 'rm');
const topLevel = async () => (await session.rows('Background')).filter((r) => r.level === 1).map((r) => r.text);
const betaIsListed = async () => (await topLevel()).some((t) => /^beta/.test(t));

/** Runs Remove from Background for NOTES through the quick pick and returns its notice. */
async function removeNotes() {
  const running = vscode.commands.executeCommand('familiar.remove');
  await session.choose(NOTES.name);
  await running;
  return waitFor('the removal notice', async () => (await session.notices(`Removed "${NOTES.name}" from Background`))[0]);
}

for (const { title } of rounds('remove-restore.e2e.js', 'Remove from Background')) describe(title, () => {
  before(() => {
    assert.ok(RESTORE_WINDOW_MS > 0 && RESTORE_WINDOW_MS < 60000, 'the launcher sets FAMILIAR_RESTORE_WINDOW_MS');
    return session.open();
  });
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name);
    // A removal that is still waiting would send its rm during the next test, after that test's reset.
    await waitPast(RESTORE_WINDOW_MS + AFTER_WINDOW_MS, 'a removal started by this test has used or dropped its restore window');
  });
  after(() => session.close());

  it('asks nothing, the row leaves at once, and Restore brings it back with no rm ever sent', async () => {
    await session.withoutPolling(async () => {
      assert.ok(await betaIsListed(), 'the session is listed before');
      const notice = await removeNotes();
      assert.deepEqual(notice.buttons.map((b) => b.label), ['Restore']);
      assert.equal((await session.ownNotices()).length, 1, 'no question before or beside the notice');
      // The notice and the redraw of the tree are two updates of the page: the toast can be drawn first. Nothing polls here, so a row
      // that leaves within the restore window left because of the removal itself (after the window, `rm` would be the cause).
      await waitFor('the row to leave Background by the removal itself, without a refresh', async () => !(await betaIsListed()), { timeoutMs: RESTORE_WINDOW_MS - SAFETY_MS });

      assert.ok(await session.clickNoticeButton('Removed', 'Restore'));
      await waitFor('the row back in Background', betaIsListed);
      await waitPast(RESTORE_WINDOW_MS + AFTER_WINDOW_MS, `the ${RESTORE_WINDOW_MS} ms restore window is over, and a late rm would have been sent`);
      assert.deepEqual(rmCalls(), [], 'the fake CLI never received rm');
      assert.ok(await betaIsListed(), 'the row stays');
    });
  });

  it('without Restore, the fake CLI receives rm for the job exactly once after the window', async () => {
    await session.withoutPolling(async () => {
      await removeNotes();
      assert.deepEqual(rmCalls(), [], 'nothing is removed while the window is open');
      await waitFor('rm for the job', () => rmCalls().length > 0, { timeoutMs: RESTORE_WINDOW_MS + 15000 });
      await waitPast(AFTER_WINDOW_MS, 'a second rm, if one would be sent, follows the first within this time');
      assert.deepEqual(rmCalls().map((c) => c.args), [['rm', NOTES.id]], 'exactly one rm, for that job');
    });
    await session.settle();
    assert.ok(!(await betaIsListed()), 'the row stays gone once the CLI no longer lists the job');
  });
});
