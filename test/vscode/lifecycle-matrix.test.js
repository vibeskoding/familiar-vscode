'use strict';
// Lifecycle matrix (docs/qa/lifecycle-matrix.md): where a session lives and how it moves between the chat panel, Background,
// Archived and a terminal. Every test id (LC-xx) is a row of the matrix; the expected result comes from docs/guide.md,
// docs/concepts.md, the setting descriptions in package.json and the incident list of 2026-12-19, never from what the code does.
// A test that fails here is a defect or a question, not a reason to change the expectation.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { createFake, installFake, FakeTabInputWebview, REPO } = require('./fake-vscode');
const { activateExtension, ensureJobStates, waitFor } = require('./harness');
const { handoffs, SESSION_ID } = require('./handoff-fixture');

const SID_A = SESSION_ID;
const SID_B = '1e8d2a3f-4b5c-4d6e-9f70-8b9c0d1e2f30';
const SID_C = '2f9e3b40-5c6d-4e7f-a081-9c0d1e2f3041';
const SID_D = '3a0f4c51-6d7e-4f80-b192-0d1e2f304152';
const JOB_ID = 'ab12cd34';
const JOB_B = 'cd34ef56';
const DEAD_PID = 2147483646;
const FOLDER = __dirname;
const AGENTS = 'agents --json --all';
const CHAT_TAB = 'claudeVSCodePanel';
const PANEL_SEEN_KEY = 'familiar.panelSeen';
const DAY_MS = 24 * 60 * 60 * 1000;
const OPEN_IN_CHAT = 'Chat Panel';
const OPEN_BUTTON = 'Open in Chat Panel';
const STOP_AND_OPEN = 'Stop and open in panel';
const PRECONDITION_MS = 800;
const HAND_OFF_LATENCY_MS = 3000;

// The extension waits a fixed time at three places (reopen grace 1.5 s, panel check poll 0.5 s, recovery after a reload
// 12 s). The tests compress those waits; every assertion waits for the code's own completion, not for a clock.
const COMPRESSED = new Map([[1500, 80], [500, 20]]);
const realSetTimeout = globalThis.setTimeout;
test.before(() => {
  globalThis.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, COMPRESSED.has(ms) ? COMPRESSED.get(ms) : ms, ...rest);
});
test.after(() => {
  globalThis.setTimeout = realSetTimeout;
});

const bgRow = (over = {}) => ({ kind: 'background', id: JOB_ID, sessionId: SID_A, cwd: FOLDER, name: 'Chat', pid: DEAD_PID, state: 'done', ...over });
const panelRow = (over = {}) => ({ kind: 'interactive', sessionId: SID_A, cwd: FOLDER, name: 'Chat', pid: DEAD_PID, inPanel: true, status: 'idle', ...over });
const savedRow = (cwd, over = {}) => ({ sessionId: SID_A, cwd, title: 'Saved title', ...over });
const userLine = (text) => ({ type: 'user', message: { role: 'user', content: text } });
const assistantLine = (content) => ({ type: 'assistant', message: { role: 'assistant', content } });
const chatTab = (label) => ({ label, input: new FakeTabInputWebview(CHAT_TAB) });
const encode = (dir) => dir.replace(/[^A-Za-z0-9]/g, '-');

const HANDOFF_FILE = path.join(REPO, 'src', 'vscode', 'handoff.js');
const TABS_FILE = path.join(REPO, 'src', 'vscode', 'tabs.js');
const TRACKED = [[HANDOFF_FILE, 'Handoff', ['toBackground', 'handToPanel']], [TABS_FILE, 'Tabs', ['onChatClosed', 'onChatOpened']]];

/** Record the promise of every asynchronous hand-off the extension starts on its own, so a test can wait for all of them to end. */
function track(flows) {
  const undo = [];
  for (const [file, name, methods] of TRACKED) {
    const cls = require(file)[name];
    for (const method of methods) {
      const original = cls.prototype[method];
      cls.prototype[method] = function tracked(...args) {
        const result = original.apply(this, args);
        flows.push(Promise.resolve(result).catch(() => undefined));
        return result;
      };
      undo.push(() => { cls.prototype[method] = original; });
    }
  }
  return () => undo.forEach((f) => f());
}

/** Every session row below `provider`, whatever the grouping. */
async function sessionsOf(provider) {
  const out = [];
  const walk = async (items) => {
    for (const item of items) {
      if (item.session) out.push(item);
      else if (typeof item.children === 'function') await walk(await item.children());
    }
  };
  await walk(await provider.getChildren());
  return out;
}

/**
 * An extension host against a fake editor and a stub `claude`: `rows` is the live agents listing (mutable), `tabs` the chat tabs
 * already open, `output(args)` the stdout of any other CLI call. Nothing touches the real ~/.claude or the real CLI.
 */
function openWindow({ rows = [], folders = [FOLDER], settings = {}, tabs = [], answers = [], claudeInstalled = true, trusted, workspaceState, output = () => '' } = {}) {
  const { host } = require('../../src/core');
  const originalRun = host.run;
  const calls = [];
  const events = [];
  let lastAgentsAt = 0;
  host.run = async (file, args, options) => {
    calls.push({ args, cwd: options && options.cwd });
    if (args.join(' ') === AGENTS) {
      lastAgentsAt = Date.now();
      ensureJobStates(rows);
      return JSON.stringify(rows);
    }
    events.push(args[0]);
    return output(args);
  };
  const group = { viewColumn: 1, tabs: [...tabs] };
  const run = activateExtension({
    settings: { 'familiar.claudePath': process.execPath, ...settings }, folders, claudeInstalled, answers, trusted, workspaceState, tabGroups: [group],
  });
  const flows = [];
  const untrack = track(flows);
  const { state, vscode } = run.fake;
  const view = (name) => state.views[`familiar.${name}`].options.treeDataProvider;
  const fire = (event) => state.tabsChanged.fire({ opened: [], closed: [], changed: [], ...event });
  const agentCalls = () => calls.filter((c) => c.args.join(' ') === AGENTS).length;
  const verbs = (...names) => calls.filter((c) => names.includes(c.args[0])).map((c) => c.args);
  // VS Code reports a tab that the extension closes itself, too.
  vscode.window.tabGroups.close = async (tab) => {
    state.closedTabs.push(tab.label);
    group.tabs.splice(group.tabs.indexOf(tab), 1);
    fire({ closed: [tab] });
    return true;
  };
  return {
    run, state, vscode, rows, calls, events, group, flows, view, fire, agentCalls, verbs,
    lastAgentsAt: () => lastAgentsAt,
    stops: () => verbs('stop'),
    removals: () => verbs('rm'),
    starts: () => calls.filter((c) => c.args[0] === '--resume' && c.args.includes('--bg')),
    command: (id, arg) => vscode.commands.executeCommand(id, arg),
    messages: (level) => state.messages.filter((m) => m.level === level),
    listed: (name = 'background') => waitFor(async () => (await sessionsOf(view(name))).length > 0, `rows in ${name}`),
    inChatSessions: async () => {
      const group = (await view('projects').getChildren()).find((n) => n.label === OPEN_IN_CHAT);
      return group ? (await group.children()).map((i) => i.session) : [];
    },
    inChat: () => waitFor(async () => (await view('projects').getChildren()).some((n) => n.label === OPEN_IN_CHAT), 'the Chat Panel group'),
    /** The user closes the chat tab labelled `label`; resolves with the tab object VS Code reports. */
    closeTab(label) {
      const tab = group.tabs.find((t) => t.label === label);
      group.tabs.splice(group.tabs.indexOf(tab), 1);
      fire({ closed: [tab] });
      return tab;
    },
    /** A chat tab appears (Claude Code's own sidebar, or a restore). */
    openTab(label) {
      const tab = chatTab(label);
      group.tabs.push(tab);
      fire({ opened: [tab] });
      return tab;
    },
    /** The chat panel accepts `openExternal` and shows a tab with `label`. */
    panelAccepts(label = 'Chat') {
      vscode.env.openExternal = async (uri) => {
        events.push('open');
        state.opened.push(String(uri));
        group.tabs.push(chatTab(label));
        return true;
      };
    },
    /** Resolves once every hand-off started so far, and every one those started, has ended. */
    async idle() {
      let seen = -1;
      while (seen !== flows.length) {
        seen = flows.length;
        await Promise.all(flows.slice());
      }
    },
    /** An explicit Refresh, resolved once the listing it asked for has been requested. */
    async refresh() {
      const before = agentCalls();
      await vscode.commands.executeCommand('familiar.refresh');
      await waitFor(() => agentCalls() > before, 'a poll');
    },
    transcript(cwd, sessionId, lines = [userLine('hello')]) {
      const dir = path.join(run.configDir, 'projects', encode(cwd));
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${sessionId}.jsonl`);
      fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
      return file;
    },
    cleanup() {
      untrack();
      host.run = originalRun;
      run.cleanup();
    },
  };
}

// ---------- A. The chat tab closes ----------

test('LC-A01 closing the tab of an idle chat continues it in Background under the same id, once, in its own folder', async () => {
  const w = openWindow({ rows: [panelRow()], tabs: [chatTab('Chat')] });
  try {
    w.transcript(FOLDER, SID_A);
    await w.inChat();
    w.closeTab('Chat');
    await w.idle();
    const [start, ...more] = w.starts();
    assert.deepEqual(more, [], 'one claude --resume --bg');
    assert.deepEqual(start.args, ['--resume', SID_A, '--bg', '--name=Chat'], 'no continue prompt for an idle chat');
    assert.equal(start.cwd, FOLDER);
    assert.deepEqual(w.messages('error'), []);
  } finally {
    w.cleanup();
  }
});

test('LC-A02 a chat that was working continues the interrupted step, unless familiar.continueOnClose is off', async () => {
  for (const [settings, prompted] of [[{}, true], [{ 'familiar.continueOnClose': false }, false]]) {
    const w = openWindow({ rows: [panelRow({ status: 'busy' })], tabs: [chatTab('Chat')], settings });
    try {
      w.transcript(FOLDER, SID_A);
      await w.inChat();
      w.closeTab('Chat');
      await w.idle();
      assert.equal(w.starts().length, 1, JSON.stringify(settings));
      const { args } = w.starts()[0];
      assert.equal(args.includes('--'), prompted, JSON.stringify(settings));
      if (prompted) assert.match(args[args.length - 1], /^Familiar \(VS Code extension\): .*Continue where you left off\.$/, 'the continue prompt names Familiar and asks to continue');
    } finally {
      w.cleanup();
    }
  }
});

test('LC-A03 familiar.keepOnClose = false, or Restricted Mode, starts nothing when the tab closes', async () => {
  for (const options of [{ settings: { 'familiar.keepOnClose': false } }, { trusted: false }]) {
    const w = openWindow({ rows: [panelRow()], tabs: [chatTab('Chat')], ...options });
    try {
      w.transcript(FOLDER, SID_A);
      await w.inChat();
      w.closeTab('Chat');
      await w.idle();
      assert.deepEqual(w.starts(), [], JSON.stringify(options));
    } finally {
      w.cleanup();
    }
  }
});

test('LC-A04 a chat with no message sent is not continued; one with a real message is', async () => {
  const slashOnly = [userLine('<command-name>/model</command-name>')];
  const cases = [['no transcript', undefined, 0], ['only a slash command', slashOnly, 0], ['one real message', [userLine('hello')], 1]];
  for (const [what, lines, expected] of cases) {
    // Without a transcript the chat gets a neighbour that is a real chat, so the test can see that the list was drawn.
    const rows = lines ? [panelRow({ noTranscript: true })] : [panelRow({ noTranscript: true }), panelRow({ sessionId: SID_B, name: 'Other', pid: DEAD_PID + 1 })];
    const w = openWindow({ rows, tabs: [chatTab('Chat'), chatTab('Other')] });
    try {
      if (lines) w.transcript(FOLDER, SID_A, lines);
      if (lines) await w.inChat();
      else {
        // A panel process with no transcript is no chat: Familiar lists it nowhere, and closing its tab starts nothing.
        const shown = await waitFor(async () => { const all = await w.inChatSessions(); return all.length && all; }, 'the Chat Panel group');
        assert.deepEqual(shown.map((x) => x.name), ['Other'], 'the chat without a transcript has no Chat Panel row; its neighbour has');
      }
      w.closeTab('Chat');
      await w.idle();
      assert.equal(w.starts().length, expected, what);
    } finally {
      w.cleanup();
    }
  }
});

test('LC-A05 a chat closed with sub-agents still running is resumed by the same plain "--resume <id> --bg", which restores them from the transcript', async () => {
  const pending = [userLine('run the reviewers'), assistantLine([{ type: 'tool_use', id: 'toolu_1', name: 'Task', input: { description: 'review' } }])];
  const w = openWindow({ rows: [panelRow({ status: 'idle' })], tabs: [chatTab('Chat')] });
  try {
    w.transcript(FOLDER, SID_A, pending);
    await w.inChat();
    w.closeTab('Chat');
    await w.idle();
    assert.equal(w.starts().length, 1);
    assert.deepEqual(w.starts()[0].args, ['--resume', SID_A, '--bg', '--name=Chat']);
  } finally {
    w.cleanup();
  }
});

test('LC-A06 two chats with the same title: closing one still continues it while the other stays open', async () => {
  const t = handoffs();
  try {
    t.fake.state.tabGroups.push({ viewColumn: 1, tabs: [chatTab('Same title')] });
    t.rows.push({ kind: 'interactive', sessionId: SID_B, cwd: t.session.cwd, name: 'Same title', pid: 4321, inPanel: true });
    await t.make().toBackground({ ...t.session, name: 'Same title' }, 'Same title', false);
    assert.equal(t.started.length, 1, 'the remaining tab belongs to another conversation');
    assert.deepEqual(t.started[0].slice(0, 3), ['--resume', SESSION_ID, '--bg']);
  } finally {
    t.cleanup();
  }
});

test('LC-A07 a chat reopened while Familiar waits to continue it is not started a second time', async () => {
  const t = handoffs();
  try {
    const running = t.make().toBackground(t.session, 'Chat', false);
    t.rows.push({ kind: 'interactive', sessionId: SESSION_ID, cwd: t.session.cwd, name: 'Chat', pid: 4321, inPanel: true });
    await running;
    assert.deepEqual(t.started, []);
    assert.deepEqual(t.locks(), []);
  } finally {
    t.cleanup();
  }
});

test('LC-A08 a job another extension started a few milliseconds earlier counts as running; a finished one does not', async () => {
  const t = handoffs();
  try {
    const cases = [
      [{ kind: 'background', id: JOB_ID, sessionId: SESSION_ID, pid: 7777, state: 'working' }, 0, 'running job of an older extension copy'],
      [{ kind: 'background', id: JOB_ID, sessionId: SESSION_ID, state: 'working' }, 0, 'working job without a pid yet'],
      [{ kind: 'background', id: JOB_ID, sessionId: SESSION_ID, state: 'done' }, 1, 'finished job'],
    ];
    for (const [row, expected, what] of cases) {
      t.rows.length = 0;
      t.started.length = 0;
      const running = t.make().toBackground(t.session, 'Chat', false);
      t.rows.push(row);
      await running;
      assert.equal(t.started.length, expected, what);
    }
  } finally {
    t.cleanup();
  }
});

test('LC-A09 a job the listing shows as working, blocked or busy counts as running, whichever field says so', async () => {
  const t = handoffs();
  try {
    // The row fields model.stateOf reads: state, status, waitingFor. A row the list shows as working or waiting is running.
    const shown = [{ status: 'busy' }, { status: 'waiting' }, { waitingFor: 'input' }, { state: 'blocked' }, { state: 'working' }];
    const started = [];
    for (const fields of shown) {
      t.rows.length = 0;
      t.started.length = 0;
      t.rows.push({ kind: 'background', id: JOB_ID, sessionId: SESSION_ID, ...fields });
      await t.make().toBackground(t.session, 'Chat', false);
      if (t.started.length) started.push(JSON.stringify(fields));
    }
    assert.deepEqual(started, [], 'rows shown as running that Familiar started a second job next to');
  } finally {
    t.cleanup();
  }
});

test('LC-A10 Send to Background starts the session once although the tab close event follows', async () => {
  const w = openWindow({ rows: [panelRow()], tabs: [chatTab('Chat')] });
  try {
    w.transcript(FOLDER, SID_A);
    await w.inChat();
    const [session] = await w.inChatSessions();
    await w.command('familiar.sendToBackground', { session });
    await w.idle();
    assert.equal(w.starts().length, 1, 'closed by Familiar itself: the close event is not a second trigger');
    assert.deepEqual(w.state.closedTabs, ['Chat']);
  } finally {
    w.cleanup();
  }
});

test('LC-A11 closing one chat does not delay the hand-off of that chat by the 6 s that another open chat needs to be given up on', async () => {
  const fake = createFake();
  const hook = installFake(fake);
  try {
    const { Tabs } = require(TABS_FILE);
    const started = [];
    const begun = Date.now();
    const handoff = { handing: new Set(), closedByUs: () => false, toBackground: (s) => started.push({ id: s.sessionId, after: Date.now() - begun }) };
    const data = {
      sessions: [
        { kind: 'interactive', sessionId: SID_A, name: 'Closed', pid: DEAD_PID, inPanel: true },
        { kind: 'interactive', sessionId: SID_B, name: 'Still open', pid: process.pid, inPanel: true },
      ],
    };
    await new Tabs({ data, handoff, tick() {} }).onChatClosed([{ label: 'Closed' }]);
    assert.deepEqual(started.map((s) => s.id), [SID_A], 'only the chat whose tab closed');
    assert.ok(started[0].after < HAND_OFF_LATENCY_MS, `handed over after ${started[0].after} ms`);
  } finally {
    hook.uninstall();
  }
});

test('LC-A12 the same close event delivered twice, a few milliseconds apart, starts the session once', async () => {
  const w = openWindow({ rows: [panelRow()], tabs: [chatTab('Chat')] });
  try {
    w.transcript(FOLDER, SID_A);
    await w.inChat();
    const tab = w.closeTab('Chat');
    await delay(14); // the gap of incident 1: two reactions to one close, 14 ms apart
    w.fire({ closed: [tab] });
    await w.idle();
    assert.equal(w.starts().length, 1);
  } finally {
    w.cleanup();
  }
});

// ---------- B. Reopening a background session ----------

test('LC-B01 a click on a stopped background session reopens it in the chat panel under the same id and then drops its row', async () => {
  const w = openWindow({ rows: [bgRow({ pid: undefined })] });
  try {
    w.panelAccepts();
    await w.command('familiar.openInChatPanel', { session: bgRow({ pid: undefined }) });
    assert.deepEqual(w.state.opened, [`vscode://anthropic.claude-code/open?session=${SID_A}`]);
    assert.deepEqual(w.stops(), [], 'nothing runs, so nothing is stopped');
    assert.deepEqual(w.removals(), [['rm', JOB_ID]]);
    assert.deepEqual(w.messages('warning'), []);
  } finally {
    w.cleanup();
  }
});

test('LC-B02 a click on an idle running background session stops it first, reopens it, then removes the row (in that order)', async () => {
  const w = openWindow({ rows: [bgRow()] });
  try {
    w.panelAccepts();
    await w.command('familiar.openInChatPanel', { session: bgRow() });
    assert.deepEqual(w.events.filter((e) => ['stop', 'open', 'rm'].includes(e)), ['stop', 'open', 'rm']);
  } finally {
    w.cleanup();
  }
});

test('LC-B03 a working background session is never stopped by a click: it stays alive and attaches in a terminal; only "Stop and open in panel" stops it', async () => {
  const w = openWindow({ rows: [bgRow({ state: 'working' })] });
  try {
    w.panelAccepts();
    await w.command('familiar.openInChatPanel', { session: bgRow({ state: 'working' }) });
    const ask = w.messages('warning')[0];
    assert.match(ask.message, /is running in the background: it is working right now/);
    assert.deepEqual(ask.items, [STOP_AND_OPEN]);
    assert.match(ask.detail, /interrupts the step in progress/);
    assert.deepEqual(w.stops(), [], 'declined');
    assert.deepEqual(w.removals(), []);
    assert.deepEqual(w.state.opened, [], 'not handed to the chat panel');
    await waitFor(() => w.state.terminals.length === 1, 'the session attached in a terminal, still alive');
    w.state.answers.push(STOP_AND_OPEN);
    await w.command('familiar.openInChatPanel', { session: bgRow({ state: 'working' }) });
    assert.deepEqual(w.stops(), [['stop', JOB_ID]]);
    assert.deepEqual(w.removals(), [['rm', JOB_ID]]);
  } finally {
    w.cleanup();
  }
});

test('LC-B04 when the chat panel refuses the session, it stays in Background and is attached in a terminal', async () => {
  const w = openWindow({ rows: [bgRow({ pid: undefined })] });
  try {
    w.vscode.env.openExternal = async () => false;
    await w.command('familiar.openInChatPanel', { session: bgRow({ pid: undefined }) });
    await waitFor(() => w.state.terminals.length === 1, 'the attach terminal');
    assert.deepEqual(w.state.terminals[0].options.shellArgs, ['attach', JOB_ID]);
    assert.deepEqual(w.removals(), [], 'the row is kept: nothing else shows this session');
  } finally {
    w.cleanup();
  }
});

test('LC-B05 a tab that Claude Code opens for a working background session asks first; for an idle one it hands over without asking', async () => {
  const working = openWindow({ rows: [bgRow({ state: 'working' })] });
  try {
    await working.listed();
    working.panelAccepts();
    working.openTab('Chat');
    await working.idle();
    assert.equal(working.messages('warning').length, 1, 'asked');
    assert.deepEqual(working.stops(), [], 'declined: nothing stopped');
    assert.deepEqual(working.state.closedTabs, [], 'and the tab Claude Code opened is left alone');
  } finally {
    working.cleanup();
  }
  const idle = openWindow({ rows: [bgRow()] });
  try {
    await idle.listed();
    idle.panelAccepts();
    idle.openTab('Chat');
    await idle.idle();
    assert.deepEqual(idle.messages('warning'), []);
    assert.deepEqual(idle.stops(), [['stop', JOB_ID]]);
  } finally {
    idle.cleanup();
  }
});

test('LC-B06 familiar.autoHandoff = false: a tab opened for a running background session changes nothing', async () => {
  const w = openWindow({ rows: [bgRow()], settings: { 'familiar.autoHandoff': false } });
  try {
    await w.listed();
    w.openTab('Chat');
    await w.idle();
    assert.deepEqual(w.stops(), []);
    assert.deepEqual(w.messages('warning'), []);
    assert.deepEqual(w.state.closedTabs, []);
  } finally {
    w.cleanup();
  }
});

test('LC-B07 Claude Code takes a background session into its panel by itself: Familiar does not stop, close or reopen anything', async () => {
  const w = openWindow({ rows: [panelRow({ status: 'busy' })] });
  try {
    await w.inChat();
    w.openTab('Chat');
    await w.idle();
    assert.deepEqual(w.stops().concat(w.removals()), []);
    assert.deepEqual(w.state.closedTabs, []);
    assert.deepEqual(w.state.opened, []);
  } finally {
    w.cleanup();
  }
});

test('LC-B08 the same takeover seen through a listing that is a moment old: the fresh state decides, so nothing is stopped', async () => {
  const w = openWindow({ rows: [bgRow()] });
  try {
    await w.listed();
    if (Date.now() - w.lastAgentsAt() > PRECONDITION_MS) throw new Error('precondition: the machine is too slow for this test');
    // Within a second of the last listing the extension reuses it; by now the real state is "in the panel".
    w.rows.splice(0, w.rows.length, panelRow());
    w.openTab('Chat');
    await w.idle();
    assert.deepEqual(w.stops(), [], 'the session already runs in the chat panel');
    assert.deepEqual(w.state.closedTabs, [], 'the tab Claude Code opened is not closed');
  } finally {
    w.cleanup();
  }
});

test('LC-B09 a tab opened for another chat with the same title does not take the background session of that title', async () => {
  const w = openWindow({ rows: [bgRow({ name: 'Same title' }), panelRow({ sessionId: SID_B, name: 'Same title' })] });
  try {
    await w.listed();
    await w.inChat();
    w.panelAccepts('Same title');
    w.openTab('Same title');
    await w.idle();
    assert.deepEqual(w.stops(), [], 'the new tab is conversation B, which is already in the panel');
    assert.deepEqual(w.state.closedTabs, []);
  } finally {
    w.cleanup();
  }
});

test('LC-B10 reopening a background session never closes the open tab of another chat that has the same title', async () => {
  const w = openWindow({ rows: [bgRow({ name: 'Same title' }), panelRow({ sessionId: SID_B, name: 'Same title' })], tabs: [chatTab('Same title')] });
  try {
    await w.listed();
    await w.inChat();
    w.panelAccepts('Same title');
    await w.command('familiar.openInChatPanel', { session: bgRow({ name: 'Same title' }) });
    assert.deepEqual(w.state.closedTabs, [], 'closing it would end conversation B and, closed by Familiar, not continue it in Background');
  } finally {
    w.cleanup();
  }
});

test('LC-B11 two clicks on one background session stop and reopen it once', async () => {
  const w = openWindow({ rows: [bgRow()] });
  try {
    w.panelAccepts();
    await Promise.all([w.command('familiar.openInChatPanel', { session: bgRow() }), w.command('familiar.openInChatPanel', { session: bgRow() })]);
    assert.equal(w.stops().length, 1);
    assert.equal(w.state.opened.length, 1);
  } finally {
    w.cleanup();
  }
});

test('LC-B12 after Claude Code moves a session to its panel, Background and Chat Panel both list it, and a move that stopped no work is not announced', async () => {
  const w = openWindow({ rows: [bgRow({ state: 'working' })] });
  try {
    await w.listed();
    w.rows.splice(0, w.rows.length, panelRow({ status: 'busy' }));
    await w.refresh();
    const notices = () => w.state.messages.filter((m) => /is now open in the chat panel/.test(m.message));
    assert.deepEqual((await sessionsOf(w.view('background'))).map((i) => i.session.sessionId), [SID_A], 'the row stays in Background, now as a chat-panel row');
    const group = await waitFor(async () => (await w.view('projects').getChildren()).find((n) => n.label === OPEN_IN_CHAT), 'the Chat Panel group');
    assert.deepEqual((await group.children()).map((i) => i.session.sessionId), [SID_A]);
    await w.refresh();
    await w.refresh();
    assert.deepEqual(notices(), [], 'nothing was stopped, so there is nothing to announce');
  } finally {
    w.cleanup();
  }
});

// ---------- C. A session of another folder ----------

const MOVE_BUTTONS = ['Move to This Project', 'Change Directory…'];
const otherFolderNotice = (w) => w.messages('info').filter((m) => /which is not open in this window/.test(m.message));

test('LC-C01 familiar.otherFolderOpen = currentWindow: a saved session of another folder is continued in Background and attached in a terminal of this window, and a notice says why', async () => {
  const w = openWindow({ settings: { 'familiar.otherFolderOpen': 'currentWindow' }, output: (args) => (args[0] === '--resume' ? 'claude attach cafe0123' : '') });
  try {
    const other = path.join(w.run.scratch, 'other-project');
    fs.mkdirSync(other, { recursive: true });
    await w.command('familiar.openInChatPanel', { session: savedRow(other) });
    await waitFor(() => w.state.terminals.length === 1, 'the terminal');
    assert.equal(w.starts().length, 1);
    assert.deepEqual(w.starts()[0].args, ['--resume', SID_A, '--bg', '--name=Saved title']);
    assert.equal(w.starts()[0].cwd, other, 'in the session\'s own folder');
    assert.deepEqual(w.state.terminals[0].options.shellArgs, ['attach', 'cafe0123']);
    assert.deepEqual(w.state.opened, [], 'the chat panel is not asked');
    await waitFor(() => otherFolderNotice(w).length === 1, 'the notice');
    assert.equal(otherFolderNotice(w)[0].message, `"Saved title" belongs to ${other}, which is not open in this window, so it opens in a terminal.`);
    assert.deepEqual(otherFolderNotice(w)[0].items, MOVE_BUTTONS);
  } finally {
    w.cleanup();
  }
});

test('LC-C01b familiar.otherFolderOpen = ask (default, or an unknown value): a click on a saved session of another folder starts nothing and asks where to open it', async () => {
  for (const value of [undefined, 'ask', 'nonsense']) {
    const settings = value === undefined ? {} : { 'familiar.otherFolderOpen': value };
    const w = openWindow({ settings, output: (args) => (args[0] === '--resume' ? 'claude attach cafe0123' : '') });
    try {
      const other = path.join(w.run.scratch, 'other-project');
      fs.mkdirSync(other, { recursive: true });
      await w.command('familiar.openInChatPanel', { session: savedRow(other) });
      await waitFor(() => otherFolderNotice(w).length === 1, `the notice for ${String(value)}`);
      assert.equal(otherFolderNotice(w)[0].message, `"Saved title" belongs to ${other}, which is not open in this window: open its project, move it here, or attach it to a terminal?`);
      assert.deepEqual(otherFolderNotice(w)[0].items, ['Open Its Project', 'Move to This Project', 'Open in Terminal']);
      assert.deepEqual(w.starts(), [], `${String(value)}: no claude --resume --bg`);
      assert.deepEqual(w.state.terminals, [], `${String(value)}: no terminal`);
      assert.deepEqual(w.state.opened, [], `${String(value)}: the chat panel is not asked`);
    } finally {
      w.cleanup();
    }
  }
});

test('LC-C02 a running background session of another folder is attached in a terminal and never stopped', async () => {
  const w = openWindow({ settings: { 'familiar.otherFolderOpen': 'currentWindow' } });
  try {
    const other = path.join(w.run.scratch, 'other-project');
    fs.mkdirSync(other, { recursive: true });
    await w.command('familiar.openInChatPanel', { session: bgRow({ cwd: other, state: 'working' }) });
    await waitFor(() => w.state.terminals.length === 1, 'the terminal');
    assert.deepEqual(w.state.terminals[0].options.shellArgs, ['attach', JOB_ID]);
    assert.deepEqual(w.stops().concat(w.removals(), w.starts().map((c) => c.args)), []);
  } finally {
    w.cleanup();
  }
});

test('LC-C03 two quick clicks on a saved session of another folder start one background process, not two', async () => {
  const w = openWindow({ settings: { 'familiar.otherFolderOpen': 'currentWindow' }, output: (args) => (args[0] === '--resume' ? 'claude attach cafe0123' : '') });
  try {
    const other = path.join(w.run.scratch, 'other-project');
    fs.mkdirSync(other, { recursive: true });
    await Promise.all([w.command('familiar.openInChatPanel', { session: savedRow(other) }), w.command('familiar.openInChatPanel', { session: savedRow(other) })]);
    await waitFor(() => w.state.terminals.length >= 1, 'the terminal');
    assert.equal(w.starts().length, 1, 'a second claude --resume --bg would leave two jobs for one conversation');
  } finally {
    w.cleanup();
  }
});

test('LC-C04 familiar.otherFolderOpen = folderWindow: asks the window of that folder to open the session; starts nothing here', async () => {
  const w = openWindow({ settings: { 'familiar.otherFolderOpen': 'folderWindow' } });
  try {
    const other = path.join(w.run.scratch, 'other-project');
    fs.mkdirSync(other, { recursive: true });
    await w.command('familiar.openInChatPanel', { session: savedRow(other) });
    const open = w.state.executed.find((e) => e[0] === 'vscode.openFolder');
    assert.ok(open, 'openFolder was run');
    assert.equal(open[1].fsPath, other);
    assert.deepEqual(open[2], { forceNewWindow: true });
    const { pending } = require('../../src/core');
    const requests = await new pending.PendingStore(path.join(w.run.scratch, 'global-storage', 'pending.json')).read();
    assert.deepEqual(requests.map(({ action, folder, sessionId }) => ({ action, folder, sessionId })), [{ action: 'open', folder: other, sessionId: SID_A }]);
    assert.deepEqual(w.state.terminals, []);
    assert.deepEqual(w.starts(), []);
  } finally {
    w.cleanup();
  }
});

test('LC-C05 a chat that is open in another window is brought forward in that window, whatever the setting', async () => {
  for (const value of ['currentWindow', 'move']) {
    const w = openWindow({ settings: { 'familiar.otherFolderOpen': value } });
    try {
      const other = path.join(w.run.scratch, 'other-project');
      fs.mkdirSync(other, { recursive: true });
      await w.command('familiar.openInChatPanel', { session: panelRow({ cwd: other, inPanel: undefined, inOtherWindow: true }) });
      const { pending } = require('../../src/core');
      const requests = await new pending.PendingStore(path.join(w.run.scratch, 'global-storage', 'pending.json')).read();
      assert.deepEqual(requests.map(({ action, folder, name }) => ({ action, folder, name })), [{ action: 'focus', folder: other, name: 'Chat' }], value);
      assert.deepEqual(w.stops().concat(w.removals()), []);
    } finally {
      w.cleanup();
    }
  }
});

test('LC-C06 familiar.otherFolderOpen = move: a session of a subfolder of this window\'s folder moves into the folder with /cd and opens in the chat panel', async () => {
  const sub = path.join(FOLDER, 'sub-project');
  const rows = [];
  // What Claude Code's /cd does for a saved session: it lists the session as a new job in the target folder.
  const output = (args) => {
    if (args[0] !== '--resume') return '';
    rows.splice(0, rows.length, bgRow({ id: JOB_B, cwd: args[args.length - 1].slice('/cd '.length) }));
    return `claude attach ${JOB_B}`;
  };
  const w = openWindow({ rows, settings: { 'familiar.otherFolderOpen': 'move' }, answers: ['Move Here'], output });
  fs.mkdirSync(sub, { recursive: true });
  try {
    w.panelAccepts('Saved title');
    await w.command('familiar.openInChatPanel', { session: savedRow(sub) });
    assert.deepEqual(w.starts().map((c) => [c.args, c.cwd]), [[['--resume', SID_A, '--bg', '--', `/cd ${FOLDER}`], sub]], 'one /cd, run in the session\'s own folder');
    assert.deepEqual(w.removals(), [['rm', JOB_B]], 'the job /cd created is dropped: a saved session stays saved');
    assert.deepEqual(w.state.opened, [`vscode://anthropic.claude-code/open?session=${SID_A}`]);
    assert.deepEqual(w.messages('error'), []);
  } finally {
    fs.rmdirSync(sub);
    w.cleanup();
  }
});

test('LC-C07 without the Claude Code extension a session of this folder opens in the Familiar panel: no terminal, no chat panel', async () => {
  const w = openWindow({ claudeInstalled: false, output: (args) => (args[0] === '--resume' ? 'claude attach cafe0123' : '') });
  try {
    await w.command('familiar.open', { session: savedRow(FOLDER) });
    assert.equal(w.state.panels.length, 1);
    assert.equal(w.state.panels[0].viewType, 'familiar.panel');
    assert.deepEqual(w.state.terminals, []);
    assert.deepEqual(w.state.opened, []);
  } finally {
    w.cleanup();
  }
});

// ---------- W. Two windows, overlapping and unrelated folders ----------

test('LC-W01 bullets and menus for one folder seen from this window: same folder, subfolder, parent folder, unrelated folder', async () => {
  const w = openWindow();
  try {
    const unrelated = path.join(w.run.scratch, 'elsewhere');
    w.rows.push(
      bgRow({ id: 'a1a1a1a1', sessionId: SID_A, name: 'same', cwd: FOLDER, state: 'working' }),
      bgRow({ id: 'b2b2b2b2', sessionId: SID_B, name: 'sub', cwd: path.join(FOLDER, 'sub'), state: 'working' }),
      bgRow({ id: 'c3c3c3c3', sessionId: SID_C, name: 'parent', cwd: path.dirname(FOLDER), state: 'working' }),
      bgRow({ id: 'd4d4d4d4', sessionId: SID_D, name: 'unrelated', cwd: unrelated, state: 'working' }),
    );
    await w.refresh();
    await waitFor(async () => (await sessionsOf(w.view('background'))).length === 4, 'four rows');
    const by = Object.fromEntries((await sessionsOf(w.view('background'))).map((i) => [i.label, i]));
    // A working row draws the own amber ring (media/working-*.svg) whatever the folder; no folder colour (purple, orange) replaces it.
    const colour = (name) => path.basename(by[name].iconPath.dark.path) === 'working-dark.svg' && path.basename(by[name].iconPath.light.path) === 'working-light.svg' ? 'charts.blue' : 'other';
    assert.equal(colour('same'), 'charts.blue');
    assert.equal(colour('sub'), 'charts.blue', 'inside this window\'s folder: its state colour, not a warning colour');
    assert.equal(colour('parent'), 'charts.blue', 'Background shows the state colour, not the purple of a parent folder');
    assert.equal(colour('unrelated'), 'charts.blue', 'Background shows the state colour, not the orange of an unrelated folder');
    assert.equal(by.same.contextValue.endsWith('.elsewhere'), false, 'the chat panel resumes it');
    for (const name of ['sub', 'parent', 'unrelated']) assert.equal(by[name].contextValue.endsWith('.elsewhere'), true, `${name}: Move to This Folder applies`);
  } finally {
    w.cleanup();
  }
});

test('LC-W02 Archived shows the state colour whatever the folder (a ring, as no process runs)', async () => {
  const w = openWindow();
  try {
    const unrelated = path.join(w.run.scratch, 'elsewhere');
    const old = (Date.now() - 20 * DAY_MS) / 1000;
    const done = (id, sessionId, name, cwd) => bgRow({ id, sessionId, name, cwd, state: 'done', pid: undefined });
    w.rows.push(done('a1a1a1a1', SID_A, 'same', FOLDER), done('c3c3c3c3', SID_C, 'parent', path.dirname(FOLDER)), done('d4d4d4d4', SID_D, 'unrelated', unrelated));
    for (const [cwd, id] of [[FOLDER, SID_A], [path.dirname(FOLDER), SID_C], [unrelated, SID_D]]) fs.utimesSync(w.transcript(cwd, id), old, old);
    await w.refresh();
    await waitFor(async () => (await sessionsOf(w.view('archived'))).length === 3, 'three archived rows');
    for (const item of await sessionsOf(w.view('archived'))) {
      assert.deepEqual([item.iconPath.id, item.iconPath.color.id], ['circle-outline', 'charts.green'], item.label);
    }
  } finally {
    w.cleanup();
  }
});

// ---------- E. VS Code restarts or reloads ----------

/** Window state after a reload: four chats were open before, and `rows` is what Claude Code lists after it. */
function reloaded(settings = {}) {
  const seen = (sessionId, name, status = 'idle') => ({ sessionId, name, cwd: FOLDER, status, pid: 1234 });
  const rows = [panelRow({ sessionId: SID_B, name: 'Still open' }), bgRow({ id: JOB_B, sessionId: SID_C, name: 'Already in Background', state: 'working' })];
  const workspaceState = {
    [PANEL_SEEN_KEY]: {
      [SID_A]: seen(SID_A, 'Closed before the reload'),
      [SID_B]: seen(SID_B, 'Still open'),
      [SID_C]: seen(SID_C, 'Already in Background'),
      [SID_D]: seen(SID_D, 'Never had a message'),
    },
  };
  COMPRESSED.set(12000, 100);
  const w = openWindow({ rows, settings, workspaceState });
  const recovered = () => waitFor(() => Object.keys(w.run.context.workspaceState.get(PANEL_SEEN_KEY) || {}).join() === SID_B, 'the recovery to finish');
  w.transcript(FOLDER, SID_A);
  w.transcript(FOLDER, SID_B);
  w.transcript(FOLDER, SID_C);
  return { w, recovered };
}

test('LC-E01 after a reload only a chat that is now nowhere moves to Background; open, already-background and empty chats are left alone', async () => {
  const { w, recovered } = reloaded();
  try {
    await recovered();
    await w.idle();
    assert.deepEqual(w.starts().map((c) => c.args), [['--resume', SID_A, '--bg', '--name=Closed before the reload']]);
  } finally {
    COMPRESSED.delete(12000);
    w.cleanup();
  }
});

test('LC-E01b a process query that failed does not replace the remembered open chats: the set stays for the next reload (R2-2)', async () => {
  const { host } = require('../../src/core');
  const original = host.ProcessTable.prototype.snapshot;
  // The process query times out: no row carries a panel mark, which says nothing about the chats that are open.
  host.ProcessTable.prototype.snapshot = async function snapshot(pids, options) {
    if (options && options.fresh) return original.call(this, pids, options);
    throw Object.assign(new Error('timed out after 10000 ms'), { code: 'ETIMEDOUT' });
  };
  const { w } = reloaded();
  try {
    w.rows.splice(0, w.rows.length, { kind: 'interactive', sessionId: SID_B, cwd: FOLDER, name: 'Still open', pid: DEAD_PID, status: 'idle' });
    await w.listed('projects').catch(() => undefined);
    await waitFor(() => w.agentCalls() >= 2, 'the recovery listing');
    await w.idle();
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.deepEqual(Object.keys(w.run.context.workspaceState.get(PANEL_SEEN_KEY) || {}).sort(), [SID_A, SID_B, SID_C, SID_D].sort(), 'the remembered set is untouched');
  } finally {
    host.ProcessTable.prototype.snapshot = original;
    COMPRESSED.delete(12000);
    w.cleanup();
  }
});

test('LC-E02 after a reload nothing moves to Background when familiar.keepOnClose is off', async () => {
  const { w, recovered } = reloaded({ 'familiar.keepOnClose': false });
  try {
    await recovered();
    await w.idle();
    assert.deepEqual(w.starts(), [], 'the user turned "continue in Background when a chat closes" off');
  } finally {
    COMPRESSED.delete(12000);
    w.cleanup();
  }
});

test('LC-E03 the first listing after a start announces nothing; a session that starts waiting later is announced once', async () => {
  const w = openWindow({ rows: [bgRow({ id: 'a1a1a1a1', sessionId: SID_A, name: 'Waiting at start', state: 'blocked', status: 'waiting' })] });
  try {
    await w.listed();
    const announced = () => w.state.messages.filter((m) => /needs input/.test(m.message));
    assert.deepEqual(announced(), [], 'already waiting when VS Code started');
    w.rows.push(bgRow({ id: 'b2b2b2b2', sessionId: SID_B, name: 'Starts waiting', state: 'blocked', status: 'waiting' }));
    await w.refresh();
    await waitFor(() => announced().length === 1, 'the notice');
    assert.match(announced()[0].message, /"Starts waiting" needs input/);
    assert.deepEqual(announced()[0].items, ['Open']);
    await w.refresh();
    await w.refresh();
    assert.equal(announced().length, 1, 'not repeated');
  } finally {
    w.cleanup();
  }
});

// ---------- F. Stopped and duplicate background jobs ----------

test('LC-F01 two running jobs of one conversation are both listed, with ids that are unique in the tree', async () => {
  const w = openWindow({ rows: [bgRow({ id: JOB_ID, pid: DEAD_PID, state: 'working' }), bgRow({ id: JOB_B, pid: DEAD_PID - 1, state: 'working' })] });
  try {
    await w.listed();
    await waitFor(async () => (await sessionsOf(w.view('background'))).length === 2, 'both rows');
    const ids = (await sessionsOf(w.view('background'))).map((i) => i.id);
    assert.equal(new Set(ids).size, ids.length, `tree item ids must be unique across the view: ${ids.join(', ')}`);
  } finally {
    w.cleanup();
  }
});

// ---------- G. Empty chats ----------

test('LC-G01 Background hides a row that has no transcript and no process, and keeps one that has a transcript or a process', async () => {
  const w = openWindow({ rows: [
    bgRow({ id: 'a1a1a1a1', sessionId: SID_A, name: 'Empty', pid: undefined }),
    bgRow({ id: 'b2b2b2b2', sessionId: SID_B, name: 'Starting', state: 'working' }),
    bgRow({ id: 'c3c3c3c3', sessionId: SID_C, name: 'Real', pid: undefined }),
  ] });
  try {
    w.transcript(FOLDER, SID_C);
    await w.refresh();
    await waitFor(async () => (await sessionsOf(w.view('background'))).length >= 2, 'the listed rows');
    const names = (await sessionsOf(w.view('background'))).map((i) => i.label).sort();
    assert.deepEqual(names, ['Real', 'Starting']);
  } finally {
    w.cleanup();
  }
});

test('LC-G02 opening an empty chat explains that nothing can be opened and removes its row only when the user says so', async () => {
  const w = openWindow();
  try {
    const empty = bgRow({ pid: undefined, empty: true });
    await w.command('familiar.open', { session: empty });
    assert.match(w.state.messages.find((m) => m.level === 'info').message, /is an empty chat/);
    assert.deepEqual(w.removals(), [], 'dismissed');
    w.state.answers.push('Remove');
    await w.command('familiar.open', { session: empty });
    assert.deepEqual(w.removals(), [['rm', JOB_ID]]);
    assert.deepEqual(w.state.opened.concat(w.stops()), []);
  } finally {
    w.cleanup();
  }
});

// ---------- H. Archive ----------

test('LC-H01 familiar.archiveAfterDays decides what Archived holds: 14 (default), 30 and 0 (never)', async () => {
  const base = Date.now();
  const rows = [
    bgRow({ id: 'a1a1a1a1', sessionId: SID_A, name: 'fresh', pid: undefined }),
    bgRow({ id: 'b2b2b2b2', sessionId: SID_B, name: 'twenty days', pid: undefined }),
    bgRow({ id: 'c3c3c3c3', sessionId: SID_C, name: 'forty days', pid: undefined }),
    bgRow({ id: 'd4d4d4d4', sessionId: SID_D, name: 'sixty days but running', pid: DEAD_PID, state: 'working' }),
  ];
  const ages = { [SID_A]: 1, [SID_B]: 20, [SID_C]: 40, [SID_D]: 60 };
  const cases = [[{}, ['forty days', 'twenty days']], [{ 'familiar.archiveAfterDays': 30 }, ['forty days']], [{ 'familiar.archiveAfterDays': 0 }, []]];
  for (const [settings, archived] of cases) {
    const w = openWindow({ rows: rows.map((r) => ({ ...r })), settings });
    try {
      for (const [id, days] of Object.entries(ages)) {
        const file = w.transcript(FOLDER, id);
        fs.utimesSync(file, (base - days * DAY_MS) / 1000, (base - days * DAY_MS) / 1000);
      }
      await w.refresh();
      await waitFor(async () => (await sessionsOf(w.view('background'))).length + (await sessionsOf(w.view('archived'))).length === 4, 'all four rows');
      const names = async (view) => (await sessionsOf(w.view(view))).map((i) => i.label).sort();
      assert.deepEqual(await names('archived'), archived, JSON.stringify(settings));
      assert.equal((await names('background')).includes('sixty days but running'), true, 'a running session is never archived by age');
    } finally {
      w.cleanup();
    }
  }
});

test('LC-H02 An old idle session is archived after the next refresh; Archive and Unarchive take effect when the command returns, and Unarchive keeps a session out of the archive for another full period', async () => {
  const w = openWindow({ rows: [bgRow({ pid: undefined })] });
  try {
    const file = w.transcript(FOLDER, SID_A);
    const old = (Date.now() - 40 * DAY_MS) / 1000;
    fs.utimesSync(file, old, old);
    await w.refresh();
    // A refresh returns once its poll is requested, not finished: the archive is read once the poll has been processed.
    await waitFor(async () => (await sessionsOf(w.view('archived'))).length === 1, 'the auto-archived row');
    assert.deepEqual(await sessionsOf(w.view('background')), []);
    const archivedRow = (await sessionsOf(w.view('archived')))[0];
    await w.command('familiar.unarchive', archivedRow);
    assert.equal((await sessionsOf(w.view('background'))).length, 1, 'back in Background when the command returns');
    assert.deepEqual(await sessionsOf(w.view('archived')), [], 'not archived again straight away');
    const back = (await sessionsOf(w.view('background')))[0];
    await w.command('familiar.archive', back);
    assert.equal((await sessionsOf(w.view('archived'))).length, 1, 'archived by hand when the command returns');
    assert.deepEqual(await sessionsOf(w.view('background')), []);
  } finally {
    w.cleanup();
  }
});

// ---------- I. Move to This Folder ----------

test('LC-I01 Move to This Window\'s Folder reports a /cd that Claude Code refuses, and changes nothing else', async () => {
  const output = (args) => {
    if (args[0] === '--resume') throw new Error('/cd failed: the target already has this session');
    return '';
  };
  const w = openWindow({ output });
  try {
    const other = path.join(w.run.scratch, 'other-project');
    fs.mkdirSync(other, { recursive: true });
    await w.command('familiar.moveHere', { session: savedRow(other) });
    assert.match(w.messages('error')[0].message, /Could not move "Saved title".*already has this session/);
    assert.deepEqual(w.removals().concat(w.state.opened, w.stops()), [], 'no row removed, no panel, nothing stopped');
  } finally {
    w.cleanup();
  }
});

test('LC-I02 Move to This Window\'s Folder refuses while the session is open in a chat panel of another window, and moves nothing', async () => {
  const w = openWindow();
  try {
    const other = path.join(w.run.scratch, 'other-project');
    fs.mkdirSync(other, { recursive: true });
    w.rows.push(panelRow({ cwd: other, inPanel: undefined, inOtherWindow: true }));
    const original = w.transcript(other, SID_A);
    await w.command('familiar.moveHere', { session: savedRow(other) });
    assert.match(w.messages('warning')[0].message, /is open in a chat panel of another window. Close it there first/);
    assert.equal(fs.existsSync(original), true);
    assert.equal(fs.existsSync(path.join(w.run.configDir, 'projects', encode(FOLDER))), false, 'no copy was made');
  } finally {
    w.cleanup();
  }
});

// ---------- J. Folder groups (what a batch action or a drop would act on) ----------

test('LC-J01 a folder group hands exactly the sessions it shows to the commands that act on it, and no session sits in two groups', async () => {
  const w = openWindow();
  try {
    const projectA = path.join(w.run.scratch, 'proj-a');
    fs.mkdirSync(path.join(projectA, '.git'), { recursive: true });
    w.rows.push(
      bgRow({ id: 'a1a1a1a1', sessionId: SID_A, name: 'here', cwd: FOLDER, pid: undefined }),
      bgRow({ id: 'b2b2b2b2', sessionId: SID_B, name: 'in a', cwd: projectA, pid: undefined }),
      bgRow({ id: 'c3c3c3c3', sessionId: SID_C, name: 'in a too', cwd: path.join(projectA, 'pkg'), pid: undefined }),
      bgRow({ id: 'd4d4d4d4', sessionId: SID_D, name: 'archived in a', cwd: projectA, pid: undefined }),
    );
    for (const row of w.rows) w.transcript(row.cwd, row.sessionId);
    await w.run.context.globalState.update(`familiar.archived.${SID_D}`, Date.now());
    await w.refresh();
    await waitFor(async () => (await sessionsOf(w.view('background'))).length === 3, 'three background rows');
    const seen = new Set();
    for (const [name, expected] of [['background', ['here', 'in a', 'in a too']], ['archived', ['archived in a']]]) {
      const shown = [];
      const top = await w.view(name).getChildren();
      // This window's folder is the only one open: its sessions are top-level rows (no node) that name it as their group root.
      for (const row of top.filter((n) => n.session)) {
        assert.equal(row.groupRoot, FOLDER, `${name}: a top-level row belongs to this window's folder`);
        assert.equal(seen.has(`${name}:${row.session.sessionId}`), false, 'one group per session');
        seen.add(`${name}:${row.session.sessionId}`);
        shown.push(row.session.name);
      }
      assert.deepEqual(top.map((n) => Boolean(n.session)), top.map((n) => Boolean(n.session)).sort((a, b) => b - a), `${name}: this project's rows come before the folder nodes`);
      for (const node of top.filter((n) => !n.session)) {
        const children = (await node.children()).map((i) => i.session);
        assert.deepEqual(node.folder.sessions.map((s) => s.sessionId).sort(), children.map((s) => s.sessionId).sort(), `${name}: ${node.label}`);
        for (const s of children) {
          assert.equal(seen.has(`${name}:${s.sessionId}`), false, 'one group per session');
          seen.add(`${name}:${s.sessionId}`);
          shown.push(s.name);
        }
      }
      assert.deepEqual(shown.sort(), expected.sort(), name);
    }
  } finally {
    w.cleanup();
  }
});
