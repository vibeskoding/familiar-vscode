'use strict';
// The notice when Claude Code itself takes a session into a chat panel and that stopped background work (the row stays in
// Background as a chat-panel row, so a move that stopped nothing needs no notice), and Familiar's memory of its own hand-offs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { FakeTabInputWebview } = require('./fake-vscode');
const { activateExtension, ensureJobStates, waitFor, refreshAndWait } = require('./harness');
const { handoffs, SESSION_ID } = require('./handoff-fixture');
const { sources } = require('../../src/core');

const OTHER_ID = '1e8d2a3f-4b5c-4d6e-9f70-8b9c0d1e2f30';
const JOB_ID = 'ab12cd34';
const DEAD_PID = 2147483646;
const FOLDER = path.join(__dirname);
const AGENTS = 'agents --json --all';
const CHAT_TAB = 'claudeVSCodePanel';
const RECENT_LIST_PLUS_MS = 1200;
const NOTICE = /is now open in the chat panel/;
const PENDING_AGENT = { type: 'user', message: { role: 'user', content: 'x' }, toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'a1' } };
const STOPPED = '; 1 background task it was running was stopped';

test('Handoff remembers its own hand-offs until a later listing has reflected them', () => {
  const t = handoffs();
  try {
    const handoff = t.make();
    assert.equal(handoff.isOwn(SESSION_ID), false);
    handoff.handing.add(SESSION_ID);
    assert.equal(handoff.isOwn(SESSION_ID), true, 'in progress');
    handoff.finish(SESSION_ID);
    assert.equal(handoff.handing.has(SESSION_ID), false);
    assert.equal(handoff.isOwn(SESSION_ID), true, 'finished, not yet settled');
    const at = handoff.handed.get(SESSION_ID);
    handoff.settle(at);
    assert.equal(handoff.isOwn(SESSION_ID), true, 'a listing that began exactly then may predate the result');
    handoff.settle(at + 1);
    assert.equal(handoff.isOwn(SESSION_ID), false);
  } finally {
    t.cleanup();
  }
});

const row = (over = {}) => ({ kind: 'background', id: JOB_ID, sessionId: SESSION_ID, cwd: FOLDER, name: 'Chat', pid: DEAD_PID, state: 'working', ...over });
const panelRow = (over = {}) => ({ kind: 'interactive', sessionId: SESSION_ID, cwd: FOLDER, name: 'Chat', pid: DEAD_PID, inPanel: true, ...over });

/** An open window whose agents listing is `rows` (a mutable array). */
function windowWith(rows) {
  const { host } = require('../../src/core');
  const original = host.run;
  const calls = [];
  host.run = async (file, args) => {
    calls.push(args);
    if (args.join(' ') === AGENTS) ensureJobStates(rows);
    return args.join(' ') === AGENTS ? JSON.stringify(rows) : '';
  };
  const run = activateExtension({ settings: { 'familiar.claudePath': process.execPath }, folders: [FOLDER], claudeInstalled: true });
  const provider = run.fake.state.views['familiar.background'].options.treeDataProvider;
  const polls = () => calls.filter((a) => a.join(' ') === AGENTS).length;
  const notices = () => run.fake.state.messages.filter((m) => NOTICE.test(m.message));
  /** The session's transcript: one turn and an agent still running, so the move to a panel stops one task. */
  const writePending = () => {
    const file = sources.transcriptOf(SESSION_ID, FOLDER, run.configDir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, [{ type: 'user', message: { role: 'user', content: 'hello' } }, PENDING_AGENT].map((l) => JSON.stringify(l)).join('\n') + '\n');
  };
  /** Refresh and wait for the poll that follows, whose result is then fully processed. */
  const poll = () => refreshAndWait(run, polls);
  return {
    run, calls, provider, notices, poll, writePending,
    jobCalls: () => calls.filter((a) => ['stop', 'rm'].includes(a[0])),
    cleanup() {
      host.run = original;
      run.cleanup();
    },
  };
}

// The sessions of this window's only folder are top-level rows of the view (no folder node).
const listedRows = (w) => waitFor(async () => (await w.provider.getChildren()).some((n) => n.session), 'the listed rows');

test('a session that goes from Background to a chat panel of this window, and had work stopped by it, is announced once', async () => {
  const rows = [row()];
  const w = windowWith(rows);
  try {
    w.writePending();
    await w.poll();
    assert.deepEqual(w.notices(), [], 'nothing while it stays in Background');
    rows.splice(0, rows.length, panelRow());
    await w.poll();
    assert.equal(w.notices().length, 1);
    assert.equal(w.notices()[0].message, `"Chat" is now open in the chat panel of this window${STOPPED}`);
    assert.deepEqual(w.notices()[0].items, [], 'a plain notice: no button, not modal');
    assert.equal(w.notices()[0].detail, undefined);
    await w.poll();
    await w.poll();
    assert.equal(w.notices().length, 1, 'not repeated on later polls');
    assert.deepEqual(w.run.fake.state.messages.filter((m) => m.level !== 'info'), []);
  } finally {
    w.cleanup();
  }
});

test('a move that stopped nothing needs no notice: the row stays in Background', async () => {
  const rows = [row()];
  const w = windowWith(rows);
  try {
    await listedRows(w);
    rows.splice(0, rows.length, panelRow());
    await w.poll();
    assert.deepEqual(w.notices(), []);
    const shown = (await w.provider.getChildren()).filter((n) => n.session);
    assert.deepEqual(shown.map((n) => n.session.sessionId), [SESSION_ID], 'still listed, as a chat-panel row');
  } finally {
    w.cleanup();
  }
});

test('the notice names another window when the chat panel is in another window', async () => {
  const rows = [row()];
  const w = windowWith(rows);
  try {
    w.writePending();
    await w.poll();
    rows.splice(0, rows.length, panelRow({ inPanel: undefined, inOtherWindow: true }));
    await w.poll();
    assert.equal(w.notices()[0].message, `"Chat" is now open in the chat panel of another window${STOPPED}`);
  } finally {
    w.cleanup();
  }
});

test('no notice for a session that was never in Background, or one that left Background without a panel row', async () => {
  const rows = [panelRow({ sessionId: OTHER_ID, name: 'Already open' }), row()];
  const w = windowWith(rows);
  try {
    await w.poll();
    assert.deepEqual(w.notices(), [], 'a panel row from the first listing on');
    rows.splice(0, rows.length, panelRow({ sessionId: OTHER_ID, name: 'Already open' }));
    await w.poll();
    assert.deepEqual(w.notices(), [], 'the background row vanished (removed) without a panel row');
    rows.splice(0, rows.length, panelRow({ sessionId: OTHER_ID, name: 'Already open' }), panelRow());
    await w.poll();
    assert.deepEqual(w.notices(), [], 'it was not in Background in the previous listing');
  } finally {
    w.cleanup();
  }
});

test('a hand-off that Familiar itself makes is not announced, not even by the polls after it', async () => {
  const rows = [row({ pid: undefined, state: 'done' })];
  const w = windowWith(rows);
  try {
    // A background row without a transcript and without a process is an empty chat and is not shown.
    const dir = path.join(w.run.configDir, 'projects', FOLDER.replace(/[^A-Za-z0-9]/g, '-'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${SESSION_ID}.jsonl`), '{"type":"user","message":{"role":"user","content":"hello"}}\n');
    await listedRows(w);
    w.run.fake.vscode.env.openExternal = async (uri) => {
      w.run.fake.state.opened.push(String(uri));
      rows.splice(0, rows.length, panelRow());
      w.run.fake.state.tabGroups.push({ viewColumn: 1, tabs: [{ label: 'Chat', input: new FakeTabInputWebview(CHAT_TAB) }] });
      return true;
    };
    await w.run.fake.vscode.commands.executeCommand('familiar.openInChatPanel', { session: row({ pid: undefined, state: 'done' }) });
    assert.equal(w.run.fake.state.opened.length, 1, 'Familiar opened it in the chat panel');
    assert.deepEqual(w.jobCalls(), [['rm', JOB_ID]]);
    await w.poll();
    await delay(RECENT_LIST_PLUS_MS);
    await w.poll();
    await w.poll();
    assert.deepEqual(w.notices(), [], 'Familiar did it, so it does not announce it');
  } finally {
    w.cleanup();
  }
});

test('back to Background and into a chat panel again is a new transition, announced again', async () => {
  const rows = [row()];
  const w = windowWith(rows);
  try {
    w.writePending();
    await w.poll();
    rows.splice(0, rows.length, panelRow());
    await w.poll();
    await waitFor(() => w.notices().length === 1, 'the first notice');
    rows.splice(0, rows.length, row());
    await w.poll();
    await listedRows(w); // the Background row is shown again, so the poll has seen it
    rows.splice(0, rows.length, panelRow());
    await w.poll();
    await waitFor(() => w.notices().length === 2, 'the second notice');
    assert.equal(w.notices().length, 2, 'back to Background and into a panel again: a new transition');
  } finally {
    w.cleanup();
  }
});
