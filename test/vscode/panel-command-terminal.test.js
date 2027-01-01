'use strict';
// familiar.panel.terminal (Ctrl+Shift+T, Cmd+Shift+T on a Mac) in the real extension: the session of the active chat tab in a terminal, under
// the same checks as Open in Terminal of the chat's menu, with one notice that says why when it cannot be done.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { window, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');
const { waitFor } = require('./harness');

const COMMAND = 'familiar.panel.terminal';
const running = (over = {}) => job(1, { cwd: FOLDER, pid: DEAD_PID, state: 'working', status: 'busy', ...over });

/** The window with a recording of every terminal it creates: its arguments, and each `show` with what it did about the focus. */
function watched(t) {
  const terminals = [];
  const create = t.run.fake.vscode.window.createTerminal;
  t.run.fake.vscode.window.createTerminal = (options) => {
    const terminal = create(options);
    const seen = { args: options.shellArgs.slice(-2), shows: [] };
    terminal.show = (preserveFocus) => seen.shows.push(Boolean(preserveFocus));
    terminals.push(seen);
    return terminal;
  };
  return terminals;
}

/** The notices of any level since this call. */
function noticesFrom(t) {
  const before = t.run.fake.state.messages.length;
  return () => t.run.fake.state.messages.slice(before).map((m) => m.message);
}

/** The chat tab of `session`, once the host says Open in Terminal is `state` for it (the listing takes a moment). */
async function chatOf(t, session, state) {
  await t.command('familiar.openPanel', { session });
  const panel = t.run.fake.state.panels[0];
  panel.send({ v: 1, type: 'ready' });
  await waitFor(() => panel.got('init').length, 'init');
  await settled(panel, state);
  return panel;
}

/** Open the menu until Open in Terminal is `state`: the page is told only of a change, so what it had at its start still counts. */
function settled(panel, state) {
  return waitFor(() => {
    panel.send({ v: 1, type: 'menu.open' });
    return (panel.got('controls').at(-1) || panel.got('init')[0].controls).terminal === state;
  }, `Open in Terminal to be ${state}`);
}

const starts = (t) => t.stub.calls.filter((args) => args[0] === '--resume' && args.includes('--bg'));

test('a running session: its own job is attached in a terminal that takes the focus, and the chat tab stays; a second press shows the same one', async () => {
  const t = window({ rows: [running(), job(2, { cwd: FOLDER, pid: DEAD_PID, state: 'working' })] });
  try {
    const terminals = watched(t);
    const panel = await chatOf(t, running(), 'enabled');
    const notices = noticesFrom(t);
    await t.command(COMMAND);
    assert.deepEqual(terminals, [{ args: ['attach', 'ab12cd01'], shows: [false] }]);
    await t.command(COMMAND);
    assert.deepEqual(terminals, [{ args: ['attach', 'ab12cd01'], shows: [false, false] }]);
    assert.equal(panel.disposed, false);
    assert.deepEqual(starts(t), []);
    assert.deepEqual(notices(), []);
  } finally {
    t.cleanup();
  }
});

test('a saved session: it is continued in the background under its id once and attached, also when the key is pressed twice at once', async () => {
  const t = window();
  try {
    const terminals = watched(t);
    t.write(FOLDER, sid(2));
    // The views of the saved sessions never showed, so no row of this one is read yet: the key finds it by its id.
    await chatOf(t, { sessionId: sid(2), name: 'Saved', cwd: FOLDER }, 'enabled');
    await Promise.all([t.command(COMMAND), t.command(COMMAND)]);
    assert.equal(starts(t).length, 1);
    assert.equal(starts(t)[0][1], sid(2));
    assert.deepEqual(terminals.map((x) => x.args), [['attach', sid(2).slice(0, 8)]]);
    assert.deepEqual(terminals[0].shows, [false]);
  } finally {
    t.cleanup();
  }
});

for (const [what, options, session, state, said] of [
  ['a session open in another window', { rows: [running({ inOtherWindow: true })] }, running(), 'none', 'Not available for a session that is open somewhere else'],
  ['a session whose transcript is not found', {}, { sessionId: sid(9), name: 'Gone', cwd: FOLDER }, 'enabled', 'The saved conversation of this session was not found, so nothing was started'],
  ['the setting turned off', { rows: [running()], settings: { 'familiar.attachInTerminal.enabled': false } }, running(), 'off', 'Open in Terminal is off. Turn on the setting familiar.attachInTerminal.enabled to use it.'],
]) {
  test(`${what}: one notice says why and nothing is started`, async () => {
    const t = window(options);
    try {
      const terminals = watched(t);
      await chatOf(t, session, state);
      const notices = noticesFrom(t);
      await t.command(COMMAND);
      assert.deepEqual(notices(), [said]);
      assert.deepEqual(terminals, []);
      assert.deepEqual(starts(t), []);
    } finally {
      t.cleanup();
    }
  });
}

test('a running session of a folder that is not open in this window is attached', async () => {
  const rows = [];
  const t = window({ rows });
  try {
    const other = { cwd: t.dir('elsewhere') };
    rows.push(running(other));
    await t.command('familiar.refresh');
    const terminals = watched(t);
    await chatOf(t, running(other), 'enabled');
    await t.command(COMMAND);
    assert.deepEqual(terminals.map((x) => x.args), [['attach', 'ab12cd01']]);
    assert.deepEqual(starts(t), []);
  } finally {
    t.cleanup();
  }
});

for (const [what, press] of [
  ['the key, pressed twice at once', (t) => Promise.all([t.command(COMMAND), t.command(COMMAND)])],
  ['the menu item', (t, panel) => panel.send({ v: 1, type: 'menu.run', item: 'terminal' })],
]) {
  test(`a saved session of a folder that is not open in this window is continued there once and attached: ${what}`, async () => {
    const t = window();
    try {
      const terminals = watched(t);
      const elsewhere = t.dir('elsewhere');
      t.write(elsewhere, sid(3));
      const panel = await chatOf(t, { sessionId: sid(3), name: 'Other', cwd: elsewhere }, 'enabled');
      const notices = noticesFrom(t);
      await press(t, panel);
      await waitFor(() => terminals.length, 'the terminal');
      assert.deepEqual([starts(t).length, starts(t)[0][1]], [1, sid(3)]);
      assert.deepEqual(terminals.map((x) => x.args), [['attach', sid(3).slice(0, 8)]]);
      assert.deepEqual(notices().filter((m) => !/claude|session/i.test(m)), []);
    } finally {
      t.cleanup();
    }
  });
}

test('a saved session whose folder was deleted starts nothing, and the notice says why', async () => {
  const t = window();
  try {
    const terminals = watched(t);
    const gone = t.dir('deleted');
    t.write(gone, sid(4));
    await chatOf(t, { sessionId: sid(4), name: 'Deleted', cwd: gone }, 'enabled');
    fs.rmSync(gone, { recursive: true, force: true });
    const notices = noticesFrom(t);
    await t.command(COMMAND);
    await waitFor(() => notices().some((m) => /its folder .* no longer exists/.test(m)), 'the notice');
    assert.deepEqual([starts(t), terminals], [[], []]);
  } finally {
    t.cleanup();
  }
});

test('an untrusted window: the notice asks for trust and nothing is started', async () => {
  const t = window({ rows: [running()], trusted: false });
  try {
    const terminals = watched(t);
    await chatOf(t, running(), 'none');
    const notices = noticesFrom(t);
    await t.command(COMMAND);
    assert.equal(notices().length, 1);
    assert.match(notices()[0], /^Opening a session in a terminal /);
    assert.deepEqual(terminals, []);
  } finally {
    t.cleanup();
  }
});

test('a new chat that has not started: the notice says so and nothing is started', async () => {
  // The New Session command opens a Familiar tab only with the hand-off to the other panel off, as it is by default.
  const t = window({ settings: { 'familiar.officialPanel.enabled': false } });
  try {
    const terminals = watched(t);
    await t.command('familiar.newSession');
    await waitFor(() => t.run.fake.state.panels.length, 'the new chat tab');
    const notices = noticesFrom(t);
    await t.command(COMMAND);
    assert.deepEqual(notices(), ['This chat has not started yet. Use it again once it has']);
    assert.deepEqual(terminals, []);
    assert.deepEqual(starts(t), []);
  } finally {
    t.cleanup();
  }
});

test('no Familiar tab is the active editor: the command does nothing and asks for no session', async () => {
  const t = window({ rows: [running()] });
  try {
    const terminals = watched(t);
    const notices = noticesFrom(t);
    await t.command(COMMAND);
    const panel = await chatOf(t, running(), 'enabled');
    panel.active = false;
    await t.command(COMMAND);
    assert.deepEqual(terminals, []);
    assert.deepEqual(notices(), []);
    assert.equal(t.run.fake.state.quickPicks.length, 0);
  } finally {
    t.cleanup();
  }
});
