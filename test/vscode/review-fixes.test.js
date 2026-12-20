'use strict';
// Fixes from the tech-lead review that live in the VS Code layer.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { createFake, installFake, FakeTabInputWebview, REPO } = require('./fake-vscode');
const { activateExtension, ensureJobStates, waitFor } = require('./harness');

const SESSION_ID = '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
const JOB_ID = 'ab12cd34';
const FOLDER = path.join(__dirname);
const DEAD_PID = 2147483646;
const AGENTS = 'agents --json --all';
const CHAT_TAB = 'claudeVSCodePanel';
const SETTLE_MS = 150;

const row = (over = {}) => ({
  kind: 'background', id: JOB_ID, sessionId: SESSION_ID, cwd: FOLDER, name: 'Other name', pid: DEAD_PID, status: 'waiting', ...over,
});

/** Replace `host.run` with a recorder that answers the agents listing with `listing()`. */
function stubRun(listing) {
  const { host } = require('../../src/core');
  const original = host.run;
  const calls = [];
  host.run = async (file, args) => {
    calls.push(args);
    if (args.join(' ') === AGENTS) ensureJobStates(listing());
    return args.join(' ') === AGENTS ? JSON.stringify(listing()) : '';
  };
  return { calls, stops: () => calls.filter((a) => a[0] === 'stop'), restore: () => { host.run = original; } };
}

/** Options for a window with one chat tab labelled `label`. */
function windowWith(label, extra = {}) {
  const tab = { label, input: new FakeTabInputWebview(CHAT_TAB) };
  const options = { settings: { 'familiar.claudePath': process.execPath }, folders: [FOLDER], claudeInstalled: true, tabGroups: [{ viewColumn: 1, tabs: [tab] }], ...extra };
  return { tab, options };
}

test('a changed tab with a known label is ignored; a renamed tab asks before stopping a running session', async () => {
  const stub = stubRun(() => [row(), row({ id: 'cd34ef56', sessionId: '1e8d2a3f-4b5c-4d6e-9f70-8b9c0d1e2f30', name: 'Renamed' })]);
  const { tab, options } = windowWith('Other name');
  const run = activateExtension(options);
  try {
    await waitFor(() => stub.calls.length > 0, 'the first listing');
    run.fake.state.tabsChanged.fire({ opened: [], closed: [], changed: [tab] });
    await delay(SETTLE_MS);
    assert.equal(run.fake.state.messages.some((m) => m.level === 'warning'), false, 'same label: focus or state change, not a candidate');
    assert.deepEqual(stub.stops(), []);
    tab.label = 'Renamed';
    run.fake.state.tabsChanged.fire({ opened: [], closed: [], changed: [tab] });
    await waitFor(() => run.fake.state.messages.some((m) => m.level === 'warning'), 'the confirmation');
    assert.deepEqual(stub.stops(), [], 'nothing is stopped before the user agrees');
    const ask = run.fake.state.messages.find((m) => m.level === 'warning');
    assert.match(ask.message, /"Renamed" is running in the background/);
    assert.deepEqual(ask.items, ['Open in Chat Panel']);
  } finally {
    stub.restore();
    run.cleanup();
  }
});

test('a newly opened tab for an idle background session still hands it over without asking', async () => {
  const stub = stubRun(() => [row()]);
  const { tab, options } = windowWith('Unrelated');
  const run = activateExtension(options);
  try {
    await waitFor(() => stub.calls.length > 0, 'the first listing');
    const opened = { label: 'Other name', input: new FakeTabInputWebview(CHAT_TAB) };
    run.fake.state.tabGroups[0].tabs.push(opened);
    run.fake.state.tabsChanged.fire({ opened: [opened], closed: [], changed: [] });
    await waitFor(() => stub.stops().length > 0, 'the hand-off');
    assert.deepEqual(stub.stops(), [['stop', JOB_ID]]);
    assert.equal(run.fake.state.messages.some((m) => m.level === 'warning'), false);
    assert.ok(tab);
    run.dispose();
  } finally {
    stub.restore();
    run.cleanup();
  }
});

test('rename is refused for a terminal session and for a chat in another window, with no CLI call', async () => {
  const stub = stubRun(() => []);
  const run = activateExtension({ settings: { 'familiar.claudePath': process.execPath }, input: 'New name' });
  try {
    const { commands } = run.fake.vscode;
    await commands.executeCommand('familiar.rename', { session: row({ kind: 'interactive', id: undefined, pid: 4242 }) });
    await commands.executeCommand('familiar.rename', { session: row({ kind: 'interactive', id: undefined, pid: 4242, inOtherWindow: true }) });
    const warnings = run.fake.state.messages.filter((m) => m.level === 'warning').map((m) => m.message);
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /running in a terminal; close it first/);
    assert.match(warnings[1], /chat panel of another window; rename it there/);
    assert.equal(stub.calls.filter((a) => !['agents', '--version'].includes(a[0])).length, 0);
    assert.equal(run.fake.state.messages.some((m) => /Rename failed/.test(m.message)), false);
  } finally {
    stub.restore();
    run.cleanup();
  }
});

test('Delete explains a planning failure instead of leaking an unhandled error', async () => {
  const fake = createFake();
  const hook = installFake(fake);
  const core = require(path.join(REPO, 'src', 'core'));
  const { Deletion } = require(path.join(REPO, 'src', 'vscode', 'deletion.js'));
  const original = core.trash.planDelete;
  try {
    const deletion = new Deletion({ agents: { list: async () => [] }, cwdFor: (s) => s.cwd, runClaude: async () => '', confirm: async () => true, refresh() {}, forget() {} });
    core.trash.planDelete = async () => { throw Object.assign(new Error('The path leaves the config folder'), { code: 'EOUTSIDE' }); };
    await deletion.run({ sessionId: SESSION_ID, cwd: FOLDER, title: 'T' });
    core.trash.planDelete = async () => { throw new Error('boom'); };
    await deletion.run({ sessionId: SESSION_ID, cwd: FOLDER, title: 'T' });
    const [first, second] = fake.state.messages.filter((m) => m.level === 'error').map((m) => m.message);
    assert.match(first, /^Cannot delete "T": the projects folder is a link that leads outside the Claude config folder\.$/);
    assert.equal(second, 'Cannot delete "T": boom');
  } finally {
    core.trash.planDelete = original;
    hook.uninstall();
  }
});

test('a new keystroke cancels the running search load', async () => {
  const fake = createFake();
  const hook = installFake(fake);
  const { Searching } = require(path.join(REPO, 'src', 'vscode', 'searching.js'));
  const { Lifecycle } = require(path.join(REPO, 'src', 'vscode', 'lifecycle.js'));
  const life = new Lifecycle();
  try {
    let isCancelled;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const index = { build: async (_list, _progress, cancelled) => { isCancelled = cancelled; await gate; }, messages: async () => [] };
    const provider = { changed() {}, results: [] };
    const searching = new Searching({
      life, data: { projects: [], sessions: [] }, provider, view: {}, index, setContext: async () => undefined, ensureProjects: async () => undefined, anyVisible: () => true,
    });
    const running = searching.run('deploy');
    await waitFor(() => isCancelled, 'the index build to start');
    assert.equal(isCancelled(), false);
    await searching.openBox();
    fake.state.inputBoxes[0].emitters.change.fire('deployx');
    assert.equal(isCancelled(), true, 'typing makes the running load stale at once, before the debounce fires');
    release();
    await running;
    assert.deepEqual(provider.results, [], 'the stale answer is dropped');
    searching.closeBox();
  } finally {
    life.dispose();
    hook.uninstall();
  }
});

test('the index prebuild stops when no view is visible and starts again on the next scan', async () => {
  const fake = createFake();
  const hook = installFake(fake);
  const { Searching } = require(path.join(REPO, 'src', 'vscode', 'searching.js'));
  const { Lifecycle } = require(path.join(REPO, 'src', 'vscode', 'lifecycle.js'));
  const life = new Lifecycle();
  try {
    let visible = true;
    const builds = [];
    const index = { build: async (_l, _p, cancelled) => { builds.push(cancelled); await delay(20); } };
    const searching = new Searching({
      life, data: { projects: [], sessions: [] }, provider: {}, view: {}, index, setContext: async () => undefined,
      ensureProjects: async () => undefined, anyVisible: () => visible, indexDelayMs: 5,
    });
    searching.prebuild();
    await waitFor(() => builds.length === 1, 'the first prebuild');
    assert.equal(builds[0](), false);
    visible = false;
    assert.equal(builds[0](), true, 'the build is told to stop once the views are hidden');
    await waitFor(() => !searching.indexStarted, 'the prebuild to count as unfinished');
    visible = true;
    searching.prebuild();
    await waitFor(() => builds.length === 2, 'the prebuild to resume');
    visible = false;
    searching.prebuild();
    await delay(SETTLE_MS);
    assert.equal(builds.length, 2, 'hidden: no new prebuild is armed to run');
  } finally {
    life.dispose();
    hook.uninstall();
  }
});

const fs = require('fs');

/** Replace the process table with fixed rows: a chat process 5001 whose parent 6001 is some other extension host. */
function stubTable() {
  const { host } = require('../../src/core');
  const original = host.ProcessTable.prototype.snapshot;
  host.ProcessTable.prototype.snapshot = async () => new Map([
    [process.pid, { pid: process.pid, ppid: 1, startKey: 'own-key', command: 'node' }],
    [5001, { pid: 5001, ppid: 6001, startKey: 'chat-key', command: 'claude' }],
    [6001, { pid: 6001, ppid: 1, startKey: 'host-key', command: 'node' }],
  ]);
  return { restore: () => { host.ProcessTable.prototype.snapshot = original; } };
}

const inChatPanel = async (run) => {
  const roots = await run.fake.state.views['familiar.projects'].options.treeDataProvider.getChildren();
  return roots.some((r) => r.label === 'Chat Panel');
};

test('this window writes a heartbeat for the others and removes it on dispose', async () => {
  const table = stubTable();
  const stub = stubRun(() => []);
  const run = activateExtension({ settings: { 'familiar.claudePath': process.execPath } });
  const file = path.join(run.scratch, 'global-storage', 'windows.json.d', `${process.pid}.json`);
  try {
    await waitFor(() => fs.existsSync(file), 'the heartbeat file');
    const beat = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(beat.pid, process.pid);
    assert.equal(beat.startKey, 'own-key');
    assert.equal(beat.intervalMs, 30000, 'the hidden poll interval, so the others keep this window alive for three of them');
    assert.ok(Math.abs(Date.now() - beat.at) < 10000);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    run.dispose();
    await waitFor(() => !fs.existsSync(file), 'the heartbeat file to go');
  } finally {
    stub.restore();
    table.restore();
    run.cleanup();
  }
});

test('a chat whose parent is another window\'s registered host shows as open in that window', async () => {
  const table = stubTable();
  const chat = { kind: 'interactive', pid: 5001, sessionId: SESSION_ID, cwd: FOLDER, name: 'Elsewhere' };
  const stub = stubRun(() => [chat]);
  const run = activateExtension({ settings: { 'familiar.claudePath': process.execPath }, folders: [FOLDER] });
  try {
    // A chat in a panel has a transcript; a panel process without one is not listed as a chat.
    ensureJobStates([{ ...chat, inOtherWindow: true }], { configDir: run.configDir, seen: new Set() });
    await waitFor(() => stub.calls.length > 0, 'the first listing');
    await delay(SETTLE_MS);
    assert.equal(await inChatPanel(run), false, 'an unregistered parent is just a terminal process');
    const dir = path.join(run.scratch, 'global-storage', 'windows.json.d');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '6001.json'), JSON.stringify({ pid: 6001, startKey: 'host-key', at: Date.now() }));
    await run.fake.vscode.commands.executeCommand('familiar.refresh');
    await waitFor(() => inChatPanel(run), 'the Chat Panel group');
    fs.writeFileSync(path.join(dir, '6001.json'), JSON.stringify({ pid: 6001, startKey: 'reused-pid', at: Date.now() }));
    await run.fake.vscode.commands.executeCommand('familiar.refresh');
    await waitFor(async () => !await inChatPanel(run), 'the group to go: a reused pid is not that window');
  } finally {
    stub.restore();
    table.restore();
    run.cleanup();
  }
});

test('chat-tab events within a second reuse the latest listing instead of taking another process snapshot', async () => {
  const stub = stubRun(() => [row({ name: 'Nobody' })]);
  const { options } = windowWith('Unrelated');
  const run = activateExtension(options);
  try {
    await waitFor(() => stub.calls.length > 0, 'the first listing');
    const listings = () => stub.calls.filter((a) => a.join(' ') === AGENTS).length;
    const before = listings();
    for (let i = 0; i < 3; i += 1) {
      const opened = { label: `Chat ${i}`, input: new FakeTabInputWebview(CHAT_TAB) };
      run.fake.state.tabsChanged.fire({ opened: [opened], closed: [], changed: [] });
    }
    await delay(SETTLE_MS);
    assert.equal(listings(), before, 'no new claude agents run, hence no new snapshot');
  } finally {
    stub.restore();
    run.cleanup();
  }
});
