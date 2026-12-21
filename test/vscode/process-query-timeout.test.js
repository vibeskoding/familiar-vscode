'use strict';
// L-1 (security review of the release candidate): when the process query fails (on Windows, the 10 s PowerShell query times out),
// no listed row says "open in a chat panel", which must not be read as "open in no panel". The two checks that act on that
// (the tab hand-off and the Remove from Background deadline) do nothing, and the next listing that can be read acts normally.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { FakeTabInputWebview } = require('./fake-vscode');
const { activateExtension, ensureJobStates, waitFor } = require('./harness');
const { window, job, FOLDER, DEAD_PID } = require('./folders-fixture');

const SESSION_ID = '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
const AGENTS = 'agents --json --all';
const CHAT_TAB = 'claudeVSCodePanel';
const WINDOW_MS = 1500;
const AFTER_MS = WINDOW_MS + 1000;
const SETTLE_MS = 200;
const TIMEOUT_TEXT = 'timed out after 10000 ms';

/**
 * Make the process table's query fail with the timeout of the Windows query while `state.failing` is true (the window's own
 * start-key read, `fresh`, still works). Call before the window is activated; `restore()` puts the table back.
 */
function queryTimeout() {
  const { host } = require('../../src/core');
  const original = host.ProcessTable.prototype.snapshot;
  const state = { failing: true };
  host.ProcessTable.prototype.snapshot = async function snapshot(pids, options) {
    if (state.failing && !(options && options.fresh)) throw Object.assign(new Error(TIMEOUT_TEXT), { code: 'ETIMEDOUT' });
    return original.call(this, pids, options);
  };
  return { state, restore: () => { host.ProcessTable.prototype.snapshot = original; } };
}

/** `host.run` answering the agents listing with `rows()` and recording every other call. */
function stubRun(rows) {
  const { host } = require('../../src/core');
  const original = host.run;
  const calls = [];
  const state = { listFails: false };
  host.run = async (file, args) => {
    calls.push(args);
    if (args.join(' ') === AGENTS && state.listFails) throw Object.assign(new Error('claude agents failed'), { code: 'ETIMEDOUT' });
    if (args.join(' ') === AGENTS) ensureJobStates(rows());
    return args.join(' ') === AGENTS ? JSON.stringify(rows()) : '';
  };
  return { state, stops: () => calls.filter((a) => a[0] === 'stop'), restore: () => { host.run = original; } };
}

const idleJob = () => ({ kind: 'background', id: 'ab12cd34', sessionId: SESSION_ID, cwd: path.join(__dirname), name: 'Same title', pid: DEAD_PID, status: 'waiting' });

test('a tab opened with the title of a Background session while the process query times out: nothing is stopped or closed; the next opened tab, with a readable table, hands over', async () => {
  const query = queryTimeout();
  const stub = stubRun(() => [idleJob()]);
  const other = { label: 'Same title', input: new FakeTabInputWebview(CHAT_TAB) };
  const run = activateExtension({ settings: { 'familiar.claudePath': process.execPath }, folders: [__dirname], claudeInstalled: true, tabGroups: [{ viewColumn: 1, tabs: [other] }] });
  try {
    await delay(SETTLE_MS);
    const opened = { label: 'Same title', input: new FakeTabInputWebview(CHAT_TAB) };
    run.fake.state.tabGroups[0].tabs.push(opened);
    run.fake.state.tabsChanged.fire({ opened: [opened], closed: [], changed: [] });
    await waitFor(() => run.fake.state.messages.some((m) => /could not read the process list/.test(m.message)), 'the notice that nothing was done');
    assert.deepEqual(stub.stops(), [], 'no job stopped');
    assert.deepEqual(run.fake.state.closedTabs, [], 'no chat tab closed, neither the new one nor the other chat with the same title');
    query.state.failing = false;
    run.fake.state.tabsChanged.fire({ opened: [opened], closed: [], changed: [] });
    await waitFor(() => stub.stops().length === 1, 'the hand-off once the table can be read');
    assert.deepEqual(stub.stops(), [['stop', 'ab12cd34']]);
  } finally {
    query.restore();
    stub.restore();
    run.cleanup();
  }
});

test('Remove from Background: at the deadline a listing whose process query failed removes nothing and says so; a later removal with a readable table runs rm', async () => {
  const query = queryTimeout();
  const t = window({ restoreWindowMs: WINDOW_MS });
  const rm = () => t.stub.jobCalls().filter((c) => c[0] === 'rm');
  const firstRow = () => waitFor(async () => {
    const walk = async (items) => {
      for (const item of items) {
        if (item.session) return item;
        const found = typeof item.children === 'function' ? await walk(await item.children()) : undefined;
        if (found) return found;
      }
      return undefined;
    };
    return walk(await t.view('background').options.treeDataProvider.getChildren());
  }, 'the Background row');
  try {
    t.rows.push(job(1, { cwd: FOLDER, pid: DEAD_PID, state: 'working' }));
    await t.command('familiar.remove', await firstRow());
    await waitFor(() => t.run.fake.state.status.some((x) => /could not check "Chat 1" before removing it \(the process list could not be read\), so it stays in Background/.test(x)), 'the status text');
    await delay(AFTER_MS);
    assert.deepEqual(rm(), [], 'claude rm never ran');
    query.state.failing = false;
    await t.command('familiar.refresh');
    await t.command('familiar.remove', await firstRow());
    await waitFor(() => rm().length === 1, 'rm after the next successful listing');
    assert.deepEqual(rm(), [['rm', 'ab12cd01']]);
  } finally {
    query.restore();
    t.cleanup();
  }
});

test('a tab opened with the title of a Background session while `claude agents` itself fails: nothing is stopped or closed; the next opened tab, with a listing, hands over (L-5)', async () => {
  const stub = stubRun(() => [idleJob()]);
  const other = { label: 'Same title', input: new FakeTabInputWebview(CHAT_TAB) };
  const run = activateExtension({ settings: { 'familiar.claudePath': process.execPath }, folders: [__dirname], claudeInstalled: true, tabGroups: [{ viewColumn: 1, tabs: [other] }] });
  try {
    await delay(SETTLE_MS);
    stub.state.listFails = true;
    const opened = { label: 'Same title', input: new FakeTabInputWebview(CHAT_TAB) };
    run.fake.state.tabGroups[0].tabs.push(opened);
    run.fake.state.tabsChanged.fire({ opened: [opened], closed: [], changed: [] });
    await waitFor(() => run.fake.state.messages.some((m) => /could not list the sessions just now/.test(m.message)), 'the notice that nothing was done');
    assert.deepEqual(stub.stops(), [], 'no job stopped');
    assert.deepEqual(run.fake.state.closedTabs, [], 'no chat tab closed, neither the new one nor the other chat with the same title');
    stub.state.listFails = false;
    run.fake.state.tabsChanged.fire({ opened: [opened], closed: [], changed: [] });
    await waitFor(() => stub.stops().length === 1, 'the hand-off once the listing works');
  } finally {
    stub.restore();
    run.cleanup();
  }
});
