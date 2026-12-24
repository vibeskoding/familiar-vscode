'use strict';
// Owner rule (2026-12-22): Familiar never injects a prompt into a session. A Familiar panel tab of a session that is working is closed
// and opened again; the fake CLI must then have received no call that carries text (`--` followed by a prompt, `--resume`, `--bg`, `stop`,
// `rm`), and the chat panel stand-in must have received no URL (a pre-filled prompt travels in one). The panel itself sends only what
// the user types, so with nobody typing nothing reaches the session.
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const { BACKGROUND } = require('../fixtures/data');
const session = require('../lib/session');
const { attachedBytes, isScreenRead } = require('../lib/panel-fixture');
const { waitFor } = require('../lib/wait');

const WORKING = BACKGROUND[0];
const SETTLE_MS = 1500;
const READ_ONLY_VERBS = new Set(['agents', '--version']);
// The panel's context ring runs `claude -p /context --no-session-persistence` in a trusted folder (D-10 of docs/chat-panel-decisions.md): the local /context
// command, saved nowhere and sent to no session. It is the one call with `-p` the rule allows; its exact shape is checked, so a prompt
// of any other text still fails. The owner may overrule this reading of "never injects a prompt into a session".
const isContextRead = (c) => c.args[0] === '-p' && c.args[1] === '/context' && c.args.includes('--no-session-persistence') && !c.args.includes('--resume');

/** The editor tabs of Familiar's chat panel for WORKING: a webview tab named after the session. */
const familiarTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs)
  .filter((t) => t.input && t.input.viewType !== undefined && String(t.input.viewType).includes('familiar') && t.label.includes(WORKING.name));

describe('Closing and reopening a Familiar panel tab of a working session injects nothing', () => {
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  it('the fake CLI receives only listings, and the Claude Code panel stand-in receives no URL', async () => {
    const cwd = require('node:path').join(session.fixture.work, WORKING.folder);
    const target = { sessionId: WORKING.sessionId, name: WORKING.name, cwd };
    await vscode.commands.executeCommand('familiar.openPanel', { session: target });
    await waitFor('the Familiar tab', () => familiarTabs().length === 1, { timeoutMs: 20000 });
    await vscode.window.tabGroups.close(familiarTabs()[0]);
    await waitFor('the tab to close', () => familiarTabs().length === 0, { timeoutMs: 10000 });
    await vscode.commands.executeCommand('familiar.openPanel', { session: target });
    await waitFor('the tab to open again', () => familiarTabs().length === 1, { timeoutMs: 20000 });
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    await session.settle();
    const calls = session.callsSinceReset();
    const writes = calls.filter((c) => !isContextRead(c) && !isScreenRead(c.args) && (!READ_ONLY_VERBS.has(c.args[0]) || c.args.includes('--')));
    assert.deepEqual(writes.map((c) => c.args), [], 'no call that starts, stops, resumes or carries a prompt');
    assert.equal(attachedBytes(), '', 'nothing is written into the attach');
    assert.deepEqual(session.panelRequests(), [], 'no URL, so no pre-filled prompt');
  });
});
