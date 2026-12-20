'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { MANIFEST } = require('./fake-vscode');
const { activateExtension, spyOnTimers, waitFor } = require('./harness');

const MISSING_TEXT = 'Claude Code CLI not found. Install Claude Code or set familiar.claudePath.';
const SETTLE_MS = 150;
const SECOND_MS = 1000;
// Longer than the 10 s timeout of a Windows process query, which the first heartbeat may wait for.
const HEARTBEAT_WAIT_MS = 15 * SECOND_MS;
const MAX_POLL_MS = 3600 * SECOND_MS;
const INDEX_DELAY_MS = 20000;
const commandIds = MANIFEST.contributes.commands.map((c) => c.command);

const errorsOf = (run) => run.fake.state.messages.filter((m) => m.level === 'error');
const rowsOf = (run, view) => run.fake.state.views[`familiar.${view}`].options.treeDataProvider.getChildren();

/** Delays (ms) of every timer armed while `body` runs the extension. */
async function withTimers(body) {
  const timers = spyOnTimers();
  const delays = [];
  const armed = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => { delays.push(ms); return armed(fn, ms, ...rest); };
  try {
    return await body(timers, delays);
  } finally {
    globalThis.setTimeout = armed;
    timers.restore();
  }
}

test('activate registers every contributed command', () => {
  const run = activateExtension();
  try {
    assert.deepEqual([...run.fake.state.registered.keys()].sort(), [...commandIds].sort());
    assert.equal(run.context.subscriptions.length > commandIds.length, true);
  } finally {
    run.cleanup();
  }
});

test('a missing claude CLI shows one error row per view and one notification, with both buttons', async () => {
  const run = activateExtension({ answers: ['Install Guide'] });
  try {
    await waitFor(() => errorsOf(run).length > 0, 'the missing-CLI notification');
    const [note] = errorsOf(run);
    assert.equal(note.message, MISSING_TEXT);
    assert.deepEqual(note.items, ['Open Settings', 'Install Guide']);
    const background = await waitFor(() => { const rows = rowsOf(run, 'background'); return rows[0] && rows[0].label === MISSING_TEXT && rows; }, 'the Background error row');
    assert.equal(background.length, 1, 'exactly one row');
    assert.equal(rowsOf(run, 'projects')[0].label, MISSING_TEXT);
    await waitFor(() => run.fake.state.opened.length > 0, 'the install guide to open');
    assert.deepEqual(run.fake.state.opened, ['https://code.claude.com/docs/en/setup']);
    await run.fake.vscode.commands.executeCommand('familiar.refresh');
    await delay(SETTLE_MS);
    assert.equal(errorsOf(run).length, 1, 'a second failure does not notify again');
  } finally {
    run.cleanup();
  }
});

test('a relative claudePath is never run: it is reported as a missing CLI', async () => {
  const run = activateExtension({ settings: { 'familiar.claudePath': 'claude' } });
  try {
    await waitFor(() => errorsOf(run).length > 0, 'the notification');
    assert.equal(errorsOf(run)[0].message, MISSING_TEXT);
  } finally {
    run.cleanup();
  }
});

test('a claudePath in workspace settings is never used: only the user-scope value counts', async () => {
  const run = activateExtension({ workspaceSettings: { 'familiar.claudePath': process.execPath } });
  try {
    await waitFor(() => errorsOf(run).length > 0, 'the notification');
    assert.equal(errorsOf(run)[0].message, MISSING_TEXT, 'the user-scope (missing) program was used, not the workspace one');
    assert.equal((await rowsOf(run, 'background'))[0].label, MISSING_TEXT);
  } finally {
    run.cleanup();
  }
});

test('disposing the subscriptions and deactivate() leave no timer armed', async () => {
  await withTimers(async (timers) => {
    const run = activateExtension();
    try {
      await waitFor(() => errorsOf(run).length > 0, 'the first poll to finish');
      await waitFor(() => timers.live.size > 0, 'the poll timer');
      assert.ok(timers.live.size >= 1, 'timers are armed while active (agents poll, recovery)');
      run.dispose();
      assert.equal(timers.live.size, 0, `still armed: ${timers.live.size}`);
    } finally {
      run.cleanup();
    }
  });
});

test('disposing while the first poll is in flight arms nothing afterwards', async () => {
  await withTimers(async (timers) => {
    const run = activateExtension();
    try {
      run.dispose();
      await delay(SETTLE_MS * 3);
      assert.equal(timers.live.size, 0, `armed after dispose: ${timers.live.size}`);
    } finally {
      run.cleanup();
    }
  });
});

test('dispose releases the provider emitters, views, terminals and the search box listeners', async () => {
  const run = activateExtension();
  try {
    await run.fake.vscode.commands.executeCommand('familiar.search');
    const [box] = run.fake.state.inputBoxes;
    assert.equal(box.shown, true);
    box.emitters.change.fire('deploy');
    assert.equal(box.emitters.change.listeners.size, 1);
    run.dispose();
    assert.equal(box.disposed, true);
    for (const e of Object.values(box.emitters)) assert.equal(e.listeners.size, 0, 'input box listeners removed');
    for (const view of Object.values(run.fake.state.views)) assert.equal(view.options.treeDataProvider.emitter.disposed, true);
    assert.equal(run.fake.state.registered.size, 0, 'commands unregistered');
  } finally {
    run.cleanup();
  }
});

test('the search debounce timer is cleared when the box hides', async () => {
  await withTimers(async (timers) => {
    const run = activateExtension();
    try {
      await run.fake.vscode.commands.executeCommand('familiar.search');
      const [box] = run.fake.state.inputBoxes;
      const before = timers.live.size;
      box.emitters.change.fire('a');
      box.emitters.change.fire('ab');
      assert.equal(timers.live.size, before + 1, 'a new keystroke replaces the pending debounce timer');
      box.hide();
      assert.equal(timers.live.size, before);
      assert.equal(box.disposed, true);
    } finally {
      run.cleanup();
    }
  });
});

test('poll intervals are clamped at runtime: hidden [10, 3600] s, bad values fall back', async () => {
  const cases = [
    [{ 'familiar.hiddenPollSeconds': 0 }, 10 * SECOND_MS],
    [{ 'familiar.hiddenPollSeconds': -5 }, 10 * SECOND_MS],
    [{ 'familiar.hiddenPollSeconds': 1e9 }, MAX_POLL_MS],
    [{ 'familiar.hiddenPollSeconds': 'x' }, 30 * SECOND_MS],
    [{ 'familiar.hiddenPollSeconds': 3600 }, MAX_POLL_MS],
    [{ 'familiar.hiddenPollSeconds': 3601 }, MAX_POLL_MS],
    [{ 'familiar.hiddenPollSeconds': 10 }, 10 * SECOND_MS],
  ];
  for (const [settings, expected] of cases) {
    await withTimers(async (timers, delays) => {
      const run = activateExtension({ settings: { 'familiar.claudePath': path.join(__dirname, 'no-such'), ...settings } });
      try {
        // The next poll is armed only after the first one has finished, and that includes the heartbeat's process query, which
        // a Windows runner can take up to its 10 s timeout to answer: bound each wait by that, not by the 5 s default.
        await waitFor(() => errorsOf(run).length > 0, 'the first poll', HEARTBEAT_WAIT_MS);
        await waitFor(() => delays.includes(expected), `a ${expected} ms timer for ${JSON.stringify(settings)} (saw ${delays})`, HEARTBEAT_WAIT_MS);
      } finally {
        run.cleanup();
      }
    });
  }
});

test('Restricted Mode: nothing that starts the CLI or a terminal runs, and each refusal explains itself', async () => {
  const run = activateExtension({ trusted: false, claudeInstalled: true, folders: [path.join(__dirname)] });
  try {
    const { commands } = run.fake.vscode;
    for (const id of ['familiar.newSession', 'familiar.newSessionIn', 'familiar.openAgentView', 'familiar.rename', 'familiar.respawn', 'familiar.logs']) {
      const before = run.fake.state.messages.length;
      await commands.executeCommand(id);
      const added = run.fake.state.messages.slice(before);
      assert.ok(added.some((m) => /Restricted Mode/.test(m.message)), `${id} explains Restricted Mode`);
    }
    assert.equal(run.fake.state.terminals.length, 0);
    assert.deepEqual(run.fake.state.opened, []);
  } finally {
    run.cleanup();
  }
});

test('granting trust re-enables the commands and picks up requests that waited', async () => {
  const run = activateExtension({ trusted: false, folders: [path.join(__dirname)] });
  try {
    const core = require('../../src/core');
    const file = path.join(run.scratch, 'global-storage', 'pending.json');
    const store = new core.pending.PendingStore(file);
    await store.add({ action: 'new', folder: path.join(__dirname) });
    run.fake.state.windowState.fire({ focused: true });
    await delay(SETTLE_MS);
    assert.equal((await store.read()).length, 1, 'ignored while untrusted');
    run.fake.state.trusted = true;
    run.fake.state.trustGranted.fire();
    await waitFor(async () => (await store.read()).length === 0, 'the request to be consumed');
    const before = run.fake.state.messages.length;
    await run.fake.vscode.commands.executeCommand('familiar.openAgentView');
    assert.ok(!run.fake.state.messages.slice(before).some((m) => /Restricted Mode/.test(m.message)));
  } finally {
    run.cleanup();
  }
});

test('Restore Deleted Session says so when the trash is empty', async () => {
  const run = activateExtension();
  try {
    await run.fake.vscode.commands.executeCommand('familiar.restoreDeleted');
    assert.ok(run.fake.state.messages.some((m) => m.message === 'No deleted session to restore.'));
  } finally {
    run.cleanup();
  }
});

test('hidden views run only the agents poll; a visible Projects view starts the project scan and the index prebuild', async () => {
  const { projects } = require('../../src/core');
  const original = projects.ProjectsSource.prototype.list;
  let scans = 0;
  projects.ProjectsSource.prototype.list = async function list() { scans += 1; return []; };
  try {
    await withTimers(async (_timers, delays) => {
      const run = activateExtension();
      try {
        await waitFor(() => errorsOf(run).length > 0, 'the first agents poll');
        await delay(SETTLE_MS);
        assert.equal(scans, 0, 'no project scan while nothing is visible');
        assert.equal(delays.includes(INDEX_DELAY_MS), false, 'no index prebuild while nothing is visible');
        const view = run.fake.state.views['familiar.projects'];
        view.visible = true;
        view.visibility.fire({ visible: true });
        await waitFor(() => scans === 1, 'the project scan');
        await waitFor(() => delays.includes(INDEX_DELAY_MS), 'the index prebuild timer');
        view.visible = false;
        view.visibility.fire({ visible: false });
        await delay(SETTLE_MS);
        assert.equal(scans, 1, 'hiding the view starts no further scan');
      } finally {
        run.cleanup();
      }
    });
  } finally {
    projects.ProjectsSource.prototype.list = original;
  }
});

test('hidden mode arms only the agents poll and the recovery timer: no heartbeat timer', async () => {
  await withTimers(async (timers, delays) => {
    const run = activateExtension();
    try {
      await waitFor(() => errorsOf(run).length > 0, 'the first agents poll');
      // The poll re-arms after its heartbeat, whose first process snapshot can take seconds on Windows (a PowerShell
      // query), so wait for the hidden poll itself instead of a fixed delay; then let anything else that would arm settle.
      await waitFor(() => delays.includes(30 * SECOND_MS), 'the hidden poll to be armed', HEARTBEAT_WAIT_MS);
      await delay(SETTLE_MS);
      assert.equal(timers.live.size, 2, `armed: ${[...delays]}`);
      assert.ok(delays.includes(30 * SECOND_MS), 'the hidden poll');
      assert.equal(delays.filter((ms) => ms < 10 * SECOND_MS).length, 0, 'nothing faster than the hidden poll');
    } finally {
      run.cleanup();
    }
  });
});
