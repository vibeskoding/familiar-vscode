'use strict';
// Two Claude Code chat tabs of one title: a title is all a tab tells about its session, so Rename, focus and Send to Background never act on the first
// match. Fake editor, scratch config folder, no CLI.
const test = require('node:test');
const assert = require('node:assert/strict');
const { FakeTabInputWebview } = require('./fake-vscode');
const { handoffs, SESSION_ID } = require('./handoff-fixture');
const { window, sid, FOLDER } = require('./folders-fixture');
const { currentTitle } = require('../../src/vscode/renaming');

const OTHER_ID = SESSION_ID.replace(/.$/, '0');
const tab = (label) => ({ label, input: new FakeTabInputWebview('claudeVSCodePanel') });
const chat = (over = {}) => ({ kind: 'interactive', sessionId: SESSION_ID, name: 'Chat', inPanel: true, ...over });

/** A Handoff whose window has tabs titled `labels` in one group and `rows` listed; `picks` answers the question which tab is meant. */
function setup(labels, { rows = [], pick } = {}) {
  const t = handoffs();
  t.fake.state.tabGroups.push({ viewColumn: 2, tabs: labels.map(tab) });
  t.fake.state.quickPick = pick;
  const { tabs } = t.fake.state.tabGroups.at(-1);
  const handoff = t.make({ deps: { data: { sessions: rows } } });
  const closed = [];
  handoff.closeOwnTab = async (which) => { closed.push(which); };
  handoff.toBackground = async () => undefined;
  const focused = () => t.fake.state.executed.filter(([id]) => id === 'workbench.action.openEditorAtIndex').map(([, index]) => index);
  return { t, handoff, tabs, closed, focused, asked: () => t.fake.state.quickPicks.map((q) => q.items.map((i) => i.description)) };
}

test('focus: one tab of the title is shown at once; with two the user picks, and nothing is focused without a pick', async () => {
  const cases = [
    ['one', ['Other', 'Chat'], undefined, [1], 0],
    ['two, the second picked', ['Chat', 'Other', 'Chat'], (items) => items[1], [2], 1],
    ['two, none picked', ['Chat', 'Chat'], () => undefined, [], 1],
    ['none', ['Other'], undefined, [], 0],
  ];
  for (const [name, labels, pick, focused, questions] of cases) {
    const x = setup(labels, { pick });
    try {
      assert.equal(await x.handoff.focusIfOpen(chat()), true, name);
      assert.deepEqual(x.focused(), focused, name);
      assert.equal(x.asked().length, questions, name);
      if (questions) assert.deepEqual(x.asked()[0], labels.flatMap((l, i) => (l === 'Chat' ? [`Editor group 2, tab ${i + 1}`] : [])), name);
    } finally {
      x.t.cleanup();
    }
  }
});

test('Send to Background closes no tab that may be another chat\'s', async () => {
  const other = chat({ sessionId: OTHER_ID });
  const cases = [
    ['one tab, one chat', ['Chat'], [], undefined, [0]],
    ['two tabs, none picked', ['Chat', 'Chat'], [], () => undefined, []],
    ['two tabs, the second picked', ['Chat', 'Chat'], [], (items) => items[1], [1]],
    ['one tab, two chats of that name', ['Chat'], [other], () => undefined, []],
  ];
  for (const [name, labels, rows, pick, closed] of cases) {
    const x = setup(labels, { rows: [chat(), ...rows], pick });
    try {
      await x.handoff.sendToBackground(chat({ pid: undefined }));
      assert.deepEqual(x.closed.map((c) => x.tabs.indexOf(c)), closed, name);
    } finally {
      x.t.cleanup();
    }
  }
});

test('Rename: the Claude Code panel renames only a chat whose tab is certain; else the new name goes to the session by its id', async () => {
  for (const [labels, byPanel] of [[['Chat 1'], true], [['Chat 1', 'Chat 1'], false]]) {
    const t = window();
    try {
      t.write(FOLDER, sid(1));
      t.run.fake.state.tabGroups.push({ viewColumn: 1, tabs: labels.map(tab) });
      t.run.fake.vscode.window.showInputBox = async () => 'New name';
      await t.command('familiar.rename', { session: chat({ sessionId: sid(1), name: 'Chat 1', cwd: FOLDER }) });
      assert.equal(t.run.fake.state.executed.some(([id]) => id === 'claude-vscode.renameSessionTab'), byPanel, `${labels.length} tab(s)`);
      assert.equal(await currentTitle(t.transcriptIn(FOLDER, sid(1))), byPanel ? undefined : 'New name');
    } finally {
      t.cleanup();
    }
  }
});
