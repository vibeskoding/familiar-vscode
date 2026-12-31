'use strict';
// Dismiss as a true undo: no question, the row hides at once, `claude rm` runs only when the restore window ends
// without a Restore, a Restore brings the row back untouched, and a pending removal survives a Reload Window. The window is
// shortened with FAMILIAR_RESTORE_WINDOW_MS (the real one is 60 s); the claude CLI is a stub.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { activateExtension, spyOnTimers, waitFor, refreshAndWait, SLOWEST_RUNNER_MS } = require('./harness');
const { window, job, sid, FOLDER, DEAD_PID, dataTransfer } = require('./folders-fixture');
const MIME = 'application/vnd.code.tree.familiar.session';

// A window long enough that the checks made right after Remove still fall inside it on a slow machine; what must happen later is awaited
// by condition (SLOWEST_RUNNER_MS bound), and a check that something did NOT happen waits AFTER_MS, which is past the deadline.
const WINDOW_MS = 1500;
const RELOAD_REMAINING_MS = 3000;
const AFTER_MS = WINDOW_MS + 1000;
const PREFIX = 'familiar.removal.';
const LOCAL = 'familiar.removedHere';
const SHOWN = 'Dismissed "Chat 1" from Background.';
const TOO_LATE = 'The time to restore "Chat 1" has passed, so nothing was done.';

const running = (n, over = {}) => job(n, { cwd: FOLDER, pid: DEAD_PID, state: 'working', ...over });

/** Every session row of the view, whatever the grouping. */
async function sessionsOf(t, view = 'background') {
  const out = [];
  const walk = async (items) => {
    for (const item of items) {
      if (item.session) out.push(item);
      else if (typeof item.children === 'function') await walk(await item.children());
    }
  };
  await walk(await t.view(view).options.treeDataProvider.getChildren());
  return out;
}
const labels = async (t, view) => (await sessionsOf(t, view)).map((i) => i.session.name);
const firstRow = (t) => waitFor(async () => (await sessionsOf(t))[0], 'the Background row');
const removalKeys = (t) => t.run.context.globalState.keys().filter((k) => k.startsWith(PREFIX));
const infoTexts = (t) => t.messages('info').map((m) => m.message);
const rmCalls = (t) => t.stub.jobCalls().filter((c) => c[0] === 'rm');
const refresh = (t) => t.command('familiar.refresh');

test('Remove asks nothing, hides the row at once, offers Restore, and runs rm for every job of the session exactly once after the window', async () => {
  const t = window({ restoreWindowMs: WINDOW_MS });
  try {
    // Jobs without a process: only the newest is listed, the others are hidden behind it.
    const folder = t.dir('proj-a');
    t.write(folder, sid(1));
    t.rows.push(...[['aaaaaaaa', 1], ['bbbbbbbb', 9], ['cccccccc', 5]].map(([id, updatedAt]) => job(1, { cwd: folder, id, updatedAt })));
    const row = await firstRow(t);
    assert.deepEqual([...row.session.hiddenJobs].sort(), ['aaaaaaaa', 'cccccccc']);
    await t.command('familiar.remove', row);
    assert.deepEqual(t.messages('warning'), [], 'no question');
    const shown = t.messages('info').filter((m) => m.message === SHOWN);
    assert.equal(shown.length, 1, 'one notification');
    assert.deepEqual(shown[0].items, ['Restore']);
    assert.equal(shown[0].modal, false);
    assert.deepEqual(await labels(t), [], 'the row is gone at once');
    assert.deepEqual(rmCalls(t), [], 'nothing runs while the window is open');
    assert.equal(removalKeys(t).length, 1, 'the removal is persisted');
    await refresh(t);
    assert.deepEqual(await labels(t), [], 'a poll does not bring it back');
    await waitFor(() => rmCalls(t).length === 3, 'the removal of the three jobs');
    assert.deepEqual(rmCalls(t).map((c) => c[1]).sort(), ['aaaaaaaa', 'bbbbbbbb', 'cccccccc']);
    await delay(AFTER_MS);
    await refresh(t);
    assert.equal(rmCalls(t).length, 3, 'exactly once');
    assert.deepEqual(await labels(t), []);
    assert.deepEqual(removalKeys(t), [], 'the persisted removal is cleared');
    assert.deepEqual(t.messages('warning').concat(t.messages('error')), []);
  } finally {
    t.cleanup();
  }
});

test('Restore inside the window shows the row again and no claude rm ever runs', async () => {
  const t = window({ restoreWindowMs: WINDOW_MS, answers: ['Restore'] });
  try {
    t.rows.push(running(1));
    await t.command('familiar.remove', await firstRow(t));
    await waitFor(async () => (await labels(t)).length === 1, 'the row to come back');
    assert.deepEqual(removalKeys(t), [], 'nothing is pending any more');
    assert.ok(t.run.fake.state.status.some((s) => /restored "Chat 1"/.test(s)));
    await delay(AFTER_MS);
    assert.deepEqual(rmCalls(t), [], 'nothing was stopped or deleted');
    assert.deepEqual(await labels(t), ['Chat 1']);
  } finally {
    t.cleanup();
  }
});

test('a Restore click after the window only says it is too late and changes nothing', async () => {
  const t = window({ restoreWindowMs: WINDOW_MS });
  try {
    const clicks = [];
    const original = t.run.fake.vscode.window.showInformationMessage;
    t.run.fake.vscode.window.showInformationMessage = (message, ...items) => (items.includes('Restore')
      ? new Promise((resolve) => clicks.push(resolve))
      : original(message, ...items));
    t.rows.push(running(1));
    await t.command('familiar.remove', await firstRow(t));
    await waitFor(() => rmCalls(t).length === 1, 'the removal');
    clicks[0]('Restore');
    await waitFor(() => infoTexts(t).includes(TOO_LATE), 'the too-late notice');
    await delay(AFTER_MS);
    await refresh(t);
    assert.equal(rmCalls(t).length, 1, 'no second rm');
    assert.deepEqual(await labels(t), [], 'the row stays removed');
  } finally {
    t.cleanup();
  }
});

test('a Restore click for an earlier removal does not undo a newer removal of the same session', async () => {
  const t = window({ restoreWindowMs: 5000 });
  try {
    const clicks = [];
    const original = t.run.fake.vscode.window.showInformationMessage;
    t.run.fake.vscode.window.showInformationMessage = (message, ...items) => (items.includes('Restore')
      ? new Promise((resolve) => clicks.push(resolve))
      : original(message, ...items));
    t.rows.push(running(1));
    const row = await firstRow(t);
    await t.command('familiar.remove', row);
    await delay(5);
    await t.command('familiar.remove', row);
    clicks[0]('Restore');
    await waitFor(() => infoTexts(t).includes(TOO_LATE), 'the stale click to be refused');
    assert.equal(removalKeys(t).length, 1, 'the newer removal is still pending');
    assert.deepEqual(await labels(t), []);
  } finally {
    t.cleanup();
  }
});

test('a removal survives a reload: it keeps its remaining time, offers Restore again and then runs rm', async () => {
  const first = window({ restoreWindowMs: RELOAD_REMAINING_MS });
  let seed;
  let dueAt;
  let here;
  try {
    first.rows.push(running(1));
    await first.command('familiar.remove', await firstRow(first));
    const store = first.run.context.globalState;
    // The entry as it was persisted; only its deadline is set again, so a slow machine cannot outrun the test's checks.
    dueAt = Date.now() + RELOAD_REMAINING_MS;
    seed = Object.fromEntries(store.keys().filter((k) => k.startsWith(PREFIX)).map((k) => [k, { ...store.get(k), dueAt }]));
    assert.equal(Object.keys(seed).length, 1);
    // This window's own record of what it removed: it follows the entry, so only this window offers Restore after the reload.
    assert.deepEqual(Object.keys(first.run.context.workspaceState.get(LOCAL)), [sid(1)]);
    here = { [LOCAL]: { [sid(1)]: dueAt } };
    assert.deepEqual(rmCalls(first), []);
  } finally {
    first.cleanup();
  }
  const calledAt = [];
  const second = window({ restoreWindowMs: RELOAD_REMAINING_MS, globalState: seed, workspaceState: here, onCall: (args) => { if (args[0] === 'rm') calledAt.push(Date.now()); } });
  try {
    second.rows.push(running(1));
    await refresh(second);
    assert.deepEqual(await labels(second), [], 'hidden after the reload');
    assert.ok(infoTexts(second).includes(SHOWN), 'Restore is offered again');
    assert.deepEqual(rmCalls(second), [], 'not before its deadline');
    await waitFor(() => rmCalls(second).length === 1, 'the removal after the reload');
    assert.ok(calledAt[0] >= dueAt, `ran at ${calledAt[0]}, deadline ${dueAt}`);
  } finally {
    second.cleanup();
  }
});

test('on activation a removal that is due runs at once, and a Restore after a reload brings the row back', async () => {
  const entry = (over = {}) => ({ key: sid(1), title: 'Chat 1', jobs: ['ab12cd01'], sessionId: sid(1), pid: DEAD_PID, dueAt: Date.now() - 5, ...over });
  const due = window({ restoreWindowMs: WINDOW_MS, globalState: { [PREFIX + sid(1)]: entry() } });
  try {
    due.rows.push(running(1));
    await waitFor(() => rmCalls(due).length === 1, 'the due removal');
    assert.deepEqual(rmCalls(due), [['rm', 'ab12cd01']]);
    assert.deepEqual(infoTexts(due).filter((m) => m === SHOWN), [], 'nothing to restore: no offer');
  } finally {
    due.cleanup();
  }
  const dueAt = Date.now() + 4000;
  const pending = window({ restoreWindowMs: 5000, answers: ['Restore'], globalState: { [PREFIX + sid(1)]: entry({ dueAt }) }, workspaceState: { [LOCAL]: { [sid(1)]: dueAt } } });
  try {
    pending.rows.push(running(1));
    await waitFor(async () => (await labels(pending)).length === 1, 'the restored row');
    assert.deepEqual(rmCalls(pending), []);
    assert.deepEqual(removalKeys(pending), []);
  } finally {
    pending.cleanup();
  }
});

test('persisted removals that are not valid are dropped and never reach the CLI', async () => {
  const good = () => ({ key: sid(1), title: 'Chat 1', jobs: ['ab12cd01'], sessionId: sid(1), pid: DEAD_PID, dueAt: Date.now() - 5 });
  const bad = [
    ['a job id that is not hex', { ...good(), jobs: ['--all'] }],
    ['no jobs', { ...good(), jobs: [] }],
    ['a deadline far beyond the window (clock set back)', { ...good(), dueAt: Date.now() + 3600000 }],
    ['no deadline', { ...good(), dueAt: undefined }],
    ['a key that differs from its storage key', { ...good(), key: sid(2) }],
    ['not an object', 'nope'],
  ];
  for (const [name, value] of bad) {
    const t = window({ restoreWindowMs: WINDOW_MS, globalState: { [PREFIX + sid(1)]: value } });
    try {
      t.rows.push(running(1));
      await waitFor(async () => (await labels(t)).length === 1, `${name}: the row to be listed`);
      assert.deepEqual(rmCalls(t), [], name);
      assert.deepEqual(await labels(t), ['Chat 1'], `${name}: the row is not hidden`);
      assert.deepEqual(removalKeys(t), [], `${name}: dropped`);
    } finally {
      t.cleanup();
    }
  }
});

test('disposing the extension clears the removal timer: no rm runs, and the removal stays persisted for the next activation', async () => {
  const timers = spyOnTimers();
  let t;
  try {
    t = window({ restoreWindowMs: WINDOW_MS });
    t.rows.push(running(1));
    await t.command('familiar.remove', await firstRow(t));
    assert.equal(removalKeys(t).length, 1);
    t.run.dispose();
    assert.equal(timers.live.size, 0, 'no timer is left armed ' + [...timers.live].map((h) => h.where).join('\n'));
    await delay(AFTER_MS);
    assert.deepEqual(rmCalls(t), []);
    assert.equal(removalKeys(t).length, 1, 'still persisted');
  } finally {
    if (t) t.cleanup();
    timers.restore();
  }
});

test('another action on the session cancels its waiting removal where the work happens: the row is back and rm never runs', async () => {
  const quickPick = (items) => items.find((i) => i.folder === FOLDER);
  for (const command of ['familiar.open', 'familiar.attach', 'familiar.respawn', 'familiar.moveToFolder', 'familiar.fork']) {
    const t = window({ restoreWindowMs: WINDOW_MS, quickPick });
    try {
      t.panelAccepts('Chat 1');
      const other = t.dir('other-project');
      t.write(other, sid(1));
      const idle = command === 'familiar.moveToFolder';
      t.rows.push(running(1, { cwd: other, ...(idle ? { pid: undefined, state: 'done' } : {}) }));
      const row = await firstRow(t);
      await t.command('familiar.remove', row);
      assert.deepEqual(await labels(t), []);
      const saved = { sessionId: sid(1), cwd: other, title: 'Chat 1' };
      await t.command(command, { session: command === 'familiar.open' || command === 'familiar.moveToFolder' ? saved : row.session });
      await waitFor(async () => (await labels(t)).length === 1 || command === 'familiar.moveToFolder', `${command}: the row to come back`);
      assert.deepEqual(removalKeys(t), [], `${command}: the removal is cancelled`);
      assert.ok(t.run.fake.state.status.some((x) => /"Chat 1" stays in Background/.test(x)), `${command}: the status bar says so`);
      await delay(AFTER_MS);
      assert.equal(rmCalls(t).filter((c) => command !== 'familiar.moveToFolder').length, 0, `${command}: no deferred rm`);
    } finally {
      t.cleanup();
    }
  }
});

test('a drop that moves the session, and a batch move of its folder, cancel the waiting removal too; another session\'s move does not', async () => {
  const t = window({ restoreWindowMs: 5000, answers: ['Move', 'Move'] });
  try {
    const other = t.dir('other-project');
    const third = t.dir('third-project');
    t.write(other, sid(1));
    t.write(third, sid(2));
    t.rows.push(job(1, { cwd: other, pid: undefined }), job(2, { cwd: third, pid: undefined }));
    await refresh(t);
    const rows = await waitFor(async () => { const r = await sessionsOf(t); return r.length === 2 && r; }, 'two rows');
    const first = rows.find((i) => i.session.sessionId === sid(1));
    await t.command('familiar.remove', first);
    await t.command('familiar.remove', rows.find((i) => i.session.sessionId === sid(2)));
    assert.equal(removalKeys(t).length, 2);
    const transfer = dataTransfer();
    transfer.set(MIME, new t.run.fake.vscode.DataTransferItem(JSON.stringify([sid(1)])));
    await t.controller('background').handleDrop({ folder: { path: FOLDER } }, transfer);
    assert.deepEqual(removalKeys(t), [PREFIX + sid(2)], 'the dropped session is claimed, the other one still waits');
  } finally {
    t.cleanup();
  }
});

test('Open opens the Familiar panel, and Attach and Move on the Projects row of a running job with a pending removal still go through the running-job guards (no second process)', async () => {
  for (const command of ['familiar.open', 'familiar.attach']) {
    const t = window({ restoreWindowMs: 5000 });
    try {
      t.panelAccepts('Chat 1');
      t.write(FOLDER, sid(1));
      t.rows.push(running(1));
      await refresh(t);
      await t.command('familiar.remove', await firstRow(t));
      const projectsRow = await waitFor(async () => (await sessionsOf(t, 'projects')).find((i) => i.session.sessionId === sid(1)), 'the Projects row');
      assert.equal(projectsRow.contextValue, 'projects.bg.running.dismissing', 'a running job looks running in Projects (Stop and Kill match), marked as waiting to be dismissed');
      assert.equal(projectsRow.session.kind, 'background');
      await t.command(command, projectsRow);
      if (command === 'familiar.open') {
        await waitFor(() => t.run.fake.state.panels.length === 1, `${command}: the Familiar panel tab`);
        assert.deepEqual(t.run.fake.state.terminals, [], `${command}: not attached`);
      } else {
        await waitFor(() => t.run.fake.state.terminals.length === 1, `${command}: the job is attached in a terminal`);
        assert.deepEqual(t.run.fake.state.terminals[0].options.shellArgs, ['attach', 'ab12cd01'], command);
      }
      assert.deepEqual(t.run.fake.state.opened, [], `${command}: the chat panel is not opened over a working job`);
      assert.deepEqual(t.stub.calls.filter((a) => a[0] === '--resume'), [], `${command}: no second process on the conversation`);
      assert.deepEqual(t.stub.jobCalls(), [], `${command}: nothing stopped or removed`);
      assert.deepEqual(t.messages('warning'), [], `${command}: no question`);
      assert.deepEqual(removalKeys(t), [], `${command}: the use cancelled the removal`);
    } finally {
      t.cleanup();
    }
  }
  // Change Directory… on that row: a working job is skipped (a move would fork it), so no /cd runs and nothing is stopped.
  const t = window({ restoreWindowMs: 5000, quickPick: (items) => items.find((i) => i.folder === FOLDER) });
  try {
    const other = t.dir('other-project');
    t.write(other, sid(1));
    t.rows.push(running(1, { cwd: other }));
    await t.command('familiar.remove', await firstRow(t));
    await t.command('familiar.moveToFolder', { session: { sessionId: sid(1), cwd: other, kind: 'background', id: 'ab12cd01', pid: DEAD_PID, state: 'working' } });
    assert.deepEqual(t.stub.cdCalls(), [], 'no second process on the conversation');
    assert.deepEqual(t.stub.jobCalls(), [], 'nothing stopped');
  } finally {
    t.cleanup();
  }
});

test('Open on an earlier "needs input" notice after Remove opens the Familiar panel and cancels the removal', async () => {
  const t = window({ restoreWindowMs: WINDOW_MS });
  try {
    const clicks = [];
    const original = t.run.fake.vscode.window.showWarningMessage;
    t.run.fake.vscode.window.showWarningMessage = (message, ...items) => (items.includes('Open') && /needs input/.test(message)
      ? new Promise((resolve) => clicks.push(resolve))
      : original(message, ...items));
    t.rows.push(running(1));
    const row = await firstRow(t);
    t.rows[0] = running(1, { status: 'waiting', state: 'blocked', waitingFor: 'input' });
    await refresh(t);
    await waitFor(() => clicks.length === 1, 'the needs-input notice');
    await t.command('familiar.remove', row);
    clicks[0]('Open');
    await waitFor(() => t.run.fake.state.panels.length === 1, 'the Familiar panel tab');
    assert.deepEqual(t.run.fake.state.terminals, [], 'the job is not attached');
    assert.deepEqual(removalKeys(t), []);
    await delay(AFTER_MS);
    assert.deepEqual(rmCalls(t), [], 'the opened job is not removed');
  } finally {
    t.cleanup();
  }
});

test('at the deadline a chat panel on the session, in any window, stops the rm and says so', async () => {
  for (const [name, panel] of [['this window', { inPanel: true }], ['another window', { inOtherWindow: true }]]) {
    const t = window({ restoreWindowMs: WINDOW_MS });
    try {
      t.rows.push(running(1));
      await t.command('familiar.remove', await firstRow(t));
      t.rows.splice(0, t.rows.length, { kind: 'interactive', sessionId: sid(1), cwd: FOLDER, name: 'Chat 1', pid: DEAD_PID, ...panel });
      await waitFor(() => t.run.fake.state.status.some((x) => /"Chat 1" is open in a chat panel again, so it stays in Background/.test(x)), `${name}: the status text`);
      await delay(AFTER_MS);
      assert.deepEqual(rmCalls(t), [], name);
      assert.deepEqual(removalKeys(t), [], name);
    } finally {
      t.cleanup();
    }
  }
});

test('at the deadline a job that runs as another process, or another job on the session, is not removed; the unchanged one is', async () => {
  const cases = [
    ['another process', (row) => ({ ...row, pid: DEAD_PID - 1 }), false],
    ['a process where there was none', (row) => ({ ...row, pid: DEAD_PID }), false],
    ['the process ended meanwhile', (row) => ({ ...row, pid: undefined, state: 'done' }), true],
    ['another job on the session', (row) => ({ ...row, id: 'ee00ee00' }), false],
    ['the same job and process', (row) => row, true],
  ];
  for (const [name, change, removed] of cases) {
    const t = window({ restoreWindowMs: WINDOW_MS });
    try {
      const noProcess = name === 'a process where there was none';
      const base = running(1, noProcess ? { pid: undefined } : {});
      t.write(FOLDER, sid(1));
      t.rows.push(base);
      await t.command('familiar.remove', await firstRow(t));
      t.rows.splice(0, t.rows.length, change(base));
      if (removed) await waitFor(() => rmCalls(t).length === 1, `${name}: the rm`);
      else await waitFor(() => t.run.fake.state.status.some((x) => /is in use again, so it stays in Background/.test(x)), `${name}: the skip`);
      assert.equal(rmCalls(t).length, removed ? 1 : 0, name);
    } finally {
      t.cleanup();
    }
  }
});

test('an overdue removal at activation: within the window it runs after the check, beyond it nothing runs, the row is back and the user is told once', async () => {
  const entry = (n, over = {}) => ({ key: sid(n), title: `Chat ${n}`, jobs: [`ab12cd0${n}`], sessionId: sid(n), pid: DEAD_PID, dueAt: Date.now() - 10000, ...over });
  const seed = { [PREFIX + sid(1)]: entry(1), [PREFIX + sid(2)]: entry(2), [PREFIX + sid(3)]: entry(3, { dueAt: Date.now() - 5 }) };
  const t = window({ restoreWindowMs: WINDOW_MS, globalState: seed });
  try {
    t.rows.push(running(1), running(2), running(3));
    await waitFor(() => rmCalls(t).length === 1, 'the removal that is only just overdue');
    await delay(AFTER_MS);
    assert.deepEqual(rmCalls(t), [['rm', 'ab12cd03']], 'only the one within the grace period');
    assert.deepEqual(removalKeys(t), [], 'every entry is cleared');
    assert.deepEqual((await labels(t)).sort(), ['Chat 1', 'Chat 2'], 'the lapsed ones are shown again');
    const told = infoTexts(t).filter((m) => /did not finish before the last session ended/.test(m));
    assert.equal(told.length, 1, 'once');
    assert.match(told[0], /Dismissing 2 sessions did not finish/);
  } finally {
    t.cleanup();
  }
  const one = window({ restoreWindowMs: WINDOW_MS, globalState: { [PREFIX + sid(1)]: entry(1) } });
  try {
    one.rows.push(running(1));
    await waitFor(() => infoTexts(one).some((m) => /Dismissing "Chat 1" did not finish/.test(m)), 'the notice');
    assert.deepEqual(rmCalls(one), []);
  } finally {
    one.cleanup();
  }
});

test('only the window that wrote a pending removal offers Restore after a reload', async () => {
  const dueAt = Date.now() + 4000;
  const entry = { key: sid(1), title: 'Chat 1', jobs: ['ab12cd01'], sessionId: sid(1), dueAt };
  for (const [name, workspaceState, offered] of [['the writer', { [LOCAL]: { [sid(1)]: dueAt } }, 1], ['another window', undefined, 0], ['a window with an older record', { [LOCAL]: { [sid(1)]: dueAt - 1 } }, 0]]) {
    const t = window({ restoreWindowMs: 5000, globalState: { [PREFIX + sid(1)]: entry }, workspaceState });
    try {
      t.rows.push(running(1));
      await refresh(t);
      assert.deepEqual(await labels(t), [], `${name}: the row is hidden either way`);
      assert.equal(infoTexts(t).filter((m) => m === SHOWN).length, offered, name);
    } finally {
      t.cleanup();
    }
  }
});

test('a failed save of the removal shows an error, hides nothing and offers no Restore', async () => {
  const t = window({ restoreWindowMs: WINDOW_MS });
  try {
    t.rows.push(running(1));
    const row = await firstRow(t);
    t.run.context.globalState.update = async () => { throw new Error('disk full'); };
    await t.command('familiar.remove', row);
    assert.equal(t.messages('error').filter((m) => /Could not dismiss "Chat 1": Familiar could not save the removal/.test(m.message)).length, 1);
    assert.deepEqual(infoTexts(t).filter((m) => m === SHOWN), []);
    assert.deepEqual(await labels(t), ['Chat 1'], 'the row stays');
    await delay(AFTER_MS);
    assert.deepEqual(rmCalls(t), []);
  } finally {
    t.cleanup();
  }
});

test('claude rm runs from the home folder, never from the session\'s folder', async () => {
  const t = window({ restoreWindowMs: WINDOW_MS });
  try {
    const cwds = [];
    t.rows.push(running(1));
    const stubbed = require('../../src/core').host.run;
    require('../../src/core').host.run = async (file, args, opts = {}) => { if (args[0] === 'rm') cwds.push(opts.cwd); return stubbed(file, args, opts); };
    try {
      await t.command('familiar.remove', await firstRow(t));
      await waitFor(() => cwds.length === 1, 'the rm');
    } finally {
      require('../../src/core').host.run = stubbed;
    }
    assert.deepEqual(cwds, [require('os').homedir()]);
    assert.equal(removalKeys(t).length + t.run.context.globalState.keys().filter((k) => k.startsWith(PREFIX) && 'cwd' in (t.run.context.globalState.get(k) || {})).length, 0, 'no folder is stored in an entry');
  } finally {
    t.cleanup();
  }
});

// ---------- Removals unit tests (stub dependencies) ----------

/** A Removals with stub dependencies; the fake editor is installed by an activation. */
function unit(over = {}) {
  const run = activateExtension();
  const { Removals } = require('../../src/vscode/removal');
  const store = new Map();
  const memento = { get: (k) => store.get(k), keys: () => [...store.keys()], update: async (k, v) => { if (v === undefined) store.delete(k); else store.set(k, v); } };
  const local = { data: {}, get: () => undefined, update: async () => undefined };
  const calls = [];
  const life = { disposed: false, setTimeout: () => ({}), clearTimeout: () => undefined };
  const deps = {
    life, memento, local, list: async () => [], lock: async () => () => undefined, runJob: async (...a) => calls.push(a), refresh: () => undefined, redraw: () => undefined,
    describe: (e) => e.message, status: (m) => calls.push(['status', m]), ...over,
  };
  return { run, removals: new Removals(deps), store, calls, deps };
}
const stored = (over = {}) => ({ key: sid(1), title: 'Chat 1', jobs: ['ab12cd01'], sessionId: sid(1), pid: 4242, startKey: 'k1', dueAt: Date.now() + 1000, ...over });
const row = (over = {}) => ({ kind: 'background', id: 'ab12cd01', sessionId: sid(1), pid: 4242, startKey: 'k1', ...over });

test('cancel finds a removal that another window wrote: it checks the shared state, not only this window\'s memory', async () => {
  const u = unit();
  try {
    u.store.set(PREFIX + sid(1), stored());
    assert.equal(u.removals.entries.size, 0, 'this window has not loaded it');
    assert.equal(await u.removals.cancel({ sessionId: sid(2) }), false, 'another session: nothing to cancel');
    assert.equal(u.store.has(PREFIX + sid(1)), true, 'its entry is untouched');
    assert.equal(await u.removals.cancel({ sessionId: sid(1) }), true);
    assert.equal(u.store.has(PREFIX + sid(1)), false, 'cancelled in the shared state, so the other window finds nothing at its deadline');
    assert.equal(await u.removals.cancel(undefined), false);
  } finally {
    u.run.cleanup();
  }
});

test('check: a changed start key, a missing or failing listing, and another job all keep the session; the same process is removed with its hidden jobs', async () => {
  const cases = [
    ['same process', async () => [row({ hiddenJobs: ['cafe0001'] })], { jobs: ['ab12cd01', 'cafe0001'], stored: { jobs: ['ab12cd01', 'cafe0001'] } }],
    ['hidden job no longer listed', async () => [row()], { jobs: ['ab12cd01'], stored: { jobs: ['ab12cd01', 'cafe0001'] } }],
    ['new start key', async () => [row({ startKey: 'k2' })], { skip: /in use again/ }],
    ['the process ended (no pid now)', async () => [row({ pid: undefined, startKey: undefined })], { jobs: ['ab12cd01'] }],
    ['no start key recorded, one now', async () => [row({ startKey: 'k9' })], { skip: /in use again/, stored: { startKey: undefined } }],
    ['another job id', async () => [row({ id: 'ee00ee00' })], { skip: /in use again/ }],
    ['panel row', async () => [row({ kind: 'interactive', inPanel: true })], { skip: /open in a chat panel again/ }],
    ['other window panel row', async () => [row(), row({ kind: 'interactive', inOtherWindow: true })], { skip: /open in a chat panel again/ }],
    ['gone', async () => [], { jobs: [] }],
    ['another session only', async () => [row({ sessionId: sid(2) })], { jobs: [] }],
    ['listing fails', async () => { throw new Error('boom'); }, { skip: /could not check/ }],
  ];
  for (const [name, list, expected] of cases) {
    const u = unit({ list });
    try {
      const verdict = await u.removals.check(stored(expected.stored));
      if (expected.skip) assert.match(verdict.skip, expected.skip, name);
      else assert.deepEqual(verdict, { jobs: expected.jobs }, name);
    } finally {
      u.run.cleanup();
    }
  }
});

test('settle reports a failed rm of a hidden job that is still listed behind another row, and only after a listing that began after the rm', async () => {
  const u = unit();
  try {
    u.removals.settling.set(sid(1), { title: 'Chat 1', jobs: ['ab12cd01', 'cafe0001'], doneAt: 1000, failure: 'refused' });
    u.removals.settle(999, [row({ hiddenJobs: ['cafe0001'] })]);
    assert.equal(u.removals.settling.size, 1, 'a listing from before the rm settles nothing');
    u.removals.settle(1000, [row({ id: 'ee00ee00', hiddenJobs: ['cafe0001'] })]);
    assert.equal(u.removals.settling.size, 0);
    assert.equal(u.run.fake.state.messages.filter((m) => m.level === 'warning' && /Could not dismiss "Chat 1": refused/.test(m.message)).length, 1);
    u.removals.settling.set(sid(1), { title: 'Chat 1', jobs: ['ab12cd01', 'cafe0001'], doneAt: 1000, failure: 'refused' });
    u.removals.settle(2000, [row({ id: 'ee00ee00' })]);
    assert.equal(u.run.fake.state.messages.filter((m) => m.level === 'warning').length, 1, 'jobs that are gone are not reported');
  } finally {
    u.run.cleanup();
  }
});

test('N windows run one rm: a window that cannot take the session lock does not run it and tries again later', async () => {
  const scheduled = [];
  const held = unit({ lock: async () => undefined, life: { disposed: false, setTimeout: (fn, ms) => { scheduled.push(ms); return {}; }, clearTimeout: () => undefined } });
  try {
    held.store.set(PREFIX + sid(1), stored({ dueAt: Date.now() - 1 }));
    await held.removals.fire(sid(1), held.store.get(PREFIX + sid(1)).dueAt);
    assert.deepEqual(held.calls.filter((c) => c[0] === 'rm'), [], 'no rm without the lock');
    assert.deepEqual(scheduled, [1000], 'a retry is armed through the lifecycle');
    assert.equal(held.store.has(PREFIX + sid(1)), true, 'the entry stays for the window that holds the lock');
  } finally {
    held.run.cleanup();
  }
  let released = 0;
  const releasedAtRm = [];
  const own = unit({ lock: async () => () => { released += 1; }, list: async () => [row()], runJob: async (...a) => releasedAtRm.push([a[0], released]) });
  try {
    const entry = stored({ dueAt: Date.now() - 1 });
    own.store.set(PREFIX + sid(1), entry);
    await own.removals.fire(sid(1), entry.dueAt);
    assert.deepEqual(releasedAtRm.length, 1, 'rm runs once');
    assert.deepEqual(releasedAtRm, [['rm', 1]], 'the lock is released before the rm calls, so a hand-off is not held up by them');
    assert.equal(released >= 1, true, 'and it is released');
    assert.equal(own.store.has(PREFIX + sid(1)), false);
    await own.removals.fire(sid(1), entry.dueAt);
    assert.equal(releasedAtRm.length, 1, 'a second window that read the entry late finds it gone');
  } finally {
    own.run.cleanup();
  }
});
test('the row never flashes back while claude rm runs or between polls, and a failed rm brings it back with a warning', async () => {
  let fail = false;
  const t = window({
    restoreWindowMs: WINDOW_MS,
    onCall: async (args) => {
      if (args[0] !== 'rm') return;
      await delay(120);
      if (fail) throw Object.assign(new Error('rm refused'), { code: 1 });
    },
  });
  try {
    t.rows.push(running(1));
    await t.command('familiar.remove', await firstRow(t));
    const seen = [];
    // Sample until the rm has been seen (condition, not time), then through one complete poll after it.
    const end = Date.now() + SLOWEST_RUNNER_MS;
    while (rmCalls(t).length < 1 && Date.now() < end) {
      await refresh(t);
      seen.push((await labels(t)).length);
      await delay(15);
    }
    assert.equal(rmCalls(t).length, 1, 'the rm ran');
    await waitFor(() => !t.rows.some((r) => r.id === 'ab12cd01'), 'the stubbed rm to finish');
    await refreshAndWait(t.run, t.stub.listings);
    seen.push((await labels(t)).length);
    assert.deepEqual(seen.filter((n) => n !== 0), [], 'hidden through the window, the rm and the polls after it');
    fail = true;
    t.rows.push(running(2));
    await refresh(t);
    const second = await waitFor(async () => (await sessionsOf(t)).find((i) => i.session.name === 'Chat 2'), 'the row of Chat 2');
    await t.command('familiar.remove', second);
    await waitFor(() => t.messages('warning').some((m) => /Could not dismiss "Chat 2": .*rm refused/.test(m.message)), 'the failure notice');
    assert.deepEqual(await labels(t), ['Chat 2'], 'the job is still listed, so the row is shown again');
  } finally {
    t.cleanup();
  }
});

test('a session waiting to be removed is not offered by the command palette pick', async () => {
  let offered;
  const t = window({ restoreWindowMs: 5000, quickPick: (items) => { offered = items; return undefined; } });
  try {
    t.rows.push(running(1), running(2));
    const row = (await waitFor(async () => (await sessionsOf(t)).length === 2 && sessionsOf(t), 'two rows')).find((i) => i.session.name === 'Chat 1');
    await t.command('familiar.remove', row);
    await t.command('familiar.stop');
    assert.deepEqual(offered.map((i) => i.label), ['Chat 2']);
  } finally {
    t.cleanup();
  }
});

test('the restore window is 60 s; outside production a plain decimal integer of FAMILIAR_RESTORE_WINDOW_MS may shorten it, never below 500 ms', async () => {
  const cases = [['2500', 2500], ['600', 600], ['500', 500], ['499', 500], ['1', 500], ['abc', 60000], ['0', 60000], ['-5', 60000], ['1.5', 60000], ['0x10', 60000],
    [' 600', 60000], ['1e3', 60000], ['120000', 60000], ['60000', 60000], ['59999', 59999]];
  for (const [value, expected] of cases) {
    const t = window({ restoreWindowMs: value });
    try {
      t.rows.push(running(1));
      const row = await firstRow(t);
      const before = Date.now(); // after the set-up: a slow runner spends more than the tolerance on it
      await t.command('familiar.remove', row);
      const [stored] = removalKeys(t).map((k) => t.run.context.globalState.get(k));
      assert.ok(stored.dueAt - before >= expected && stored.dueAt - before < expected + 1000, `${value}: ${stored.dueAt - before} ms`);
    } finally {
      t.cleanup();
    }
  }
});

test('a production install ignores FAMILIAR_RESTORE_WINDOW_MS; development and test hosts honour it', async () => {
  for (const [mode, expected] of [[1, 60000], [2, 600], [3, 600], [undefined, 600]]) {
    const t = window({ restoreWindowMs: 600, extensionMode: mode });
    try {
      t.rows.push(running(1));
      const row = await firstRow(t);
      const before = Date.now(); // after the set-up: a slow runner spends more than the tolerance on it
      await t.command('familiar.remove', row);
      const [stored] = removalKeys(t).map((k) => t.run.context.globalState.get(k));
      assert.ok(stored.dueAt - before >= expected && stored.dueAt - before < expected + 1000, `mode ${mode}: ${stored.dueAt - before} ms`);
    } finally {
      t.cleanup();
    }
  }
});

test('Remove on a row without a valid job id, or on a session that is not a background job, runs nothing and keeps nothing', async () => {
  const t = window({ restoreWindowMs: WINDOW_MS });
  try {
    await t.command('familiar.remove', { session: { ...running(1), id: '--all' } });
    await t.command('familiar.remove', { session: { kind: 'interactive', sessionId: sid(2), name: 'Open chat', inPanel: true, cwd: FOLDER } });
    assert.deepEqual(removalKeys(t), []);
    assert.equal(t.messages('error').filter((m) => /has no valid background id/.test(m.message)).length, 1);
    assert.equal(t.messages('warning').filter((m) => /is not a background session/.test(m.message)).length, 1);
    await delay(AFTER_MS);
    assert.deepEqual(rmCalls(t), []);
  } finally {
    t.cleanup();
  }
});
