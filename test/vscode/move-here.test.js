'use strict';
// Move to This Folder (familiar.moveHere) and familiar.otherFolderOpen = move, driven through the fake editor.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { FakeTabInputWebview } = require('./fake-vscode');
const { activateExtension, waitFor } = require('./harness');

const SESSION_ID = '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
const OTHER_ID = '1e8d2a3f-4b5c-4d6e-9f70-8b9c0d1e2f30';
const JOB_ID = 'ab12cd34';
const DEAD_PID = 2147483646;
const FOLDER = path.join(__dirname);
const SECOND_FOLDER = path.join(__dirname, '..');
const TITLE = 'Fix the login bug';
const AGENTS = 'agents --json --all';
const CHAT_TAB = 'claudeVSCodePanel';
const PANEL_URL = (id) => `vscode://anthropic.claude-code/open?session=${id}`;

/** Replace `host.run` with a recorder that answers the agents listing with `listing()`. */
function stubRun(listing = () => []) {
  const { host } = require('../../src/core');
  const original = host.run;
  const calls = [];
  host.run = async (file, args) => {
    calls.push(args);
    return args.join(' ') === AGENTS ? JSON.stringify(listing()) : '';
  };
  return {
    calls,
    jobCalls: () => calls.filter((a) => ['stop', 'rm'].includes(a[0])),
    restore: () => { host.run = original; },
  };
}

const encode = (dir) => dir.replace(/[^A-Za-z0-9]/g, '-');

/** The window under test: a fresh extension, a folder of another project, and its transcript on disk. */
function setup({ listing, folders = [FOLDER], settings = {}, ...options } = {}) {
  const stub = stubRun(listing);
  const run = activateExtension({
    settings: { 'familiar.claudePath': process.execPath, ...settings }, folders, claudeInstalled: true, ...options,
  });
  const elsewhere = path.join(run.scratch, 'other-project');
  const projects = path.join(run.configDir, 'projects');
  const transcriptIn = (cwd, id = SESSION_ID) => path.join(projects, encode(cwd), `${id}.jsonl`);
  const write = (cwd, id = SESSION_ID) => {
    fs.mkdirSync(path.join(projects, encode(cwd), id), { recursive: true });
    fs.writeFileSync(path.join(projects, encode(cwd), id, 'note.txt'), 'side file');
    fs.writeFileSync(transcriptIn(cwd, id), [
      JSON.stringify({ type: 'user', cwd, message: { role: 'user', content: 'hello' } }),
      JSON.stringify({ type: 'assistant', cwd: path.join(cwd, 'sub'), message: { role: 'assistant', content: [{ type: 'text', text: 'hi' }] } }),
    ].join('\n') + '\n');
  };
  const session = (over = {}) => ({ sessionId: SESSION_ID, cwd: elsewhere, title: TITLE, ...over });
  const command = (id, arg) => run.fake.vscode.commands.executeCommand(id, arg);
  const messages = (level) => run.fake.state.messages.filter((m) => m.level === level);
  /** The chat panel takes the session: a new chat tab with its title appears. */
  const panelAccepts = (label = TITLE) => {
    run.fake.vscode.env.openExternal = async (uri) => {
      run.fake.state.opened.push(String(uri));
      run.fake.state.tabGroups.push({ viewColumn: 1, tabs: [{ label, input: new FakeTabInputWebview(CHAT_TAB) }] });
      return true;
    };
  };
  const trashed = () => fs.existsSync(path.join(run.configDir, 'trash')) ? fs.readdirSync(path.join(run.configDir, 'trash')) : [];
  return {
    run, stub, elsewhere, session, command, messages, panelAccepts, transcriptIn, write, trashed,
    cleanup() {
      stub.restore();
      run.cleanup();
    },
  };
}

const unchanged = (t) => {
  assert.equal(fs.existsSync(t.transcriptIn(t.elsewhere)), true, 'the original stays where it was');
  assert.equal(fs.existsSync(t.transcriptIn(FOLDER)), false, 'nothing was created in this folder');
  assert.deepEqual(t.trashed(), []);
};

// ---------- happy path ----------

test('Move to This Folder: copies the conversation here with its cwd updated, trashes the original, opens the chat panel', async () => {
  const t = setup();
  try {
    t.write(t.elsewhere);
    t.panelAccepts();
    await t.command('familiar.moveHere', { session: t.session() });
    const lines = fs.readFileSync(t.transcriptIn(FOLDER), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => l.cwd), [FOLDER, FOLDER], 'the folder and its subfolder both point at this folder');
    assert.equal(lines[0].message.content, 'hello', 'the conversation itself is untouched');
    assert.equal(fs.readFileSync(path.join(path.dirname(t.transcriptIn(FOLDER)), SESSION_ID, 'note.txt'), 'utf8'), 'side file');
    assert.equal(fs.existsSync(t.transcriptIn(t.elsewhere)), false);
    assert.equal(t.trashed().length, 1, 'the original is in Familiar\'s trash');
    assert.deepEqual(t.run.fake.state.opened, [PANEL_URL(SESSION_ID)], 'opened in the chat panel by the documented URL');
    assert.deepEqual(t.stub.jobCalls(), [], 'a saved session has no agent-view row to stop or remove');
    assert.deepEqual(t.messages('warning'), [], 'no question for an explicit command on an idle session');
    assert.deepEqual(t.messages('error'), []);
    assert.ok(t.run.fake.state.status.some((s) => /moved "Fix the login bug" to vscode \(2 of 2 records updated\)/.test(s)), t.run.fake.state.status.join('|'));
  } finally {
    t.cleanup();
  }
});

test('Move to This Folder from the palette lists only sessions of other folders, and removes the agent-view row afterwards', async () => {
  const rows = [];
  const t = setup({ listing: () => rows });
  try {
    t.write(t.elsewhere);
    rows.push(
      { kind: 'background', id: JOB_ID, sessionId: SESSION_ID, cwd: t.elsewhere, name: TITLE, state: 'done' },
      { kind: 'background', id: 'cd34ef56', sessionId: OTHER_ID, cwd: FOLDER, name: 'Belongs here', state: 'done' },
    );
    t.panelAccepts();
    t.run.fake.state.quickPick = (items) => {
      t.picked = items.map((i) => i.label);
      return items[0];
    };
    const provider = t.run.fake.state.views['familiar.background'].options.treeDataProvider;
    await waitFor(async () => (await provider.getChildren()).length > 0, 'the listed rows');
    await t.command('familiar.moveHere');
    assert.deepEqual(t.picked, [TITLE], 'the session of this folder is not offered');
    assert.deepEqual(t.stub.jobCalls(), [['rm', JOB_ID]], 'the stopped row is removed, not stopped');
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER)), true);
  } finally {
    t.cleanup();
  }
});

test('a running background session asks first; declining stops and moves nothing, confirming stops it, moves it and removes its row', async () => {
  const rows = [{ kind: 'background', id: JOB_ID, sessionId: SESSION_ID, cwd: null, name: TITLE, pid: DEAD_PID, state: 'working' }];
  const t = setup({ listing: () => rows });
  try {
    rows[0].cwd = t.elsewhere;
    t.write(t.elsewhere);
    t.panelAccepts();
    await t.command('familiar.moveHere', { session: t.session({ kind: 'background', id: JOB_ID, pid: DEAD_PID, name: TITLE }) });
    const ask = t.messages('warning')[0];
    assert.match(ask.message, /"Fix the login bug" is running in the background/);
    assert.deepEqual(ask.items, ['Stop and Move']);
    assert.match(ask.detail, /From: .*other-project/);
    assert.match(ask.detail, new RegExp(`To: ${FOLDER.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}`));
    assert.match(ask.detail, /process is stopped first/);
    unchanged(t);
    assert.deepEqual(t.stub.jobCalls(), [], 'declined: nothing was stopped');
    t.run.fake.state.answers.push('Stop and Move');
    await t.command('familiar.moveHere', { session: t.session({ kind: 'background', id: JOB_ID, pid: DEAD_PID, name: TITLE }) });
    assert.deepEqual(t.stub.jobCalls(), [['stop', JOB_ID], ['rm', JOB_ID]], 'stop first, then the move, then the row goes');
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER)), true);
    assert.equal(fs.existsSync(t.transcriptIn(t.elsewhere)), false);
  } finally {
    t.cleanup();
  }
});

test('with several folders open the user picks the target; cancelling the pick changes nothing', async () => {
  const t = setup({ folders: [FOLDER, SECOND_FOLDER] });
  try {
    t.write(t.elsewhere);
    t.panelAccepts();
    t.run.fake.state.quickPick = () => undefined;
    await t.command('familiar.moveHere', { session: t.session() });
    unchanged(t);
    t.run.fake.state.quickPick = (items) => {
      t.items = items;
      return items.find((i) => i.folder === SECOND_FOLDER);
    };
    await t.command('familiar.moveHere', { session: t.session() });
    assert.deepEqual(t.items.map((i) => i.description), [FOLDER, SECOND_FOLDER]);
    assert.equal(fs.existsSync(t.transcriptIn(SECOND_FOLDER)), true, 'moved into the folder that was picked');
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER)), false);
  } finally {
    t.cleanup();
  }
});

test('with one folder open there is no pick', async () => {
  const t = setup();
  try {
    t.write(t.elsewhere);
    t.panelAccepts();
    t.run.fake.state.quickPick = () => { throw new Error('no pick expected'); };
    await t.command('familiar.moveHere', { session: t.session() });
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER)), true);
  } finally {
    t.cleanup();
  }
});

test('when the chat panel refuses the moved session it opens in a terminal instead', async () => {
  const t = setup();
  try {
    t.write(t.elsewhere);
    t.run.fake.vscode.env.openExternal = async () => false;
    await t.command('familiar.moveHere', { session: t.session() });
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER)), true, 'the move itself stands');
    await waitFor(() => t.run.fake.state.terminals.length > 0, 'the terminal');
    assert.ok(t.run.fake.state.status.some((s) => /could not open "Fix the login bug"; opened in a terminal instead/.test(s)));
  } finally {
    t.cleanup();
  }
});

// ---------- refusals ----------

const PANEL_CASES = [
  ['a chat panel of this window', { inPanel: true }, /is open in a chat panel of this window\. Close it there first/],
  ['a chat panel of another window', { inOtherWindow: true }, /is open in a chat panel of another window\. Close it there first/],
];
for (const [where, flags, message] of PANEL_CASES) {
  test(`Move to This Folder refuses while the session is open in ${where}, and changes nothing`, async () => {
    const rows = [];
    const t = setup({ listing: () => rows });
    try {
      t.write(t.elsewhere);
      rows.push({ kind: 'interactive', sessionId: SESSION_ID, cwd: t.elsewhere, name: TITLE, pid: DEAD_PID, ...flags });
      await t.command('familiar.moveHere', { session: t.session() });
      assert.match(t.messages('warning')[0].message, message);
      unchanged(t);
      assert.deepEqual(t.stub.jobCalls(), []);
      assert.deepEqual(t.run.fake.state.opened, []);
    } finally {
      t.cleanup();
    }
  });
}

test('Move to This Folder refuses while the session runs in a terminal', async () => {
  const rows = [];
  const t = setup({ listing: () => rows });
  try {
    t.write(t.elsewhere);
    rows.push({ kind: 'interactive', sessionId: SESSION_ID, cwd: t.elsewhere, name: TITLE, pid: DEAD_PID });
    await t.command('familiar.moveHere', { session: t.session() });
    assert.match(t.messages('warning')[0].message, /is running in a terminal \(pid \d+\)\. Close it first/);
    unchanged(t);
  } finally {
    t.cleanup();
  }
});

test('Move to This Folder refuses when this folder already has the session, saying nothing was changed', async () => {
  const t = setup();
  try {
    t.write(t.elsewhere);
    fs.mkdirSync(path.dirname(t.transcriptIn(FOLDER)), { recursive: true });
    fs.writeFileSync(t.transcriptIn(FOLDER), 'already here\n');
    await t.command('familiar.moveHere', { session: t.session() });
    assert.match(t.messages('error')[0].message, /Could not move "Fix the login bug": the target folder already has this session\. Nothing was changed\./);
    assert.equal(fs.readFileSync(t.transcriptIn(FOLDER), 'utf8'), 'already here\n');
    assert.equal(fs.existsSync(t.transcriptIn(t.elsewhere)), true);
    assert.deepEqual(t.trashed(), []);
    assert.deepEqual(t.run.fake.state.opened, []);
  } finally {
    t.cleanup();
  }
});

test('Move to This Folder says so when the session already belongs to a folder of this window, or no folder is open, or its id is invalid', async () => {
  const t = setup();
  try {
    await t.command('familiar.moveHere', { session: t.session({ cwd: FOLDER }) });
    assert.match(t.messages('info')[0].message, /already belongs to a folder of this window/);
    await t.command('familiar.moveHere', { session: t.session({ sessionId: 'not-a-uuid' }) });
    assert.match(t.messages('error')[0].message, /no valid session id or folder/);
    await t.command('familiar.moveHere', { session: t.session({ cwd: 'relative/dir' }) });
    assert.equal(t.messages('error').length, 2);
    assert.deepEqual(t.run.fake.state.opened, []);
  } finally {
    t.cleanup();
  }
});

test('Move to This Folder asks to open a folder first when the window has none', async () => {
  const t = setup({ folders: [] });
  try {
    t.write(t.elsewhere);
    await t.command('familiar.moveHere', { session: t.session() });
    assert.match(t.messages('info')[0].message, /Open a folder first/);
    assert.equal(fs.existsSync(t.transcriptIn(t.elsewhere)), true);
  } finally {
    t.cleanup();
  }
});

test('a running background session that does not stop is not moved', async () => {
  const rows = [];
  const t = setup({ listing: () => rows, answers: ['Stop and Move'] });
  try {
    t.write(t.elsewhere);
    // This test process is alive for the whole run: its "stop" never takes effect, so the wait for exit must give up.
    rows.push({ kind: 'background', id: JOB_ID, sessionId: SESSION_ID, cwd: t.elsewhere, name: TITLE, pid: process.pid, state: 'working' });
    const { host } = require('../../src/core');
    const wait = host.waitForExit;
    host.waitForExit = async () => false;
    try {
      await t.command('familiar.moveHere', { session: t.session({ kind: 'background', id: JOB_ID, pid: process.pid, name: TITLE }) });
    } finally {
      host.waitForExit = wait;
    }
    assert.deepEqual(t.stub.jobCalls(), [['stop', JOB_ID]], 'stopped, but it did not end: no rm and no move');
    assert.match(t.messages('warning').at(-1).message, /did not stop, so it was not moved/);
    unchanged(t);
  } finally {
    t.cleanup();
  }
});

// ---------- familiar.otherFolderOpen = move ----------

test('a click on another folder\'s session with otherFolderOpen = move confirms once, naming both folders, and then moves without asking', async () => {
  const t = setup({ settings: { 'familiar.otherFolderOpen': 'move' }, answers: [] });
  try {
    t.write(t.elsewhere);
    t.write(t.elsewhere, OTHER_ID);
    t.panelAccepts();
    await t.command('familiar.open', { session: t.session() });
    const ask = t.messages('warning')[0];
    assert.match(ask.message, /Move "Fix the login bug" to this folder\?/);
    assert.deepEqual(ask.items, ['Move Here']);
    assert.ok(ask.detail.includes(`From: ${t.elsewhere}`) && ask.detail.includes(`To: ${FOLDER}`), ask.detail);
    assert.match(ask.detail, /This is asked once\./);
    unchanged(t);
    assert.equal(t.run.context.globalState.get('familiar.moveConfirmed'), undefined, 'declining remembers nothing');
    t.run.fake.state.answers.push('Move Here');
    await t.command('familiar.open', { session: t.session() });
    assert.equal(t.messages('warning').length, 2, 'asked again after a decline');
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER)), true);
    assert.equal(t.run.context.globalState.get('familiar.moveConfirmed'), true);
    t.panelAccepts('Second chat');
    await t.command('familiar.open', { session: t.session({ sessionId: OTHER_ID, title: 'Second chat' }) });
    assert.equal(t.messages('warning').length, 2, 'the second click does not ask');
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER, OTHER_ID)), true);
    assert.deepEqual(t.run.fake.state.opened, [PANEL_URL(SESSION_ID), PANEL_URL(OTHER_ID)]);
  } finally {
    t.cleanup();
  }
});

test('with the default otherFolderOpen a click still opens a terminal and moves nothing', async () => {
  const t = setup();
  try {
    t.write(t.elsewhere);
    await t.command('familiar.open', { session: t.session() });
    await waitFor(() => t.run.fake.state.terminals.length > 0, 'the terminal');
    unchanged(t);
    assert.deepEqual(t.messages('warning'), []);
    assert.deepEqual(t.run.fake.state.opened, []);
  } finally {
    t.cleanup();
  }
});

// ---------- menu ----------

test('the context value of a row ends in .elsewhere exactly when its folder is not an open one', async () => {
  const rows = [
    { kind: 'background', id: JOB_ID, sessionId: SESSION_ID, cwd: '', name: 'Elsewhere', state: 'done' },
    { kind: 'background', id: 'cd34ef56', sessionId: OTHER_ID, cwd: FOLDER, name: 'Here', state: 'done' },
    { kind: 'background', id: 'ef56ab78', sessionId: '2f9e3b40-5c6d-4e7f-80a1-9c0d1e2f3a41', cwd: path.join(FOLDER, 'sub'), name: 'Below', state: 'working', pid: DEAD_PID },
  ];
  const t = setup({ listing: () => rows });
  try {
    rows[0].cwd = t.elsewhere;
    // A background row without a transcript and without a process is an empty chat and is not shown.
    t.write(t.elsewhere, SESSION_ID);
    t.write(FOLDER, OTHER_ID);
    const provider = t.run.fake.state.views['familiar.background'].options.treeDataProvider;
    const items = await waitFor(async () => {
      const groups = await provider.getChildren();
      const all = groups.flatMap((g) => g.children());
      return all.length === 3 && all;
    }, 'the three rows');
    const by = Object.fromEntries(items.map((i) => [i.session.name, i.contextValue]));
    assert.equal(by.Elsewhere, 'background.bg.stopped.groupable.elsewhere');
    assert.equal(by.Here, 'background.bg.stopped.groupable');
    assert.equal(by.Below, 'background.bg.running.groupable.elsewhere', 'a subfolder is not the folder the panel resumes');
  } finally {
    t.cleanup();
  }
});
