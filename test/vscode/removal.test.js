'use strict';
// Remove from Background as a true undo: no question, the row hides at once, `claude rm` runs only when the restore window ends
// without a Restore, a Restore brings the row back untouched, and a pending removal survives a Reload Window. The window is
// shortened with FAMILIAR_RESTORE_WINDOW_MS (the real one is 60 s); the claude CLI is a stub.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { spyOnTimers, waitFor } = require('./harness');
const { window, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');

const WINDOW_MS = 150;
const RELOAD_REMAINING_MS = 1000;
const AFTER_MS = 2 * WINDOW_MS + 100;
const PREFIX = 'familiar.removal.';
const SHOWN = 'Removed "Chat 1" from Background.';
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
  try {
    first.rows.push(running(1));
    await first.command('familiar.remove', await firstRow(first));
    const store = first.run.context.globalState;
    // The entry as it was persisted; only its deadline is set again, so a slow machine cannot outrun the test's checks.
    dueAt = Date.now() + RELOAD_REMAINING_MS;
    seed = Object.fromEntries(store.keys().filter((k) => k.startsWith(PREFIX)).map((k) => [k, { ...store.get(k), dueAt }]));
    assert.equal(Object.keys(seed).length, 1);
    assert.deepEqual(rmCalls(first), []);
  } finally {
    first.cleanup();
  }
  const calledAt = [];
  const second = window({ restoreWindowMs: RELOAD_REMAINING_MS, globalState: seed, onCall: (args) => { if (args[0] === 'rm') calledAt.push(Date.now()); } });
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
  const entry = (over = {}) => ({ key: sid(1), title: 'Chat 1', jobs: ['ab12cd01'], cwd: FOLDER, dueAt: Date.now() - 5, ...over });
  const due = window({ restoreWindowMs: WINDOW_MS, globalState: { [PREFIX + sid(1)]: entry() } });
  try {
    due.rows.push(running(1));
    await waitFor(() => rmCalls(due).length === 1, 'the due removal');
    assert.deepEqual(rmCalls(due), [['rm', 'ab12cd01']]);
    assert.deepEqual(infoTexts(due).filter((m) => m === SHOWN), [], 'nothing to restore: no offer');
  } finally {
    due.cleanup();
  }
  const pending = window({ restoreWindowMs: 5000, answers: ['Restore'], globalState: { [PREFIX + sid(1)]: entry({ dueAt: Date.now() + 4000 }) } });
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
  const good = () => ({ key: sid(1), title: 'Chat 1', jobs: ['ab12cd01'], cwd: FOLDER, dueAt: Date.now() - 5 });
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
      await delay(AFTER_MS);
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
    assert.equal(timers.live.size, 0, 'no timer is left armed');
    await delay(AFTER_MS);
    assert.deepEqual(rmCalls(t), []);
    assert.equal(removalKeys(t).length, 1, 'still persisted');
  } finally {
    if (t) t.cleanup();
    timers.restore();
  }
});

test('another action on the session cancels its waiting removal: the row is back and rm never runs', async () => {
  for (const command of ['familiar.open', 'familiar.respawn']) {
    const t = window({ restoreWindowMs: WINDOW_MS });
    try {
      t.panelAccepts('Chat 1');
      t.rows.push(running(1));
      const row = await firstRow(t);
      await t.command('familiar.remove', row);
      assert.deepEqual(await labels(t), []);
      await t.command(command, { session: command === 'familiar.open' ? { sessionId: sid(1), cwd: FOLDER, title: 'Chat 1' } : row.session });
      await waitFor(async () => (await labels(t)).length === 1, `${command}: the row to come back`);
      await delay(AFTER_MS);
      assert.deepEqual(rmCalls(t), [], command);
      assert.deepEqual(removalKeys(t), [], command);
    } finally {
      t.cleanup();
    }
  }
});

test('the row never flashes back while claude rm runs or between polls, and a failed rm brings it back with a warning', async () => {
  let fail = false;
  const t = window({
    restoreWindowMs: 60,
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
    const end = Date.now() + 700;
    while (Date.now() < end) {
      await refresh(t);
      seen.push((await labels(t)).length);
      await delay(15);
    }
    assert.equal(rmCalls(t).length, 1);
    assert.deepEqual(seen.filter((n) => n !== 0), [], 'hidden through the window, the rm and the polls after it');
    fail = true;
    t.rows.push(running(2));
    await refresh(t);
    const second = await waitFor(async () => (await sessionsOf(t)).find((i) => i.session.name === 'Chat 2'), 'the row of Chat 2');
    await t.command('familiar.remove', second);
    await waitFor(() => t.messages('warning').some((m) => /Could not remove "Chat 2" from Background: .*rm refused/.test(m.message)), `the failure notice ${JSON.stringify(t.run.fake.state.messages.map((m) => m.message))} ${JSON.stringify(t.stub.calls)}`);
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

test('the restore window is 60 s, shortened only by a positive integer below it', async () => {
  const cases = [['2500', 2500], ['abc', 60000], ['0', 60000], ['-5', 60000], ['1.5', 60000], ['120000', 60000], ['60000', 60000]];
  for (const [value, expected] of cases) {
    const before = Date.now();
    const t = window({ restoreWindowMs: value });
    try {
      t.rows.push(running(1));
      await t.command('familiar.remove', await firstRow(t));
      const [stored] = removalKeys(t).map((k) => t.run.context.globalState.get(k));
      assert.ok(stored.dueAt - before >= expected && stored.dueAt - before < expected + 1000, `${value}: ${stored.dueAt - before} ms`);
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
