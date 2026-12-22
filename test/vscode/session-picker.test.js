'use strict';
// "Familiar: Switch Session…" (src/vscode/session-picker.js) on the fake editor: the rows, Enter opening the session, and the end buttons for Rename, Archive
// and Delete that run the sidebar's commands on the session behind the row and then show the pick again with the changed list. The header's History popover
// no longer lists sessions, so this and the sidebar are where sessions are switched, renamed, archived and deleted.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFake, installFake } = require('./fake-vscode');

const entry = (n, extra = {}) => ({ sessionId: `00000000-0000-4000-8000-00000000000${n}`, label: `Session ${n}`, cwd: `/work/p${n}`, at: 1, time: `${n}m`, ...extra });

function setup(rows = {}) {
  const fake = createFake();
  const hook = installFake(fake);
  const { SessionPicker } = require('../../src/vscode/session-picker');
  const calls = { open: [], run: [] };
  let list = [entry(1), entry(2), entry(3)];
  const picker = new SessionPicker({
    list: async () => list,
    rowOf: (e) => rows[e.sessionId] || { sessionId: e.sessionId, cwd: e.cwd, name: e.label },
    open: async (e) => { calls.open.push(e.sessionId); },
    run: async (command, row) => { calls.run.push([command, row.sessionId]); list = list.slice(1); },
    iconOf: (row) => `bullet:${row.sessionId}`,
  });
  return { fake, hook, picker, calls, setList: (next) => { list = next; } };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('rows are the sessions, newest first, with the folder and the time; a title cannot draw an icon', async () => {
  const t = setup();
  try {
    t.setList([entry(1, { label: 'Fix $(bug) now' }), entry(2)]);
    const shown = t.picker.show();
    await settle();
    const [pick] = t.fake.state.pickers;
    assert.equal(pick.shown, true);
    assert.equal(pick.title, 'Switch Session');
    assert.deepEqual(pick.items.map((i) => [i.label, i.description]), [['Fix \\$(bug) now', 'p1 · 1m'], ['Session 2', 'p2 · 2m']]);
    assert.deepEqual(pick.items.map((i) => i.iconPath), [`bullet:${entry(1).sessionId}`, `bullet:${entry(2).sessionId}`], 'the sidebar\'s status bullet on every row');
    pick.hide();
    await shown;
    assert.equal(pick.disposed, true);
  } finally {
    t.hook.uninstall();
  }
});

test('Enter opens the session in a Familiar tab and closes the pick', async () => {
  const t = setup();
  try {
    const shown = t.picker.show();
    await settle();
    const [pick] = t.fake.state.pickers;
    pick.selectedItems = [pick.items[1]];
    pick.accept.fire();
    await shown;
    assert.deepEqual(t.calls.open, [entry(2).sessionId]);
    assert.deepEqual(t.calls.run, []);
  } finally {
    t.hook.uninstall();
  }
});

test('every row has Rename; a background session also has Archive; a session no chat tab holds has Delete', async () => {
  const bg = entry(1).sessionId;
  const open = entry(2).sessionId;
  const t = setup({ [bg]: { sessionId: bg, kind: 'background' }, [open]: { sessionId: open, inPanel: true } });
  try {
    const shown = t.picker.show();
    await settle();
    const [pick] = t.fake.state.pickers;
    const names = (item) => item.buttons.map((b) => b.tooltip);
    assert.deepEqual(names(pick.items[0]), ['Rename', 'Archive', 'Delete']);
    assert.deepEqual(names(pick.items[1]), ['Rename'], 'a session that is open in a chat tab cannot be deleted from under it');
    assert.deepEqual(names(pick.items[2]), ['Rename', 'Delete']);
    pick.hide();
    await shown;
  } finally {
    t.hook.uninstall();
  }
});

test('a button runs the sidebar command on the session behind the row, then the pick opens again with the changed list', async () => {
  const bg = entry(1).sessionId;
  const t = setup({ [bg]: { sessionId: bg, kind: 'background' } });
  try {
    const shown = t.picker.show();
    await settle();
    const [first] = t.fake.state.pickers;
    const item = first.items[0];
    for (const [k, command] of [[0, 'familiar.rename']]) {
      first.button.fire({ item, button: item.buttons[k] });
      await settle();
      assert.deepEqual(t.calls.run[0], [command, bg]);
    }
    assert.equal(t.fake.state.pickers.length, 2, 'a new pick is shown');
    const second = t.fake.state.pickers[1];
    assert.deepEqual(second.items.map((i) => i.label), ['Session 2', 'Session 3'], 'with the changed list');
    second.button.fire({ item: second.items[0], button: second.items[0].buttons[1] });
    await settle();
    assert.deepEqual(t.calls.run[1], ['familiar.deletePermanently', entry(2).sessionId]);
    const third = t.fake.state.pickers[2];
    third.hide();
    await shown;
    assert.deepEqual(t.calls.run.map((c) => c[0]), ['familiar.rename', 'familiar.deletePermanently']);
  } finally {
    t.hook.uninstall();
  }
});

test('Archive is offered and runs for a background session', async () => {
  const bg = entry(1).sessionId;
  const t = setup({ [bg]: { sessionId: bg, kind: 'background' } });
  try {
    const shown = t.picker.show();
    await settle();
    const [pick] = t.fake.state.pickers;
    const item = pick.items[0];
    pick.button.fire({ item, button: item.buttons.find((b) => b.tooltip === 'Archive') });
    await settle();
    assert.deepEqual(t.calls.run[0], ['familiar.archive', bg]);
    t.fake.state.pickers[1].hide();
    await shown;
  } finally {
    t.hook.uninstall();
  }
});

test('a second call while the pick is open does nothing; a failing list leaves an empty pick, not an error', async () => {
  const t = setup();
  try {
    t.picker.list = async () => { throw new Error('no'); };
    const shown = t.picker.show();
    await t.picker.show();
    await settle();
    assert.equal(t.fake.state.pickers.length, 1);
    const [pick] = t.fake.state.pickers;
    assert.deepEqual(pick.items, []);
    assert.equal(pick.busy, false);
    pick.hide();
    await shown;
  } finally {
    t.hook.uninstall();
  }
});
