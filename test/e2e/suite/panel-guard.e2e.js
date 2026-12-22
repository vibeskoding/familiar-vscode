'use strict';
// The fork guard of Open (epic E8, docs/chat-panel-decisions.md D-4 and D-5): a second process on one conversation would fork it, so Open
// refuses a session that already runs where Familiar cannot take it over, and never attaches, stops or resumes anything to get around it.
//   - held by the Claude Code panel (an interactive process that is a child of this window's extension host): refused with one line while
//     familiar.officialPanel.enabled is off (the default);
//   - held in a terminal or in a window Familiar cannot identify (an interactive process whose parent is neither this host nor a known
//     one): refused with one notice that explains why; a terminal of THIS window that runs it is shown instead.
// A refusal opens no Familiar tab, no terminal, no other window, and calls nothing but the listing.
// The expected sentences are the ones of the decision record (D-5) and handoff.js, not what the screen shows.
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const { SAVED } = require('../fixtures/data');
const session = require('../lib/session');
const { tabLabels } = require('../lib/panel');
const { startOrphan, killOrphans, IDLE } = require('../lib/processes');
const { needs } = require('../lib/features');
const { waitFor } = require('../lib/wait');
const { knownBug } = require('../lib/expect-fail');
const knownB1 = knownBug({ bug: 'E9-B1', owner: 'panel-e8', added: '2026-12-22', expires: '2027-01-05' });

const [HELD] = SAVED;
const OFFICIAL = /Open in the Claude Code panel, or close it there first/;
const UNKNOWN = /already runs \(pid \d+\) in a terminal or in a window Familiar cannot identify/;
const TERMINAL_BOUND_MS = 20000;

/** Lists `HELD`'s conversation as a live interactive process with pid `pid` (the row a `claude` of a terminal or a chat panel leaves). */
function listHeld(pid) {
  session.changeSessions((all) => [...all, { kind: 'interactive', sessionId: HELD.sessionId, cwd: `${session.fixture.work}/alpha`, name: HELD.title, pid, startedAt: Date.now() }]);
}

/** What a refusal must not have done: a tab, a terminal, a window request, a URI for the other extension, a call that is not the listing. */
function didNothing() {
  return {
    tabs: tabLabels(),
    cliOtherThanListing: session.actionCallsSinceReset().map((c) => c.args),
    windowRequests: session.windowRequests(),
    panelRequests: session.panelRequests(),
  };
}

const NOTHING = { tabs: [], cliOtherThanListing: [], windowRequests: [], panelRequests: [] };

describe('Open refuses a session that runs where Familiar cannot take it over (E8: fork guard)', needs('e2', 'e8'), () => {
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    killOrphans();
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  /** The row texts of `pane` (a process Familiar cannot place is a saved conversation, so it stays in Projects; one in this window's chat panel is Background). */
  const textsOf = async (pane) => ((await session.rows(pane)) || []).map((r) => r.text);

  /** Clicks the row of HELD in `pane` and resolves the first notice that matches `text`. */
  async function openHeld(text, pane = 'Background') {
    await waitFor(`the held session in ${pane}`, async () => (await textsOf(pane)).some((t) => t.includes(HELD.title)));
    return session.openRow(pane, HELD.title, { what: 'the refusal', until: async () => (await session.ownNotices()).find((n) => text.test(n.text)) });
  }

  it('a session held by the Claude Code panel is refused with one line while the switch is off, and nothing is opened (D-5)', async () => {
    assert.equal(session.familiar().get('officialPanel.enabled'), false, 'the switch is off by default');
    listHeld(session.startProcess());
    await vscode.commands.executeCommand('familiar.refresh');
    await openHeld(OFFICIAL);
    assert.equal((await session.ownNotices()).length, 1, 'one line');
    await session.settle();
    assert.deepEqual(didNothing(), NOTHING);
  });

  knownB1(it)('a session held by a process Familiar cannot identify is refused with the reason, and the terminal fallback is not used either (D-5)', async () => {
    const pid = await startOrphan();
    listHeld(pid);
    await vscode.commands.executeCommand('familiar.refresh');
    const notice = await openHeld(UNKNOWN, 'Projects');
    assert.ok(notice.text.includes(`"${HELD.title}"`), `the notice names the session: ${notice.text}`);
    assert.ok(notice.text.includes(`(pid ${pid})`), 'and the process that holds it');
    await session.settle();
    assert.deepEqual(didNothing(), NOTHING);
    assert.deepEqual(vscode.window.terminals, [], 'no terminal was opened to attach it');
  });

  knownB1(it)('a session held by a terminal of THIS window shows that terminal instead of opening it a second time', async () => {
    const terminal = vscode.window.createTerminal({ name: 'held-session', shellPath: process.execPath, shellArgs: ['-e', IDLE] });
    const pid = await waitFor('the terminal process', async () => terminal.processId, { timeoutMs: TERMINAL_BOUND_MS });
    listHeld(pid);
    await vscode.commands.executeCommand('familiar.refresh');
    await waitFor('the held session in Projects', async () => (await textsOf('Projects')).some((t) => t.includes(HELD.title)));
    await session.openRow('Projects', HELD.title, { what: 'the terminal or the refusal', until: async () => vscode.window.activeTerminal === terminal || (await session.ownNotices()).find((n) => UNKNOWN.test(n.text)) });
    await session.settle();
    const nothing = didNothing();
    assert.deepEqual(nothing, NOTHING, 'no tab, no call, no window, no URI');
    assert.deepEqual(vscode.window.terminals.map((t) => t.name), ['held-session'], 'no second terminal');
  });

  it('a live background job of this project is not a fork risk: Open shows its tab (control)', async () => {
    await waitFor('Fix the login bug in Background', async () => (await session.backgroundTexts()).some((t) => t.includes('Fix the login bug')));
    await session.openRow('Background', 'Fix the login bug', { what: 'its tab', until: () => tabLabels().includes('Fix the login bug') });
    assert.deepEqual(didNothing().cliOtherThanListing, [], 'and nothing was attached to it');
  });
});
