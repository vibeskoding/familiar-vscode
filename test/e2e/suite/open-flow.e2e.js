'use strict';
// Open on a session of a folder that is not open in this window (needs the open-flow change: one question, three buttons,
// no decision means no action). The session is "Write release notes" of the `beta` folder, a stopped Background job; the
// window has only `alpha` open. The chat panel stand-in (fixtures/chat-panel-stub) makes Familiar offer its panel routes, as it
// does when the real extension is installed.
//
// Not covered: the button "Open Its Project" starts a second VS Code window for the other folder, which the suite does not
// run (one window at a time); the unit tests (test/vscode/open-flow.test.js) cover that button and the 60 s expiry.
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const { BACKGROUND } = require('../fixtures/data');
const session = require('../lib/session');
const { waitFor } = require('../lib/wait');

const NOTES = BACKGROUND[2];
const QUESTION = 'which is not open in this window';
const BUTTONS = ['Open Its Project', 'Move to This Project', 'Attach to Terminal'];
const NOTICE_HIDES_MS = 45000;

/** Clicks the row of NOTES in Background and returns the question once it is shown. */
async function openNotes() {
  await session.expand('Background', 'beta');
  assert.ok(await session.clickRow('Background', NOTES.name), 'the row of the session is in Background');
  return waitFor('the question', async () => (await session.notices(QUESTION))[0]);
}

/** Everything Familiar could have done besides listing: calls to the CLI, terminals, window requests, chat panel URIs. */
function sideEffects(callsBefore) {
  return {
    cliOtherThanListing: session.cliCalls().slice(callsBefore).filter((c) => c.args[0] !== 'agents').map((c) => c.args),
    terminals: vscode.window.terminals.map((t) => t.name),
    windowRequests: session.windowRequests(),
    panelRequests: session.panelRequests(),
  };
}

const NOTHING = { cliOtherThanListing: [], terminals: [], windowRequests: [], panelRequests: [] };

describe('Open on a session of a folder that is not open in this window', () => {
  let callsBefore;
  before(() => session.open());
  beforeEach(async () => {
    await session.reset();
    callsBefore = session.cliCalls().length;
  });
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  it('asks once, with Open Its Project first and as the primary button, then Move to This Project, then Attach to Terminal', async () => {
    const question = await openNotes();
    assert.ok(question.text.includes(`"${NOTES.name}"`), question.text);
    assert.deepEqual(question.buttons.map((b) => b.label), BUTTONS, 'three buttons in this order');
    assert.deepEqual(question.buttons.map((b) => b.primary), [true, false, false], 'only the first is the primary button');
    assert.equal((await session.notices('')).length, 1, 'one notification, not a question and an offer');
    assert.deepEqual(sideEffects(callsBefore), NOTHING, 'asking starts nothing');
  });

  it('does nothing when the notification is closed', async () => {
    await openNotes();
    await vscode.commands.executeCommand('notifications.clearAll');
    await session.settle();
    assert.deepEqual(sideEffects(callsBefore), NOTHING, 'no terminal, no move, no window request, no claude call but the listing');
  });

  it('does nothing when the notification hides by itself and is left unanswered', async () => {
    await openNotes();
    await waitFor('the toast to hide by itself', async () => (await session.notices(QUESTION)).length === 0, { timeoutMs: NOTICE_HIDES_MS });
    await session.settle();
    assert.deepEqual(sideEffects(callsBefore), NOTHING, 'an unanswered question changes nothing');
  });

  it('Attach to Terminal opens a terminal that runs the fake claude attach for the job, and nothing else', async () => {
    await openNotes();
    assert.ok(await session.clickNoticeButton(QUESTION, 'Attach to Terminal'));
    await waitFor('a terminal for the session', () => vscode.window.terminals.some((t) => t.name.includes(NOTES.name)));
    await waitFor('claude attach for the job', () => session.cliCalls().slice(callsBefore).some((c) => c.args[0] === 'attach' && c.args[1] === NOTES.id));
    const effects = sideEffects(callsBefore);
    assert.deepEqual(effects.cliOtherThanListing, [['attach', NOTES.id]], 'the only call is the attach');
    assert.deepEqual([effects.windowRequests, effects.panelRequests], [[], []], 'no other window, no chat panel');
  });
});
