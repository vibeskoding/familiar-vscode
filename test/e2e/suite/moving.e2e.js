'use strict';
// Move to This Project and Change Directory… (needs the open-flow change: a move only moves, it never opens the session).
// The fake CLI answers /cd as Claude Code does (it moves the transcript and lists a new job in the new folder). The command
// is run from the command line without a tree item, so Familiar asks which session in a quick pick, as a user who runs
// the command from the palette sees it. Polling is switched off while a move runs, so a row that shows up after it was
// put there by the move's own refresh, not by the next poll.
const assert = require('node:assert/strict');
const fs = require('fs');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const { BACKGROUND } = require('../fixtures/data');
const session = require('../lib/session');
const { waitFor } = require('../lib/wait');
const { rounds } = require('../lib/repeat');

const [LOGIN, BILLING, NOTES] = BACKGROUND;
const cdCalls = () => session.callsSinceReset().filter((c) => c.args[0] === '--resume' && c.args.at(-1).startsWith('/cd '));
const topLevel = async () => (await session.rows('Background')).filter((r) => r.level === 1).map((r) => r.text);
const has = (texts, name) => texts.some((t) => t.includes(name));

/** What a move must not do, whatever the target: open the session anywhere. */
function assertNotOpened() {
  assert.deepEqual(vscode.window.terminals.map((t) => t.name), [], 'no terminal');
  assert.deepEqual(session.panelRequests(), [], 'no chat panel URI');
  assert.deepEqual(session.callsSinceReset().filter((c) => c.args[0] === 'attach'), [], 'no claude attach');
  assert.deepEqual(session.windowRequests(), [], 'no request for another window');
}

for (const { title } of rounds('moving.e2e.js', 'Moving a session')) describe(title, () => {
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  it('Move to This Project moves the session with /cd and does not open it; both lists show it without a refresh', async () => {
    await session.withoutPolling(async () => {
      const running = vscode.commands.executeCommand('familiar.moveHere');
      await session.choose(NOTES.name);
      await running;
      await waitFor('the /cd call', () => cdCalls().length === 1);
      assert.equal(cdCalls()[0].args[1], NOTES.sessionId);
      assert.equal(cdCalls()[0].args.at(-1), `/cd ${fs.realpathSync.native(session.fixture.workspace)}`, 'moves into the folder of this window');

      const background = await waitFor('the session in this project at the top of Background, the beta group gone', async () => {
        const texts = await topLevel();
        return texts.some((t) => t.includes(NOTES.name)) && !texts.some((t) => /^beta/.test(t)) ? texts : undefined;
      });
      assert.ok(has(background, LOGIN.name) && has(background, BILLING.name), 'the other sessions stay');
      await waitFor('the session in Projects', async () => has((await session.rows('Projects')).map((r) => r.text), NOTES.name));
    });
    assertNotOpened();
  });

  it('Change Directory… moves the session to the picked folder and does not open it; both lists show it without a refresh', async () => {
    await session.withoutPolling(async () => {
      const running = vscode.commands.executeCommand('familiar.moveToFolder');
      await session.choose(NOTES.name);
      await session.choose('alpha', 'alpha', { prompt: 'Move the session into which folder?' });
      await running;
      await waitFor('the /cd call', () => cdCalls().length === 1);
      assert.equal(cdCalls()[0].args.at(-1), `/cd ${fs.realpathSync.native(session.fixture.workspace)}`, 'moves into the picked folder');

      const background = await waitFor('the session in this project at the top of Background, the beta group gone', async () => {
        const texts = await topLevel();
        return texts.some((t) => t.includes(NOTES.name)) && !texts.some((t) => /^beta/.test(t)) ? texts : undefined;
      });
      assert.ok(has(background, LOGIN.name) && has(background, BILLING.name), 'the other sessions stay');
      await waitFor('the session in Projects', async () => has((await session.rows('Projects')).map((r) => r.text), NOTES.name));
    });
    assertNotOpened();
  });
});
