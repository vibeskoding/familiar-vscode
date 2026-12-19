'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createFake, installFake, REPO } = require('./fake-vscode');
const { waitFor } = require('./harness');

const SESSION_ID = '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
const OTHER_SESSION_ID = '1e8d2a3f-4b5c-4d6e-9f70-8b9c0d1e2f30';
const JOB_ID = 'ab12cd34';
const DEAD_PID = 2147483646;
const TITLE = 'Fix the login bug';

/** A scratch Claude config folder with one saved session, the Deletion class bound to a fresh fake, and its recordings. */
function setup(options = {}) {
  fs.mkdirSync(path.join(REPO, '.cache'), { recursive: true });
  const scratch = fs.mkdtempSync(path.join(REPO, '.cache', 'test-vscode-'));
  const previous = process.env.CLAUDE_CONFIG_DIR;
  const configDir = path.join(scratch, 'claude-config');
  process.env.CLAUDE_CONFIG_DIR = configDir;
  const fake = createFake(options);
  const hook = installFake(fake);
  const { Deletion, blockReason } = require(path.join(REPO, 'src', 'vscode', 'deletion.js'));
  const { model } = require(path.join(REPO, 'src', 'core'));
  const cwd = path.join(scratch, 'project');
  const projectDir = path.join(configDir, 'projects', model.encodeProjectDir(cwd));
  const transcript = path.join(projectDir, `${SESSION_ID}.jsonl`);
  const sessionDir = path.join(projectDir, SESSION_ID);
  fs.mkdirSync(sessionDir, { recursive: true });
  fs.writeFileSync(transcript, '{"type":"user"}\n');
  fs.writeFileSync(path.join(sessionDir, 'note.txt'), 'note');
  const calls = { claude: [], confirm: [], refresh: 0, forgotten: [] };
  let rows = [];
  let confirmAnswer = true;
  const deletion = new Deletion({
    agents: { list: async () => rows },
    cwdFor: (s) => s.cwd,
    runClaude: async (args) => { calls.claude.push(args); return ''; },
    confirm: async (message, detail, button) => { calls.confirm.push({ message, detail, button }); return confirmAnswer; },
    stopJob: async (r) => { calls.claude.push(['stop', r.id]); return true; },
    refresh: () => { calls.refresh += 1; },
    forget: (s) => calls.forgotten.push(s.sessionId),
  });
  return {
    fake, deletion, blockReason, calls, scratch, configDir, cwd, transcript, sessionDir,
    session: { sessionId: SESSION_ID, cwd, title: TITLE },
    setRows: (r) => { rows = r; },
    setConfirm: (answer) => { confirmAnswer = answer; },
    exists: (p) => fs.existsSync(p),
    cleanup() {
      hook.uninstall();
      if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = previous;
      fs.rmSync(scratch, { recursive: true, force: true });
    },
  };
}

const messages = (t, level) => t.fake.state.messages.filter((m) => m.level === level);
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('blockReason names where a running session lives and tells the user to stop it first', () => {
  const t = setup();
  try {
    assert.match(t.blockReason([{ inPanel: true }], 'A'), /"A" is running in a chat panel of this window\. Stop it first/);
    assert.match(t.blockReason([{ inOtherWindow: true }], 'A'), /chat panel of another window/);
    assert.match(t.blockReason([{ kind: 'interactive', pid: 4242 }], 'A'), /terminal \(pid 4242\)/);
    assert.match(t.blockReason([{ kind: 'background', pid: 4242 }], 'A'), /the background \(pid 4242\)/);
    assert.equal(t.blockReason([], 'A'), undefined);
    assert.equal(t.blockReason([{ kind: 'background' }], 'A'), undefined, 'a stopped background row does not block');
    assert.equal(t.blockReason([{ kind: 'interactive' }], 'A'), undefined, 'no pid: not running');
  } finally {
    t.cleanup();
  }
});

test('delete is refused while the session runs in a panel, another window, a terminal or the background, and nothing moves', async () => {
  const t = setup();
  try {
    const running = [{ inPanel: true }, { inOtherWindow: true }, { kind: 'interactive', pid: process.pid },
      { kind: 'background', id: JOB_ID, pid: process.pid }];
    for (const row of running) {
      t.setRows([{ sessionId: SESSION_ID, ...row }]);
      await t.deletion.run(t.session);
    }
    assert.equal(messages(t, 'warning').length, running.length);
    assert.ok(messages(t, 'warning').every((m) => /Stop it first/.test(m.message)));
    assert.equal(t.calls.confirm.length, 0, 'no delete dialog for a running session');
    assert.deepEqual(t.calls.claude, [], 'nothing is stopped on the way');
    assert.equal(t.exists(t.transcript), true);
  } finally {
    t.cleanup();
  }
});

test('a running background session offers a Stop button that only stops; nothing is deleted', async () => {
  const t = setup({ answers: ['Stop'] });
  try {
    t.setRows([{ sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, cwd: t.cwd }]);
    await t.deletion.run(t.session);
    const [warning] = messages(t, 'warning');
    assert.deepEqual(warning.items, ['Stop']);
    assert.deepEqual(t.calls.claude, [['stop', JOB_ID]], 'stop only, no rm');
    assert.equal(t.calls.confirm.length, 0);
    assert.equal(t.exists(t.transcript), true);
    assert.ok(messages(t, 'info').some((m) => /Run Delete Permanently again/.test(m.message)));
  } finally {
    t.cleanup();
  }
});

test('dismissing the Stop dialog stops nothing, and a panel or terminal row never gets a Stop button', async () => {
  const t = setup({ answers: [] });
  try {
    t.setRows([{ sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, cwd: t.cwd }]);
    await t.deletion.run(t.session);
    assert.deepEqual(t.calls.claude, []);
    t.setRows([{ sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, inPanel: true }]);
    await t.deletion.run(t.session);
    t.setRows([{ sessionId: SESSION_ID, kind: 'background', id: '--all', pid: DEAD_PID }]);
    await t.deletion.run(t.session);
    assert.deepEqual(messages(t, 'warning').slice(1).map((m) => m.items), [[], []]);
    assert.deepEqual(t.calls.claude, []);
  } finally {
    t.cleanup();
  }
});

test('delete refuses an invalid session id or a relative folder before touching anything', async () => {
  const t = setup();
  try {
    await t.deletion.run({ sessionId: '../../etc', cwd: t.cwd, title: 'x' });
    await t.deletion.run({ sessionId: SESSION_ID, cwd: 'relative/dir', title: 'x' });
    await t.deletion.run({ sessionId: undefined, cwd: t.cwd, title: 'x' });
    assert.equal(messages(t, 'error').length, 3);
    assert.equal(t.calls.confirm.length, 0);
    assert.equal(t.exists(t.transcript), true);
  } finally {
    t.cleanup();
  }
});

test('the confirm dialog shows the dry run: file count, trash folder and each item; cancelling moves nothing', async () => {
  const t = setup();
  try {
    t.setConfirm(false);
    await t.deletion.run(t.session);
    const [ask] = t.calls.confirm;
    assert.equal(ask.button, 'Delete Permanently');
    assert.match(ask.message, new RegExp(`Delete "${TITLE}" permanently\\?`));
    assert.ok(ask.detail.includes(path.join(t.configDir, 'trash')), 'names the trash folder');
    assert.match(ask.detail, /2 file\(s\) move to/);
    assert.match(ask.detail, /transcript/);
    assert.equal(t.exists(t.transcript), true);
    assert.equal(t.exists(t.sessionDir), true);
    assert.equal(t.calls.claude.length, 0);
    assert.equal(t.calls.forgotten.length, 0);
  } finally {
    t.cleanup();
  }
});

test('confirmed delete moves the files, forgets the row and offers Restore; pressing it brings everything back', async () => {
  const t = setup({ answers: ['Restore'] });
  try {
    await t.deletion.run(t.session);
    assert.equal(t.exists(t.transcript), false);
    assert.equal(t.exists(t.sessionDir), false);
    assert.deepEqual(t.calls.forgotten, [SESSION_ID]);
    assert.ok(t.calls.refresh >= 1);
    const note = messages(t, 'info').find((m) => m.items.includes('Restore'));
    assert.ok(note, 'a notification with a Restore button');
    assert.match(note.message, new RegExp(`Deleted "${TITLE}"`));
    await waitFor(() => t.exists(t.transcript) && messages(t, 'info').some((m) => m.message === `Restored "${TITLE}".`), 'the restore');
    assert.equal(t.exists(t.transcript), true, 'restored');
    assert.equal(fs.readFileSync(path.join(t.sessionDir, 'note.txt'), 'utf8'), 'note');
    assert.ok(messages(t, 'info').some((m) => m.message === `Restored "${TITLE}".`));
  } finally {
    t.cleanup();
  }
});

test('a stopped background row is removed from the agent view, never stopped, when the session is deleted', async () => {
  const t = setup();
  try {
    // Its state says it runs in the session's folder (no worktree of its own), so claude rm cannot delete a folder.
    fs.mkdirSync(path.join(t.configDir, 'jobs', JOB_ID), { recursive: true });
    fs.writeFileSync(path.join(t.configDir, 'jobs', JOB_ID, 'state.json'), JSON.stringify({ sessionId: SESSION_ID, cwd: t.cwd, bgIsolation: 'none' }));
    t.setRows([{ sessionId: SESSION_ID, kind: 'background', id: JOB_ID, cwd: t.cwd }]);
    await t.deletion.run(t.session);
    assert.deepEqual(t.calls.claude, [['rm', JOB_ID]]);
    assert.equal(t.exists(t.transcript), false);
    assert.equal(fs.existsSync(path.join(t.configDir, 'jobs', JOB_ID)), false, 'the job folder went to the trash');
  } finally {
    t.cleanup();
  }
});

test('a stopped background row without a readable state is not given to claude rm (it could own a worktree); its files still go', async () => {
  const t = setup();
  try {
    t.setRows([{ sessionId: SESSION_ID, kind: 'background', id: JOB_ID, cwd: t.cwd }]);
    await t.deletion.run(t.session);
    assert.deepEqual(t.calls.claude, []);
    assert.equal(t.exists(t.transcript), false);
  } finally {
    t.cleanup();
  }
});

test('a process that appears between the dialog and the move aborts the delete', async () => {
  const t = setup();
  try {
    let listings = 0;
    t.deletion.deps.agents.list = async () => {
      listings += 1;
      return listings === 1 ? [] : [{ sessionId: SESSION_ID, kind: 'interactive', pid: process.pid }];
    };
    await t.deletion.run(t.session);
    assert.equal(t.exists(t.transcript), true, 'executeDelete re-checked and refused');
    assert.ok(messages(t, 'error').some((m) => /Delete failed: .*still running/i.test(m.message)));
  } finally {
    t.cleanup();
  }
});

test('restoring over a recreated session is refused with the conflicting file named and nothing moved', async () => {
  const t = setup();
  try {
    await t.deletion.run(t.session);
    fs.mkdirSync(path.dirname(t.transcript), { recursive: true });
    fs.writeFileSync(t.transcript, 'new conversation');
    t.fake.state.quickPick = (items) => items[0];
    await t.deletion.pickAndRestore();
    const [failure] = messages(t, 'error').slice(-1);
    assert.match(failure.message, /Could not restore/);
    assert.match(failure.message, new RegExp(`${SESSION_ID}\\.jsonl`));
    assert.match(failure.message, /Nothing was moved/);
    assert.equal(fs.readFileSync(t.transcript, 'utf8'), 'new conversation', 'never overwritten');
    assert.equal(t.exists(t.sessionDir), false, 'nothing moved back');
  } finally {
    t.cleanup();
  }
});

test('Restore Deleted Session lists title, age and folder, newest first, and restores the pick', async () => {
  const t = setup();
  try {
    await t.deletion.pickAndRestore();
    assert.ok(messages(t, 'info').some((m) => m.message === 'No deleted session to restore.'));
    await t.deletion.run(t.session);
    let shown;
    t.fake.state.quickPick = (items) => { shown = items; return items[0]; };
    await t.deletion.pickAndRestore();
    assert.equal(shown.length, 1);
    assert.equal(shown[0].label, TITLE);
    assert.ok(shown[0].description.includes(t.cwd), 'folder shown');
    assert.equal(t.exists(t.transcript), true);
    assert.ok(t.calls.refresh >= 2, 'the views refresh after the restore');
    t.fake.state.quickPick = () => { throw new Error('nothing left to pick'); };
    await t.deletion.pickAndRestore();
    assert.ok(messages(t, 'info').filter((m) => m.message === 'No deleted session to restore.').length >= 2, 'a restored entry is no longer listed');
  } finally {
    t.cleanup();
  }
});

test('cancelling the Restore quick pick restores nothing', async () => {
  const t = setup();
  try {
    await t.deletion.run(t.session);
    t.fake.state.quickPick = () => undefined;
    await t.deletion.pickAndRestore();
    assert.equal(t.exists(t.transcript), false);
    await settle();
  } finally {
    t.cleanup();
  }
});

test('another session of the same folder is untouched by a delete', async () => {
  const t = setup();
  try {
    const sibling = path.join(path.dirname(t.transcript), `${OTHER_SESSION_ID}.jsonl`);
    fs.writeFileSync(sibling, '{"type":"user"}\n');
    await t.deletion.run(t.session);
    assert.equal(t.exists(sibling), true);
    assert.equal(t.exists(t.transcript), false);
  } finally {
    t.cleanup();
  }
});

test('the confirm dialog lists file history and the task list and says what stays', async () => {
  const t = setup();
  try {
    for (const dir of ['file-history', 'tasks']) {
      fs.mkdirSync(path.join(t.configDir, dir, SESSION_ID), { recursive: true });
      fs.writeFileSync(path.join(t.configDir, dir, SESSION_ID, 'a.txt'), 'x');
    }
    t.setConfirm(false);
    await t.deletion.run(t.session);
    const { detail } = t.calls.confirm[0];
    assert.match(detail, /file history/);
    assert.match(detail, /task list/);
    assert.match(detail, /4 file\(s\) move to/);
    assert.match(detail, /history\.jsonl\) also holds other sessions and stays/);
  } finally {
    t.cleanup();
  }
});
