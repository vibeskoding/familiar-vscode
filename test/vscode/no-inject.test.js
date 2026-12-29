'use strict';
// Owner rule (2026-12-22): Familiar never injects a prompt into a session. With familiar.officialPanel.enabled off (the default) none of the
// hand-off paths that carry text the user did not type may run: the pre-filled RESUME_PROMPT of the Claude Code panel URL, the CONTINUE_PROMPT
// of `claude --resume <id> --bg -- <prompt>`, and the actions that follow a chat tab closing, a reload, a move or a notification. Each path has
// a test below that fails when that text is sent; a source scan fails when a new place that could send text appears. Inside the Familiar
// panel only what the user typed or picked is sent. Synthetic data only; no real claude runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { handoffs, SESSION_ID } = require('./handoff-fixture');
const { window, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');
const { FakeTabInputWebview } = require('./fake-vscode');
const { waitFor } = require('./harness');
const { setup: panelSetup, DOCS, sid: panelSid } = require('./panel-fixture');
const { cleanup } = require('../core/helpers');

test.after(cleanup);

const SRC = path.resolve(__dirname, '..', '..', 'src');
const JOB_ID = 'ab12cd34';
const PANEL_SEEN_KEY = 'familiar.panelSeen';
const ANNOUNCEMENT = /Familiar \(VS Code extension\)/;
const REOPEN_GRACE_MS = 1500;
const RECOVER_DELAY_MS = 12000;
const COMPRESSED = new Map([[REOPEN_GRACE_MS, 40], [RECOVER_DELAY_MS, 100]]);
const realSetTimeout = globalThis.setTimeout;
test.before(() => {
  globalThis.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, COMPRESSED.has(ms) ? COMPRESSED.get(ms) : ms, ...rest);
});
test.after(() => {
  globalThis.setTimeout = realSetTimeout;
});

// ---------- the hand-off paths, direct, with the switch off ----------

/** A Handoff on the fake editor with the real defaults (switch off; keepOnClose, continueOnClose and autoHandoff on), recording every start, stop and URL. */
function offHandoff({ official = false } = {}) {
  const t = handoffs({ manifestDefaults: true });
  if (official) t.fake.state.userSettings['familiar.officialPanel.enabled'] = true;
  const calls = { stop: [], rm: [], terminals: [] };
  t.fake.state.folders = [t.session.cwd];
  t.fake.state.claudeInstalled = true;
  t.fake.state.answers.push('Stop and open in panel', 'Open in panel');
  const handoff = t.make({ deps: {
    stopJob: async (r) => { calls.stop.push(r.id); return true; },
    runJob: async (verb, id) => { calls[verb].push(id); },
    terminals: { open: (...args) => calls.terminals.push(args) },
    verifyTimeoutMs: 60,
  } });
  const row = (over = {}) => ({ kind: 'background', id: JOB_ID, sessionId: SESSION_ID, cwd: t.session.cwd, name: 'Chat', pid: 4242, status: 'busy', state: 'working', ...over });
  return { t, calls, handoff, row, opened: () => t.fake.state.opened };
}

/** Nothing started, stopped, removed, attached, opened or closed, and no question asked. */
function assertNothing(x) {
  assert.deepEqual(x.t.started, [], 'no claude call');
  assert.deepEqual(x.calls, { stop: [], rm: [], terminals: [] }, 'no stop, rm or terminal');
  assert.deepEqual(x.opened(), [], 'no URL for the Claude Code panel');
  assert.deepEqual(x.t.fake.state.closedTabs, [], 'no tab closed');
}

test('P1 RESUME_PROMPT: handToPanel on a working session sends no prompt, stops nothing and opens nothing while the switch is off', async () => {
  const x = offHandoff();
  try {
    const row = x.row();
    x.t.rows.push(row);
    await x.handoff.handToPanel(row);
    assertNothing(x);
  } finally {
    x.t.cleanup();
  }
});

test('P2 panel URL: panelOpen with a prompt opens nothing while the switch is off, and pre-fills it only while it is on', async () => {
  const off = offHandoff();
  try {
    assert.equal(await off.handoff.panelOpen(off.row(), 'Familiar (VS Code extension): continue'), false);
    assertNothing(off);
  } finally {
    off.t.cleanup();
  }
  const on = offHandoff({ official: true });
  try {
    const row = on.row({ status: 'idle', state: 'done' });
    on.t.rows.push(row);
    await on.handoff.panelOpen(row, 'Continue please');
    assert.equal(on.opened().length, 1, 'with the switch on the hand-off works as before');
    assert.equal(new URL(on.opened()[0]).searchParams.get('prompt'), 'Continue please');
  } finally {
    on.t.cleanup();
  }
});

test('P3 CONTINUE_PROMPT: toBackground of a working chat starts no background session, with or without a prompt, while the switch is off', async () => {
  const x = offHandoff();
  try {
    await x.handoff.toBackground({ ...x.row(), pid: undefined }, 'Chat', true);
    await x.handoff.toBackground({ ...x.row(), pid: undefined }, 'Chat', false);
    assertNothing(x);
  } finally {
    x.t.cleanup();
  }
});

test('P3b CONTINUE_PROMPT stays as before with the switch on: a working chat that closed continues with the prompt', async () => {
  const x = offHandoff({ official: true });
  try {
    await x.handoff.toBackground({ ...x.row(), pid: undefined }, 'Chat', true);
    assert.equal(x.t.started.length, 1);
    assert.equal(x.t.started[0][0], '--resume');
    assert.match(x.t.started[0].join(' '), ANNOUNCEMENT);
  } finally {
    x.t.cleanup();
  }
});

test('P4 Send to Background (command, keybinding or task) starts nothing while the switch is off', async () => {
  const x = offHandoff();
  try {
    await x.handoff.sendToBackground({ ...x.row(), inPanel: true, pid: undefined });
    assertNothing(x);
  } finally {
    x.t.cleanup();
  }
});

test('P5 Retry in Chat Panel opens no URL and starts nothing while the switch is off, for a background session and for a saved one', async () => {
  const x = offHandoff();
  try {
    const row = x.row();
    x.t.rows.push(row);
    await x.handoff.openInChatPanel(row);
    await x.handoff.openInChatPanel({ sessionId: SESSION_ID, cwd: x.t.session.cwd, name: 'Chat', kind: 'saved' });
    assertNothing(x);
  } finally {
    x.t.cleanup();
  }
});

// ---------- the paths through the whole extension, switch off ----------

/** A window with the real defaults: every start (anything but the listing and the version probe) is recorded. */
function offWindow(options = {}) {
  const t = window({ manifestDefaults: true, ...options });
  const started = () => t.stub.calls.filter((a) => a.join(' ') !== 'agents --json --all' && a[0] !== '--version');
  return Object.assign(t, { started });
}

test('P6 a Claude Code chat tab that closes while its session works, with keepOnClose and continueOnClose on, starts nothing', async () => {
  const t = offWindow();
  try {
    const other = t.dir('elsewhere');
    t.write(other, sid(1));
    t.rows.push(job(1, { cwd: other, name: 'Chat 1', state: 'working', status: 'busy' }));
    await t.command('familiar.refresh');
    await waitFor(() => t.stub.calls.length >= 1, 'the listing');
    const tab = { label: 'Chat 1', input: new FakeTabInputWebview('claudeVSCodePanel') };
    t.run.fake.state.tabGroups.push({ viewColumn: 1, tabs: [tab] });
    t.run.fake.state.tabsChanged.fire({ opened: [tab], closed: [], changed: [] });
    t.run.fake.state.tabGroups[0].tabs.length = 0;
    t.run.fake.state.tabsChanged.fire({ opened: [], closed: [tab], changed: [] });
    await new Promise((resolve) => realSetTimeout(resolve, 300));
    assert.deepEqual(t.started(), [], 'no --resume --bg with a prompt, no stop, no rm');
    assert.deepEqual(t.run.fake.state.opened, []);
    assert.equal(t.messages('info').length + t.messages('warning').length, 0, 'no question');
  } finally {
    t.cleanup();
  }
});

test('P7 a reload with old saved state of a working chat (familiar.panelSeen) starts nothing after the recovery delay', async () => {
  const seen = { [sid(1)]: { sessionId: sid(1), name: 'Chat 1', cwd: FOLDER, status: 'busy', pid: 1234 } };
  const t = offWindow({ workspaceState: { [PANEL_SEEN_KEY]: seen } });
  try {
    t.write(FOLDER, sid(1));
    await waitFor(() => t.stub.calls.filter((c) => c.join(' ') === 'agents --json --all').length >= 2, 'the recovery listing');
    await new Promise((resolve) => realSetTimeout(resolve, 400));
    assert.deepEqual(t.started(), [], 'the chat that is now nowhere is not continued in Background');
    assert.deepEqual(t.run.fake.state.opened, []);
  } finally {
    t.cleanup();
  }
});

test('P7b the same saved state with the switch on still moves the chat to Background (the hand-off works as before)', async () => {
  const seen = { [sid(1)]: { sessionId: sid(1), name: 'Chat 1', cwd: FOLDER, status: 'idle', pid: 1234 } };
  const t = window({ settings: { 'familiar.officialPanel.enabled': true }, manifestDefaults: true, workspaceState: { [PANEL_SEEN_KEY]: seen } });
  try {
    t.write(FOLDER, sid(1));
    await waitFor(() => t.stub.calls.some((c) => c[0] === '--resume'), 'the recovery start');
  } finally {
    t.cleanup();
  }
});

test('P8 a needs-input notification whose Open button is pressed opens only the Familiar panel: no URL, no start, no prompt', async () => {
  const t = offWindow({ answers: ['Open'] });
  try {
    const other = t.dir('elsewhere');
    t.write(other, sid(1));
    // The first listing announces nothing, and passes run one at a time: only when a second one starts has the first been handled.
    const listings = () => t.stub.calls.filter((a) => a[0] === 'agents').length;
    for (let pass = 1; pass <= 2; pass += 1) {
      await t.command('familiar.refresh');
      await waitFor(() => listings() >= pass, `listing ${pass}`);
    }
    t.rows.push(job(1, { cwd: other, state: 'blocked', status: 'waiting', pid: DEAD_PID, waitingFor: 'dialog open' }));
    await t.command('familiar.refresh');
    await waitFor(() => t.run.fake.state.panels.length === 1, 'the Familiar panel opened');
    assert.deepEqual(t.started(), []);
    assert.deepEqual(t.run.fake.state.opened, []);
    assert.deepEqual(t.run.fake.state.terminals, []);
  } finally {
    t.cleanup();
  }
});

test('P9 Move to This Project sends only its own /cd, opens no chat panel URL and offers no hand-off, while the switch is off', async () => {
  const t = offWindow();
  try {
    const elsewhere = t.dir('other-project');
    t.write(elsewhere, sid(1));
    t.panelAccepts();
    await t.command('familiar.moveHere', { session: { sessionId: sid(1), cwd: elsewhere, title: 'Fix the login bug' } });
    const withPrompt = t.stub.calls.filter((c) => c.includes('--'));
    assert.deepEqual(withPrompt, [['--resume', sid(1), '--bg', '--', `/cd ${FOLDER}`]], 'the move the user chose, and nothing else carries text');
    assert.deepEqual(t.run.fake.state.opened, []);
    for (const c of t.stub.calls) assert.doesNotMatch(c.join(' '), ANNOUNCEMENT);
  } finally {
    t.cleanup();
  }
});

test('P10 otherFolderOpen = move with an Open or Retry request sends no prompt and opens no URL while the switch is off', async () => {
  const t = offWindow({ settings: { 'familiar.otherFolderOpen': 'move' } });
  try {
    const elsewhere = t.dir('other-project');
    t.write(elsewhere, sid(1));
    t.panelAccepts();
    await t.command('familiar.openInChatPanel', { session: { sessionId: sid(1), cwd: elsewhere, title: 'Fix the login bug' } });
    await t.command('familiar.open', { session: { sessionId: sid(1), cwd: elsewhere, title: 'Fix the login bug' } });
    assert.deepEqual(t.run.fake.state.opened, []);
    assert.deepEqual(t.started().filter((c) => c.includes('--')), []);
  } finally {
    t.cleanup();
  }
});

// ---------- one place for every text a session can receive ----------

const read = (file) => fs.readFileSync(path.join(SRC, file), 'utf8');
const sources = (dir) => fs.readdirSync(path.join(SRC, dir)).filter((f) => f.endsWith('.js')).map((f) => `${dir}/${f}`);

test('S1 the announcement text exists only in handoff.js, and only that file builds the Claude Code panel URL with a prompt', () => {
  const all = [...sources('core'), ...sources('vscode')];
  assert.deepEqual(all.filter((f) => ANNOUNCEMENT.test(read(f))), ['vscode/handoff.js']);
  assert.deepEqual(all.filter((f) => /model\.panelUri\([^)]*,[^)]*,/.test(read(f))), ['vscode/handoff.js']);
  assert.match(read('vscode/handoff.js'), /model\.panelUri\(vscode\.env\.uriScheme, s\.sessionId, prompt\)/);
});

test('S2 the CLI is given text after `--` in only five places: the new-session and hand-off prompt builders, /rename, /cd and the name of a fork', () => {
  const counts = {};
  const gitCalls = [];
  // A `--` in an argument list given to git (`run(git, [...])`) separates git's own options from a path and never reaches the CLI: those lines
  // are listed apart and each must end its list with one path after the `--`.
  const GIT_CALL = /\brun\(git, \[/;
  for (const file of [...sources('core'), ...sources('vscode')]) {
    const lines = read(file).split('\n').filter((line) => line.includes("'--',"));
    for (const line of lines.filter((l) => GIT_CALL.test(l))) gitCalls.push([file, /'--', [A-Za-z_]+\]/.test(line)]);
    const n = lines.filter((l) => !GIT_CALL.test(l)).reduce((sum, l) => sum + l.match(/'--',/g).length, 0);
    if (n) counts[file] = n;
  }
  assert.deepEqual(counts, { 'core/fork-session.js': 1, 'core/model.js': 3, 'vscode/moving.js': 2 });
  assert.match(read('core/fork-session.js'), /return \['-p', '--resume', sessionId, '--fork-session', [^\n]*'--', `\/rename \$\{name\}`\];/, 'a fork names its own copy, never the original');
  assert.deepEqual(gitCalls, [['core/git-exclude.js', true]], 'git\'s own `--`, before one path, in the excludes check only');
});

test('S3 nothing passes a prompt to the background arguments except the continueOnClose path of toBackground, behind the switch', () => {
  const all = [...sources('core'), ...sources('vscode')];
  const callers = all.filter((f) => /(?:newSessionArgs|moveToBackgroundArgs|backgroundArgs)\([^)\n]*\bprompt\)/.test(read(f)) && f !== 'core/model.js');
  assert.deepEqual(callers, ['vscode/handoff.js']);
  const code = read('vscode/handoff.js');
  assert.equal((code.match(/runClaude\(backgroundArgs\([^)\n]*\bprompt\)/g) || []).length, 1);
  assert.match(code, /async toBackground\([^)]*\) \{\n\s*const \{[^}]*\} = this\.deps;\n\s*if \(!switches\.isOfficialPanelOn\(\)/);
  assert.match(code, /async panelOpen\([^)]*\) \{\n\s*if \(!switches\.isOfficialPanelOn\(\)/);
  assert.match(code, /async handToPanel\([^)]*\) \{\n\s*const \{[^}]*\} = this\.deps;\n\s*if \(!switches\.isOfficialPanelOn\(\)/);
});

// ---------- inside the Familiar panel ----------

/** An input channel that records every call: a send, an add-dir, a key, a stop. */
function recordingInput(state = 'working') {
  const calls = [];
  const note = (name) => async (...args) => { calls.push([name, ...args]); return { status: 'sent' }; };
  return {
    calls,
    available: true,
    tracking: false,
    agentRow: async () => ({ jobId: 'aa000001', cwd: DOCS, state, row: { id: 'aa000001', kind: 'background', pid: 7, state, status: state === 'working' ? 'busy' : 'idle', sessionId: panelSid(1), cwd: DOCS } }),
    records: async () => [],
    commands: async () => ({ names: new Set(['compact', 'model']), terminal: new Set() }),
    send: note('send'),
    stop: note('stop'),
    retry: note('retry'),
    pressMode: note('pressMode'),
    reveal: note('reveal'),
    rewind: note('rewind'),
    addDir: note('addDir'),
    poll: async () => undefined,
  };
}

test('F1 a Familiar panel tab closed while the session works and opened again sends nothing the user did not type', async () => {
  const input = recordingInput();
  const t = panelSetup({ input });
  try {
    const first = await t.open(1);
    await waitFor(() => first.got('composer.session').length > 0, 'the footer facts');
    first.dispose();
    await waitFor(() => first.disposed, 'the tab to close');
    const second = await t.open(1);
    await waitFor(() => second.got('composer.session').length > 0, 'the footer facts of the reopened tab');
    await new Promise((resolve) => realSetTimeout(resolve, 300));
    assert.deepEqual(input.calls, [], 'no message, command, key or stop was sent by closing or opening the tab');
    assert.deepEqual(t.fake.state.opened, [], 'and no Claude Code panel URL');
    assert.deepEqual(t.fake.state.terminals, []);
  } finally {
    t.cleanup();
  }
});

test('F2 a typed message, a menu command and an add-dir path are sent exactly as the user gave them, once each', async () => {
  const input = recordingInput('done');
  const t = panelSetup({ input });
  try {
    const panel = await t.open(1);
    await waitFor(() => panel.got('composer.session').length > 0, 'the footer facts');
    panel.send({ v: 1, type: 'composer.send', clientId: 'c1', text: 'check the totals', attachments: [] });
    await waitFor(() => input.calls.length === 1, 'the typed message');
    assert.deepEqual(input.calls, [['send', panelSid(1), 'check the totals', { clientId: 'c1' }]]);
    panel.send({ v: 1, type: 'composer.model', model: 'claude-haiku-5-5' });
    await waitFor(() => input.calls.length === 2, 'the model command');
    assert.deepEqual(input.calls[1].slice(0, 3), ['send', panelSid(1), '/model claude-haiku-5-5']);
    for (const call of input.calls) assert.doesNotMatch(JSON.stringify(call), ANNOUNCEMENT);
  } finally {
    t.cleanup();
  }
});

test('F3 no send, add-dir or command call of the Familiar panel passes a fixed announcement text', () => {
  const calls = [];
  for (const file of ['vscode/panel-composer.js', 'vscode/panel.js', 'vscode/panel-cards.js', 'vscode/panel-sessions.js']) {
    for (const m of read(file).matchAll(/(?:input\.send|input\.addDir|runCommand)\(([^\n]*)\)/g)) calls.push(`${file}: ${m[1].trim()}`);
  }
  assert.ok(calls.length > 0);
  for (const c of calls) assert.doesNotMatch(c, ANNOUNCEMENT, c);
});
