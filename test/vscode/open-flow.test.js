'use strict';
// The Open question for a session of another folder (three buttons, no decision means nothing happens), notify.choose, and the rule
// that a move only moves: every entry point refreshes both lists afterwards and none opens the session. Only the Open question's
// Move to This Project and otherFolderOpen = move open it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { createFake, installFake } = require('./fake-vscode');
const { waitFor } = require('./harness');
const { removeTreeBestEffort } = require('../support/remove-tree');
const { handoffs, SESSION_ID } = require('./handoff-fixture');
const { window, dataTransfer, job, sid, FOLDER } = require('./folders-fixture');

const OPEN_ITS_PROJECT = 'Open Its Project';
const MOVE_HERE = 'Move to This Project';
const ATTACH = 'Open in Terminal';
const EXPIRED = /That question expired, so nothing was done/;
const MIME = 'application/vnd.code.tree.familiar.session';
const TITLE = 'Fix the login bug';

// ---------- notify.choose ----------

function withNotify(run, options) {
  const fake = createFake(options);
  const hook = installFake(fake);
  return Promise.resolve(run(require('../../src/vscode/notify'), fake)).finally(() => hook.uninstall());
}

test('notify.choose shows the buttons in the given order (the first one is primary in VS Code) and resolves the chosen label', () => withNotify(async (notify, fake) => {
  fake.state.answers.push('Second');
  assert.equal(await notify.choose('Which?', ['First', 'Second', 'Third']), 'Second');
  const [shown] = fake.state.messages;
  assert.deepEqual(shown.items, ['First', 'Second', 'Third']);
  assert.equal(shown.level, 'warning', 'a question is a warning by default');
  assert.equal(shown.modal, false);
}));

test('notify.choose with severity info uses an information notification, never a modal, and cleans the question', () => withNotify(async (notify, fake) => {
  fake.state.answers.push('Go');
  await notify.choose('"[x](command:evil)" \u202eis here?', ['Go'], { severity: 'info' });
  const [shown] = fake.state.messages;
  assert.equal(shown.level, 'info');
  assert.equal(shown.modal, false);
  assert.doesNotMatch(shown.message, /\]\(|\u202e/);
}));

test('notify.choose resolves undefined when the notification is closed', () => withNotify(async (notify) => {
  assert.equal(await notify.choose('Which?', ['A', 'B']), undefined);
}));

test('notify.choose resolves undefined after the timeout, and a click after that only says the question expired', () => withNotify(async (notify, fake) => {
  let click;
  const shown = [];
  fake.vscode.window.showInformationMessage = (message) => {
    shown.push(message);
    return shown.length === 1 ? new Promise((resolve) => { click = resolve; }) : Promise.resolve(undefined);
  };
  const started = Date.now();
  assert.equal(await notify.choose('Which?', ['A', 'B'], { severity: 'info', timeoutMs: 30 }), undefined);
  assert.ok(Date.now() - started < 2000);
  click('A');
  await waitFor(() => shown.some((m) => EXPIRED.test(m)), 'the expired notice');
  assert.equal(shown.length, 2);
}));

test('notify.choose: an answer in time is returned and no expired notice follows', () => withNotify(async (notify, fake) => {
  fake.state.answers.push('B');
  assert.equal(await notify.choose('Which?', ['A', 'B'], { timeoutMs: 30 }), 'B');
  await delay(60);
  assert.deepEqual(fake.state.messages.map((m) => m.message), ['Which?']);
}));

test('notify.choose with a Lifecycle: the timer is tracked, cleared when answered, and ended by dispose without an expired notice', () => withNotify(async (notify, fake) => {
  const { Lifecycle } = require('../../src/vscode/lifecycle');
  const answered = new Lifecycle();
  fake.state.answers.push('A');
  assert.equal(await notify.choose('Which?', ['A'], { life: answered }), 'A');
  assert.equal(answered.pending.size, 0, 'no timer left after an answer');

  const disposed = new Lifecycle();
  let click;
  const shown = [];
  fake.vscode.window.showWarningMessage = (message) => {
    shown.push(message);
    return new Promise((resolve) => { click = resolve; });
  };
  const waiting = notify.choose('Which?', ['A'], { life: disposed });
  assert.equal(disposed.pending.size, 1, 'one armed timer');
  disposed.dispose();
  assert.equal(await waiting, undefined, 'no decision when the extension is disposed');
  assert.equal(disposed.pending.size, 0);
  click('A');
  await delay(20);
  assert.equal(shown.length, 1, 'no notice after dispose');

  const already = new Lifecycle();
  already.dispose();
  assert.equal(await notify.confirm('Go?', 'detail', 'Go', { life: already }), false, 'a disposed extension asks nothing and decides nothing');
}));

test('notify.confirm normalises a missing or null detail to an empty one', () => withNotify(async (notify, fake) => {
  fake.state.answers.push('Go', 'Go');
  assert.equal(await notify.confirm('Go?', undefined, 'Go'), true);
  assert.equal(await notify.confirm('Go?', null, 'Go'), true);
  assert.deepEqual(fake.state.messages.map((m) => [m.message, m.detail]), [['Go?', ''], ['Go?', '']]);
}));

test('notify.choose and confirm share one default timeout of 60 s', () => withNotify((notify) => {
  assert.equal(notify.CONFIRM_TIMEOUT_MS, 60000);
}));

// ---------- the Open question: the three buttons, on the Handoff ----------

/** A Handoff whose window has a folder (so Move to This Project exists) and records what each action does. */
function question({ folders = true, deps = {} } = {}) {
  const t = handoffs();
  if (folders) t.fake.state.folders.push(__dirname);
  t.fake.state.claudeInstalled = true;
  const calls = { window: [], move: [], terminal: [], claude: [], pickedFolder: [] };
  const handoff = t.make({
    deps: {
      inFolderWindow: async (folder, action) => { calls.window.push([folder, action]); },
      moveHere: async (s, options) => { calls.move.push([s.sessionId, options]); },
      moveToFolder: async (s) => { calls.pickedFolder.push(s.sessionId); },
      terminals: { open: (...args) => { calls.terminal.push(args); } },
      runClaude: async (args) => { calls.claude.push(args); return 'claude attach ab12cd34\n'; },
      ...deps,
    },
  });
  const session = { sessionId: SESSION_ID, cwd: t.session.cwd, title: TITLE };
  return { ...t, handoff, calls, session };
}

const nothingHappened = (calls) => assert.deepEqual(calls, { window: [], move: [], terminal: [], claude: [], pickedFolder: [] });

test('the question names the session and its folder in one sentence and lists Open Its Project first, then Move to This Project, then Attach to Terminal', async () => {
  const t = question();
  try {
    await t.handoff.offerOtherFolder(t.session);
    const [ask] = t.fake.state.messages;
    assert.equal(ask.message, `"${TITLE}" belongs to ${t.session.cwd}, which is not open in this window: open its project, move it here, or attach it to a terminal?`);
    assert.deepEqual(ask.items, [OPEN_ITS_PROJECT, MOVE_HERE, ATTACH]);
    assert.equal(ask.level, 'info');
    assert.equal(ask.modal, false);
    assert.equal(t.fake.state.messages.length, 1, 'one notification');
  } finally {
    t.cleanup();
  }
});

test('Open Its Project opens the session in its own folder\'s window and does nothing else', async () => {
  const t = question();
  try {
    t.fake.state.answers.push(OPEN_ITS_PROJECT);
    await t.handoff.offerOtherFolder(t.session);
    assert.deepEqual(t.calls, { window: [[t.session.cwd, { action: 'open', sessionId: SESSION_ID }]], move: [], terminal: [], claude: [], pickedFolder: [] });
  } finally {
    t.cleanup();
  }
});

test('Move to This Project moves the session here and asks for it to open afterwards, and does nothing else', async () => {
  const t = question();
  try {
    t.fake.state.answers.push(MOVE_HERE);
    await t.handoff.offerOtherFolder(t.session);
    assert.deepEqual(t.calls, { window: [], move: [[SESSION_ID, { open: true }]], terminal: [], claude: [], pickedFolder: [] });
  } finally {
    t.cleanup();
  }
});

test('Attach to Terminal attaches the session in a terminal of this window and does nothing else', async () => {
  const t = question();
  try {
    t.fake.state.answers.push(ATTACH);
    await t.handoff.offerOtherFolder(t.session);
    assert.equal(t.calls.terminal.length, 1);
    assert.deepEqual(t.calls.terminal[0].slice(0, 3), ['attach:ab12cd34', `claude · ${TITLE}`, ['attach', 'ab12cd34']]);
    assert.equal(t.calls.terminal[0][3], t.session.cwd);
    assert.equal(t.calls.claude.length, 1, 'the saved session is continued in the background once, then attached');
    assert.deepEqual([t.calls.window, t.calls.move, t.calls.pickedFolder], [[], [], []]);
  } finally {
    t.cleanup();
  }
});

test('closing the notification does nothing: no terminal, no move, no window request, no claude call', async () => {
  const t = question();
  try {
    await t.handoff.offerOtherFolder(t.session);
    nothingHappened(t.calls);
    assert.equal(t.fake.state.messages.length, 1, 'and nothing is said afterwards');
  } finally {
    t.cleanup();
  }
});

test('no answer within the timeout does nothing, and a late click from the bell only says the question expired', async () => {
  const t = question({ deps: { askTimeoutMs: 30 } });
  try {
    let click;
    const shown = [];
    t.fake.vscode.window.showInformationMessage = (message) => {
      shown.push(message);
      return shown.length === 1 ? new Promise((resolve) => { click = resolve; }) : Promise.resolve(undefined);
    };
    await t.handoff.offerOtherFolder(t.session);
    nothingHappened(t.calls);
    for (const late of [OPEN_ITS_PROJECT, MOVE_HERE, ATTACH]) {
      click(late);
      await delay(20);
      nothingHappened(t.calls);
    }
    await waitFor(() => shown.some((m) => EXPIRED.test(m)), 'the expired notice');
    assert.deepEqual(t.fake.state.terminals, []);
    assert.deepEqual(t.fake.state.opened, []);
  } finally {
    t.cleanup();
  }
});

test('in a window without a folder Move to This Project is not offered; the other two still work', async () => {
  const t = question({ folders: false });
  try {
    t.fake.state.answers.push(OPEN_ITS_PROJECT);
    await t.handoff.offerOtherFolder(t.session);
    assert.deepEqual(t.fake.state.messages[0].items, [OPEN_ITS_PROJECT, ATTACH]);
    assert.equal(t.calls.window.length, 1);
  } finally {
    t.cleanup();
  }
});

test('a click on a button acts on the session as listed now: when it is in another folder meanwhile, nothing is done and the user is told', async () => {
  const t = question();
  try {
    const now = { ...t.session, cwd: path.join(t.session.cwd, '..', 'moved-meanwhile') };
    t.handoff.deps.data.sessions = [now];
    t.fake.state.answers.push(OPEN_ITS_PROJECT);
    await t.handoff.offerOtherFolder(t.session);
    nothingHappened(t.calls);
    assert.ok(t.fake.state.messages.some((m) => /is in .*moved-meanwhile now; open it again from the list\./.test(m.message)));
  } finally {
    t.cleanup();
  }
});

test('a failing action is reported, never thrown', async () => {
  const t = question({ deps: { inFolderWindow: async () => { throw new Error('window refused'); } } });
  try {
    t.fake.state.answers.push(OPEN_ITS_PROJECT);
    await t.handoff.offerOtherFolder(t.session);
    assert.ok(t.fake.state.messages.some((m) => m.level === 'error' && /Could not open "Fix the login bug": window refused/.test(m.message)));
  } finally {
    t.cleanup();
  }
});

test('the other otherFolderOpen modes are unchanged: folderWindow asks the folder\'s window, move moves and opens, currentWindow attaches and offers the move', async () => {
  const modes = [
    ['folderWindow', (c) => { assert.equal(c.window.length, 1); assert.deepEqual([c.move, c.terminal], [[], []]); }],
    ['move', (c) => { assert.deepEqual(c.move, [[SESSION_ID, { click: true, open: true }]]); assert.deepEqual([c.window, c.terminal], [[], []]); }],
    ['currentWindow', (c) => { assert.equal(c.terminal.length, 1); assert.deepEqual([c.window, c.move], [[], []]); }],
  ];
  for (const [mode, check] of modes) {
    const t = question();
    try {
      t.fake.state.userSettings['familiar.otherFolderOpen'] = mode;
      await t.handoff.openInChatPanel(t.session);
      check(t.calls);
      const offers = t.fake.state.messages.filter((m) => m.items.includes('Change Directory…'));
      assert.equal(offers.length, mode === 'currentWindow' ? 1 : 0, `${mode}: the move offer only for currentWindow`);
      assert.equal(t.fake.state.messages.some((m) => m.items.includes(OPEN_ITS_PROJECT)), false, `${mode}: the three-button question is ask only`);
    } finally {
      t.cleanup();
    }
  }
});

test('ask (the default) through Open shows the question and starts nothing until it is answered', async () => {
  const t = question();
  try {
    await t.handoff.openInChatPanel(t.session);
    await waitFor(() => t.fake.state.messages.length === 1, 'the question');
    assert.deepEqual(t.fake.state.messages[0].items, [OPEN_ITS_PROJECT, MOVE_HERE, ATTACH]);
    nothingHappened(t.calls);
  } finally {
    t.cleanup();
  }
});

// ---------- a move only moves, then both lists refresh ----------

/** A Moving over stubbed claude calls: each /cd takes a moment, lists the session in the target, and is recorded in `events` with every refresh and open. */
function movingWithEvents(t, events) {
  const { Moving } = require('../../src/vscode/moving');
  const rows = [];
  const target = path.join(path.dirname(t.session.cwd), 'target-folder');
  fs.mkdirSync(target, { recursive: true });
  const moving = new Moving({
    life: { disposed: false, sleep: () => delay(5) },
    agents: { list: async () => rows },
    runClaude: async (args) => {
      await delay(15);
      const folder = args[args.indexOf('--') + 1].slice('/cd '.length);
      events.push(`cd ${args[1].slice(-2)}`);
      rows.push({ kind: 'interactive', sessionId: args[1], cwd: folder, name: 'moved' });
      return '';
    },
    runJob: async () => '',
    stopJob: async () => true,
    handoff: { handing: new Set(), finish() {}, handToPanel: async () => { events.push('open'); } },
    globalState: { get: () => true, update: async () => undefined },
    refresh: () => events.push('refresh'),
    knownFolders: () => [],
  });
  const sessions = [1, 2, 3].map((n) => ({ sessionId: sid(n), cwd: t.session.cwd, title: `S${n}` }));
  return { moving, sessions, target };
}

test('a move refreshes both lists once, after every session of it has settled, and does not open anything', async () => {
  const t = handoffs();
  t.fake.state.folders.push(__dirname);
  try {
    const events = [];
    const { moving, sessions, target } = movingWithEvents(t, events);
    await moving.moveMany(sessions, target, { ask: 'running' });
    assert.equal(events.length, 4);
    assert.deepEqual(events.slice(0, 3).sort(), ['cd 01', 'cd 02', 'cd 03']);
    assert.equal(events[3], 'refresh', 'one refresh, after the last move');
  } finally {
    t.cleanup();
  }
});

test('a move that opens the session (the Open question) refreshes first and opens afterwards, and a move that fails still refreshes', async () => {
  const t = handoffs();
  t.fake.state.folders.push(__dirname);
  t.fake.state.claudeInstalled = true;
  try {
    const events = [];
    const { moving, sessions, target } = movingWithEvents(t, events);
    await moving.moveMany(sessions.slice(0, 1), target, { ask: 'running', here: true, open: true });
    assert.deepEqual(events, ['cd 01', 'refresh', 'open']);
    const failing = [];
    const second = movingWithEvents(t, failing);
    second.moving.deps.runClaude = async () => { throw Object.assign(new Error('/cd failed'), { code: 1 }); };
    await second.moving.moveMany(second.sessions.slice(0, 1), second.target, { ask: 'running' });
    assert.deepEqual(failing, ['refresh'], 'the list is read again even when nothing moved');
  } finally {
    t.cleanup();
  }
});

/** A saved session in a subfolder of this window's folder (listed in Projects under that folder), and the helpers to look at Projects. */
function inSubfolder(name, options = {}) {
  const sub = path.join(FOLDER, `sub-openflow-${name}`);
  fs.mkdirSync(sub, { recursive: true });
  const t = window({ tabLabel: TITLE, ...options });
  t.write(sub, sid(1));
  t.panelAccepts();
  const view = t.view('projects');
  const provider = view.options.treeDataProvider;
  const nodes = async () => provider.getChildren();
  return {
    ...t,
    sub,
    session: { sessionId: sid(1), cwd: sub, title: TITLE },
    showProjects: () => { view.visible = true; view.visibility.fire({ visible: true }); },
    inSubfolderNode: async () => (await nodes()).find((n) => n.folder && n.folder.path === sub),
    inFolderRow: async () => (await nodes()).find((n) => n.session && n.session.sessionId === sid(1) && n.session.cwd === FOLDER),
    cleanup() {
      t.cleanup();
      removeTreeBestEffort(sub);
    },
  };
}

/** Run `act`, then wait until Projects shows the session in this window's folder and no longer under the subfolder (no manual Refresh), and check nothing was opened. */
async function movesAndRefreshes(t, act) {
  t.showProjects();
  await waitFor(() => t.inSubfolderNode(), 'the session under its subfolder in Projects');
  await act();
  await waitFor(async () => (await t.inFolderRow()) && !(await t.inSubfolderNode()), 'the moved row under its new folder');
  assert.equal(fs.existsSync(t.transcriptIn(FOLDER, sid(1))), true, 'moved');
  assert.equal(fs.existsSync(t.transcriptIn(t.sub, sid(1))), false);
  assert.deepEqual(t.run.fake.state.opened, [], 'no chat panel');
  assert.equal(t.run.fake.state.terminals.length, 0, 'no terminal');
  assert.deepEqual(t.messages('error'), []);
}

const asGroup = (t) => ({ folder: { section: 'projects', path: t.sub, label: 'sub', sessions: [t.session] } });

const ENTRY_POINTS = [
  ['the command Move to This Project', { answers: [] }, (t) => t.command('familiar.moveHere', { session: t.session })],
  ['the command Change Directory…', { quickPick: (items) => items.find((i) => i.folder === FOLDER) }, (t) => t.command('familiar.moveToFolder', { session: t.session })],
  ['the group batch Move All to This Project', { answers: ['Move'] }, (t) => t.command('familiar.group.moveHere', asGroup(t))],
  ['the group batch Move All to Folder…', { answers: ['Move'], quickPick: (items) => items.find((i) => i.folder === FOLDER) }, (t) => t.command('familiar.group.moveToFolder', asGroup(t))],
  ['a drop on a folder of this window', { answers: ['Move'] }, async (t) => {
    const controller = t.controller('projects');
    const transfer = dataTransfer();
    controller.handleDrag([{ session: t.session }], transfer);
    assert.ok(transfer.get(MIME));
    await controller.handleDrop({ folder: { path: FOLDER } }, transfer);
  }],
];

for (const [name, options, act] of ENTRY_POINTS) {
  test(`${name} moves the session without opening it, and Projects shows it under its new folder without a manual Refresh`, async () => {
    const t = inSubfolder(name.replace(/\W+/g, '-'), options);
    try {
      await movesAndRefreshes(t, () => act(t));
    } finally {
      t.cleanup();
    }
  });
}

test('a moved background session stays in Background, shown under its new folder after the refresh, and is not opened', async () => {
  const t = inSubfolder('background');
  try {
    t.rows.push(job(1, { cwd: t.sub, name: TITLE }));
    const background = t.view('background').options.treeDataProvider;
    const listed = async (cwd) => (await background.getChildren()).flatMap((n) => (n.children ? n.children() : [n])).find((n) => n.session && n.session.sessionId === sid(1) && n.session.cwd === cwd);
    await waitFor(() => listed(t.sub), 'the row under the subfolder');
    await t.command('familiar.moveHere', { session: { ...t.rows[0] } });
    await waitFor(() => listed(FOLDER), 'the row under its new folder, with no manual Refresh');
    assert.equal(t.rows.filter((r) => r.sessionId === sid(1)).length, 1, 'one job of the session stays');
    assert.deepEqual(t.run.fake.state.opened, []);
    assert.equal(t.run.fake.state.terminals.length, 0);
  } finally {
    t.cleanup();
  }
});

test('the Open question\'s Move to This Project moves and then opens the session, and Projects shows it under the folder', async () => {
  const t = inSubfolder('open-question', { answers: [MOVE_HERE] });
  try {
    t.showProjects();
    await waitFor(() => t.inSubfolderNode(), 'the session under its subfolder in Projects');
    await t.command('familiar.openInChatPanel', { session: t.session });
    await waitFor(() => t.run.fake.state.opened.length === 1, 'the chat panel');
    assert.deepEqual(t.run.fake.state.opened, [`vscode://anthropic.claude-code/open?session=${sid(1)}`]);
    await waitFor(async () => (await t.inFolderRow()) && !(await t.inSubfolderNode()), 'the moved row under its new folder');
    assert.deepEqual(t.messages('error'), []);
  } finally {
    t.cleanup();
  }
});

test('otherFolderOpen = move still moves and opens on a click', async () => {
  const t = inSubfolder('mode-move', { settings: { 'familiar.otherFolderOpen': 'move' }, answers: ['Move Here'] });
  try {
    await t.command('familiar.openInChatPanel', { session: t.session });
    await waitFor(() => t.run.fake.state.opened.length === 1, 'the chat panel');
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER, sid(1))), true);
  } finally {
    t.cleanup();
  }
});
