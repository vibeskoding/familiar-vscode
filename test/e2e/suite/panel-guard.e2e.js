'use strict';
// The fork guard of Open (epic E8, docs/chat-panel-decisions.md D-4 and D-5): a second process on one conversation would fork it, so Open
// refuses a session that already runs where Familiar cannot take it over, and never attaches, stops or resumes anything to get around it.
//   - held by the Claude Code panel (an interactive process that is a child of this window's extension host): refused with one line while
//     familiar.officialPanel.enabled is off (the default);
//   - held in a terminal or in a window Familiar cannot identify (an interactive process whose parent is neither this host nor a known
//     one): the tab opens read-only with the holder named (FC-SES-06, FC-OPN-04, Q-11, E9-B1); nothing is attached or resumed.
// A refusal opens no Familiar tab, no terminal, no other window, and calls nothing but the listing.
// The expected sentences are the ones of the decision record (D-5) and handoff.js, not what the screen shows.
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const { SAVED } = require('../fixtures/data');
const session = require('../lib/session');
const { tabLabels, PanelPage } = require('../lib/panel');
const { startOrphan, killOrphans, IDLE } = require('../lib/processes');
const { needs } = require('../lib/features');
const { waitFor } = require('../lib/wait');
const { attachedBytes, isScreenRead } = require('../lib/panel-fixture');

const [HELD] = SAVED;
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
  let page;
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    killOrphans();
    if (page) {
      if (!t.passed) await page.screenshot(t.name).catch(() => undefined);
      page.close();
      page = undefined;
    }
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

  it('a session held by the Claude Code panel opens with a banner above the composer, and nothing is started or attached', async () => {
    assert.equal(session.familiar().get('officialPanel.enabled'), false, 'the switch is off by default');
    listHeld(session.startProcess());
    await vscode.commands.executeCommand('familiar.refresh');
    await waitFor('the held session in Background', async () => (await textsOf('Background')).some((t) => t.includes(HELD.title)));
    await session.openRow('Background', HELD.title, { what: 'its tab', until: () => tabLabels().some((l) => l.includes(HELD.title)) });
    page = await PanelPage.connect(HELD.title);
    const slot = await page.wait('the banner', (d) => {
      const el = d.querySelector('[data-state="held"]');
      return el && !el.hidden ? el.textContent : null;
    });
    assert.match(slot, /open in the Claude Code panel/);
    assert.deepEqual(session.actionCallsSinceReset().map((c) => c.args), [], 'no call but the listing: nothing attached or resumed');
  });

  /** Clicks the Projects row of HELD: its tab opens, and the page says it is read-only and names the holder (FC-SES-06, FC-OPN-04, Q-11). */
  async function opensReadOnly() {
    await waitFor('the held session in Projects', async () => (await textsOf('Projects')).some((t) => t.includes(HELD.title)));
    await session.openRow('Projects', HELD.title, { what: 'its tab', until: () => tabLabels().some((l) => l.includes(HELD.title)) });
    page = await PanelPage.connect(HELD.title);
    const slot = await page.wait('the read-only line', (d) => {
      const el = d.querySelector('[data-state="readonly"]');
      return el && !el.hidden ? el.textContent : null;
    });
    assert.match(slot, /Open in a terminal\. You can read it here\./, 'the line names the holder');
    const send = await page.inner((d) => ({ hidden: d.getElementById('cmp-send').hidden, disabled: d.getElementById('cmp-send').getAttribute('aria-disabled') }));
    assert.ok(send.hidden || send.disabled === 'true', `no send is possible: ${JSON.stringify(send)}`);
    assert.deepEqual((await session.ownNotices()).filter((n) => UNKNOWN.test(n.text)), [], 'and nothing refused it');
    assert.deepEqual(session.actionCallsSinceReset().map((c) => c.args), [], 'no call but the listing: nothing attached or resumed');
  }

  it('a session held by a process Familiar cannot identify opens read-only: the tab shows it, the line names the holder, no send, no terminal (FC-OPN-04, Q-11)', async () => {
    listHeld(await startOrphan());
    await vscode.commands.executeCommand('familiar.refresh');
    await opensReadOnly();
    assert.deepEqual(vscode.window.terminals, [], 'no terminal was opened to attach it');
  });

  it('a session held by a terminal of THIS window opens read-only too, and no second terminal is made', async () => {
    // process.execPath is the editor's own binary: without ELECTRON_RUN_AS_NODE it starts another editor window process and exits at once (code 0),
    // and VS Code then closes the terminal, so the test's own terminal vanished before the assertion (about 40 % of runs, wave 3 QA, 2026-12-22).
    // With it the process is a plain idle Node that stays until the terminal is disposed.
    // On Windows the editor's binary is a window program and the terminal never reports its process id: an idle command prompt stands in.
    const idle = process.platform === 'win32' ? { shellPath: process.env.ComSpec, shellArgs: ['/d', '/k'] } : { shellPath: process.execPath, shellArgs: ['-e', IDLE], env: { ELECTRON_RUN_AS_NODE: '1' } };
    const terminal = vscode.window.createTerminal({ name: 'held-session', ...idle });
    listHeld(await waitFor('the terminal process', async () => terminal.processId, { timeoutMs: TERMINAL_BOUND_MS }));
    await waitFor('the terminal to stay open with its process running', async () => terminal.exitStatus === undefined && vscode.window.terminals.includes(terminal), { timeoutMs: TERMINAL_BOUND_MS });
    await vscode.commands.executeCommand('familiar.refresh');
    await opensReadOnly();
    assert.deepEqual(vscode.window.terminals.map((t) => t.name), ['held-session'], 'no second terminal');
  });

  it('a live background job of this project is not a fork risk: Open shows its tab (control)', async () => {
    await waitFor('Fix the login bug in Background', async () => (await session.backgroundTexts()).some((t) => t.includes('Fix the login bug')));
    await session.openRow('Background', 'Fix the login bug', { what: 'its tab', until: () => tabLabels().includes('Fix the login bug') });
    assert.deepEqual(didNothing().cliOtherThanListing.filter((a) => !isScreenRead(a)), [], 'nothing was started, stopped or resumed');
    assert.equal(attachedBytes(), '', 'and nothing was written to it');
  });
});
