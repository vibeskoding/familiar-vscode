'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createFake, installFake, REPO } = require('./fake-vscode');
const { waitFor } = require('./harness');
const { removeTreeBestEffort } = require('../support/remove-tree');

const SESSION_ID = '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
const OTHER_SESSION_ID = '1e8d2a3f-4b5c-4d6e-9f70-8b9c0d1e2f30';
const JOB_ID = 'ab12cd34';
const DEAD_PID = 2147483646;
const TITLE = 'Fix the login bug';
const RESTORE_TITLE = require(path.join(REPO, 'package.json')).contributes.commands.find((c) => c.command === 'familiar.restoreDeleted').title;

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
  const calls = { claude: [], confirm: [], refresh: 0, forgotten: [], order: [], listArgs: [], filesAtUnlock: [] };
  const handing = new Set();
  let lockTaken = false;
  let listing = () => [];
  let confirmAnswer = true;
  let onStop = () => true;
  const deletion = new Deletion({
    agents: { list: async (args) => { calls.listArgs.push(args); return listing(); } },
    handing,
    acquireLock: async () => {
      calls.order.push('lock');
      if (lockTaken) return undefined;
      return async () => { calls.order.push('unlock'); calls.filesAtUnlock.push(fs.existsSync(transcript)); };
    },
    jobRemoved: (id) => calls.order.push(`removed ${id}`),
    confirm: async (message, detail, button) => { calls.confirm.push({ message, detail, button }); return confirmAnswer; },
    stopJob: async (r) => { calls.claude.push(['stop', r.id]); calls.order.push('stop'); return onStop(r); },
    claim: async () => { calls.order.push('claim'); },
    refresh: () => { calls.refresh += 1; },
    forget: (s) => calls.forgotten.push(s.sessionId),
  });
  return {
    fake, deletion, blockReason, calls, scratch, configDir, cwd, transcript, sessionDir,
    session: { sessionId: SESSION_ID, cwd, title: TITLE },
    setRows: (r) => { listing = () => r; },
    /** `fn(n)` answers the n-th agents listing (1 = the one before the question). */
    setListing: (fn) => { let n = 0; listing = () => fn((n += 1)); },
    /** `fn(row)` runs when a job is stopped and returns whether it ended; it may change the machine, as a dying process does. */
    setStop: (fn) => { onStop = fn; },
    setConfirm: (answer) => { confirmAnswer = answer; },
    handing,
    /** Another window holds the session lock (acquireLock resolves undefined). */
    lockTakenByAnotherWindow: () => { lockTaken = true; },
    exists: (p) => fs.existsSync(p),
    cleanup() {
      hook.uninstall();
      if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = previous;
      removeTreeBestEffort(scratch);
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

test('delete is refused while the session runs in a panel, another window or a terminal, and nothing moves', async () => {
  const t = setup();
  try {
    const running = [{ inPanel: true }, { inOtherWindow: true }, { kind: 'interactive', pid: process.pid }];
    for (const row of running) {
      t.setRows([{ sessionId: SESSION_ID, ...row }]);
      await t.deletion.run(t.session);
    }
    assert.equal(messages(t, 'warning').length, running.length);
    assert.ok(messages(t, 'warning').every((m) => /Stop it first/.test(m.message)));
    assert.equal(t.calls.confirm.length, 0, 'no question for a session that runs where Familiar cannot stop it');
    assert.deepEqual(t.calls.claude, [], 'nothing is stopped on the way');
    assert.equal(t.exists(t.transcript), true);
  } finally {
    t.cleanup();
  }
});

test('a session that runs as a background job and anywhere else is refused: Stop and Delete needs every process to be a job Familiar can stop', async () => {
  const t = setup();
  try {
    const job = { sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, cwd: t.cwd };
    for (const rows of [[job, { sessionId: SESSION_ID, inPanel: true }], [job, { sessionId: SESSION_ID, kind: 'interactive', pid: process.pid }],
      [job, { sessionId: SESSION_ID, inOtherWindow: true }], [{ ...job, id: '--all' }]]) {
      t.setRows(rows);
      await t.deletion.run(t.session);
    }
    assert.equal(messages(t, 'warning').length, 4);
    assert.equal(t.calls.confirm.length, 0, 'no question, so no Stop button');
    assert.deepEqual(t.calls.claude, []);
    assert.equal(t.exists(t.transcript), true);
  } finally {
    t.cleanup();
  }
});

test('Delete on a running background job asks once, then cancels a waiting Remove, stops the job, lists again and deletes', async () => {
  const t = setup();
  try {
    fs.mkdirSync(path.join(t.configDir, 'jobs', JOB_ID), { recursive: true });
    fs.writeFileSync(path.join(t.configDir, 'jobs', JOB_ID, 'state.json'), JSON.stringify({ sessionId: SESSION_ID, cwd: t.cwd, bgIsolation: 'none' }));
    const running = { sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, cwd: t.cwd, state: 'blocked' };
    const listings = [];
    t.setListing((n) => { listings.push(n); return [n === 1 ? running : { ...running, pid: undefined, state: 'stopped' }]; });
    let filesAtStop;
    t.setStop(() => { filesAtStop = t.exists(t.transcript); return true; });
    await t.deletion.run(t.session);
    assert.equal(t.calls.confirm.length, 1, 'one question');
    const [ask] = t.calls.confirm;
    assert.equal(ask.message, `Stop and delete "${TITLE}"?`);
    assert.equal(ask.button, 'Stop and Delete');
    assert.match(ask.detail, /file\(s\) move to/);
    assert.match(ask.detail, /transcript/);
    assert.doesNotMatch(ask.detail, /Still busy/, 'an idle job loses nothing');
    assert.deepEqual(t.calls.order, ['claim', 'lock', 'stop', `removed ${JOB_ID}`, 'unlock'], 'the waiting Remove is cancelled before the stop; the session is locked until the files moved');
    assert.equal(filesAtStop, true, 'nothing is deleted before the job has stopped');
    assert.deepEqual(t.calls.claude, [['stop', JOB_ID]], 'only the stop: the row leaves with its job folder');
    assert.ok(listings.length >= 2, 'a fresh listing after the stop');
    assert.equal(t.exists(t.transcript), false);
    assert.deepEqual(t.calls.forgotten, [SESSION_ID]);
    assert.ok(messages(t, 'info').some((m) => m.items.includes('Restore')));
    assert.deepEqual(messages(t, 'warning'), []);
    assert.deepEqual(messages(t, 'error'), []);
  } finally {
    t.cleanup();
  }
});

test('the listing and the plan are taken again after the stop: a job that vanished while stopping does not fail the delete', async () => {
  const t = setup();
  try {
    const jobDir = path.join(t.configDir, 'jobs', JOB_ID);
    fs.mkdirSync(jobDir, { recursive: true });
    fs.writeFileSync(path.join(jobDir, 'state.json'), JSON.stringify({ sessionId: SESSION_ID, cwd: t.cwd, bgIsolation: 'none' }));
    const running = { sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, cwd: t.cwd, state: 'blocked' };
    t.setListing((n) => (n === 1 ? [running] : []));
    t.setStop(() => { fs.rmSync(jobDir, { recursive: true }); return true; });
    await t.deletion.run(t.session);
    assert.deepEqual(messages(t, 'error'), [], 'the plan of the first listing would have named the vanished job folder');
    assert.deepEqual(t.calls.claude, [['stop', JOB_ID]]);
    assert.equal(t.exists(t.transcript), false);
  } finally {
    t.cleanup();
  }
});

test('answering no, or closing the question, stops and deletes nothing and does not cancel a waiting Remove', async () => {
  const t = setup();
  try {
    t.setRows([{ sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, cwd: t.cwd }]);
    t.setConfirm(false);
    await t.deletion.run(t.session);
    assert.equal(t.calls.confirm.length, 1);
    assert.deepEqual(t.calls.order, [], 'no claim, no stop');
    assert.deepEqual(t.calls.claude, []);
    assert.equal(t.exists(t.transcript), true);
    assert.deepEqual(t.calls.forgotten, []);
    assert.deepEqual(messages(t, 'info'), []);
  } finally {
    t.cleanup();
  }
});

test('a job that is working or has background tasks is named in the question: stopping ends that work', async () => {
  const t = setup();
  try {
    t.setRows([{ sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, cwd: t.cwd, state: 'working' }]);
    t.setConfirm(false);
    await t.deletion.run(t.session);
    assert.match(t.calls.confirm[0].detail, /Still busy: it is working right now\. Stopping it ends that work and it is not restored\./);
    assert.match(t.calls.confirm[0].detail, /file\(s\) move to/, 'the plan is there too');
    assert.equal(t.calls.confirm[0].button, 'Stop and Delete');
    assert.deepEqual(t.calls.claude, []);
  } finally {
    t.cleanup();
  }
});

test('a job that does not stop: nothing is deleted and the user is told', async () => {
  const t = setup();
  try {
    t.setRows([{ sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, cwd: t.cwd }]);
    t.setStop(() => false);
    await t.deletion.run(t.session);
    assert.match(messages(t, 'error')[0].message, /^Could not stop "Fix the login bug", so nothing was deleted: the process did not stop/);
    assert.equal(t.exists(t.transcript), true);
    assert.deepEqual(t.calls.forgotten, []);
    assert.ok(t.calls.refresh >= 1, 'the views refresh');
  } finally {
    t.cleanup();
  }
});

test('after the stop, a process that still runs ends the delete: nothing moves and the message says where it runs', async () => {
  const t = setup();
  try {
    const running = { sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, cwd: t.cwd };
    for (const after of [{ ...running, pid: process.pid }, { sessionId: SESSION_ID, inPanel: true, kind: 'interactive', pid: process.pid }]) {
      t.setListing((n) => (n === 1 ? [running] : [after]));
      await t.deletion.run(t.session);
    }
    const warnings = messages(t, 'warning');
    assert.equal(warnings.length, 2);
    assert.match(warnings[0].message, /is stopped but was not deleted: "Fix the login bug" still runs in the background \(pid \d+\)\./);
    assert.match(warnings[1].message, /still runs in a chat panel of this window/);
    assert.equal(t.exists(t.transcript), true);
    assert.deepEqual(t.calls.forgotten, []);
  } finally {
    t.cleanup();
  }
});

test('after the stop, a new job of the session, or files the user was not shown, end the delete', async () => {
  const t = setup();
  try {
    const running = { sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, cwd: t.cwd };
    const stopped = { ...running, pid: undefined, state: 'stopped' };
    t.setListing((n) => (n === 1 ? [running] : [stopped, { sessionId: SESSION_ID, kind: 'background', id: 'cd34ef56', cwd: t.cwd }]));
    await t.deletion.run(t.session);
    assert.match(messages(t, 'warning')[0].message, /a new background job of "Fix the login bug" started while it was stopping/);
    // The dying process wrote a file-history folder that the plan the user saw did not hold.
    t.setListing((n) => (n === 1 ? [running] : [stopped]));
    t.setStop(() => {
      fs.mkdirSync(path.join(t.configDir, 'file-history', SESSION_ID), { recursive: true });
      fs.writeFileSync(path.join(t.configDir, 'file-history', SESSION_ID, 'a.txt'), 'x');
      return true;
    });
    await t.deletion.run(t.session);
    assert.match(messages(t, 'warning')[1].message, new RegExp(`its files changed while it was stopping \\(new: file-history/${SESSION_ID}\\)`));
    assert.equal(t.exists(t.transcript), true, 'nothing moved');
    assert.equal(fs.existsSync(path.join(t.configDir, 'file-history', SESSION_ID)), true);
    assert.deepEqual(t.calls.forgotten, []);
  } finally {
    t.cleanup();
  }
});

test('after the stop, a listing or a plan that fails ends the delete with the reason', async () => {
  const t = setup();
  try {
    const running = { sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, cwd: t.cwd };
    t.setListing((n) => { if (n === 1) return [running]; throw new Error('claude agents failed'); });
    await t.deletion.run(t.session);
    assert.match(messages(t, 'error')[0].message, /is stopped, but Delete cannot check that nothing else runs, so nothing was deleted: claude agents failed/);
    assert.equal(t.exists(t.transcript), true);
  } finally {
    t.cleanup();
  }
});

test('a session that cannot be planned is refused before anything is asked or stopped', async () => {
  const t = setup();
  const { trash } = require(path.join(REPO, 'src', 'core'));
  const original = trash.planDelete;
  try {
    trash.planDelete = async () => { throw new Error('boom'); };
    t.setRows([{ sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, cwd: t.cwd }]);
    await t.deletion.run(t.session);
    assert.equal(messages(t, 'error')[0].message, `Cannot delete "${TITLE}": boom`);
    assert.equal(t.calls.confirm.length, 0);
    assert.deepEqual(t.calls.order, []);
  } finally {
    trash.planDelete = original;
    t.cleanup();
  }
});

test('two background jobs of one session are both stopped before the delete', async () => {
  const t = setup();
  try {
    const a = { sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, cwd: t.cwd };
    const b = { ...a, id: 'cd34ef56' };
    t.setListing((n) => (n === 1 ? [a, b] : [{ ...a, pid: undefined }, { ...b, pid: undefined }]));
    await t.deletion.run(t.session);
    assert.deepEqual(t.calls.claude, [['stop', JOB_ID], ['stop', 'cd34ef56']]);
    assert.equal(t.exists(t.transcript), false);
  } finally {
    t.cleanup();
  }
});

test('dismissing the question of a job that cannot be stopped from here never offers a button', async () => {
  const t = setup();
  try {
    t.setRows([{ sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, inPanel: true }]);
    await t.deletion.run(t.session);
    t.setRows([{ sessionId: SESSION_ID, kind: 'background', id: '--all', pid: DEAD_PID }]);
    await t.deletion.run(t.session);
    assert.deepEqual(messages(t, 'warning').map((m) => m.items), [[], []]);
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
    assert.equal(ask.button, 'Delete');
    assert.match(ask.message, new RegExp(`Delete "${TITLE}"\\?`));
    assert.ok(ask.detail.includes(path.join(t.configDir, 'trash')), 'names the trash folder');
    assert.match(ask.detail, /2 file\(s\) move to/);
    assert.match(ask.detail, /transcript/);
    assert.ok(ask.detail.includes(`Familiar's trash`) && ask.detail.includes(`${RESTORE_TITLE} brings them back`), 'says the files are moved and how to get them back');
    assert.doesNotMatch(ask.message + ask.detail, /permanent/i, 'nothing says permanent: Delete moves the files to a restorable trash');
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

test('a stopped background job leaves with its folder, never stopped, and Restore brings back its scratch files', async () => {
  const t = setup();
  try {
    const jobDir = path.join(t.configDir, 'jobs', JOB_ID);
    fs.mkdirSync(path.join(jobDir, 'tmp'), { recursive: true });
    fs.writeFileSync(path.join(jobDir, 'state.json'), JSON.stringify({ sessionId: SESSION_ID, cwd: t.cwd, bgIsolation: 'none' }));
    fs.writeFileSync(path.join(jobDir, 'tmp', 'notes.txt'), 'scratch');
    t.setRows([{ sessionId: SESSION_ID, kind: 'background', id: JOB_ID, cwd: t.cwd }]);
    await t.deletion.run(t.session);
    assert.deepEqual(t.calls.claude, [], 'no CLI command: `claude rm` would erase tmp/ before it reached the trash');
    assert.deepEqual(t.calls.order.filter((o) => o.startsWith('removed')), [`removed ${JOB_ID}`], 'the watcher is told, so it is no outside dismiss');
    assert.equal(t.exists(t.transcript), false);
    assert.equal(fs.existsSync(jobDir), false, 'the job folder went to the trash');
    const { trash } = require(path.join(REPO, 'src', 'core'));
    const [entry] = await trash.listTrash({ configDir: t.configDir });
    await t.deletion.restore(entry);
    assert.equal(fs.readFileSync(path.join(jobDir, 'tmp', 'notes.txt'), 'utf8'), 'scratch');
  } finally {
    t.cleanup();
  }
});

test('a move that does not happen leaves the watcher untold, so a later outside dismiss of the job still counts', async () => {
  const t = setup();
  try {
    const jobDir = path.join(t.configDir, 'jobs', JOB_ID);
    fs.mkdirSync(jobDir, { recursive: true });
    fs.writeFileSync(path.join(jobDir, 'state.json'), JSON.stringify({ sessionId: SESSION_ID, cwd: t.cwd }));
    const idle = { sessionId: SESSION_ID, kind: 'background', id: JOB_ID, cwd: t.cwd };
    // The session is resumed after the question: the check right before the move refuses.
    t.setListing((n) => [n === 1 ? idle : { ...idle, pid: process.pid }]);
    await t.deletion.run(t.session);
    assert.equal(messages(t, 'error').length, 1);
    assert.equal(fs.existsSync(jobDir), true);
    assert.deepEqual(t.calls.order.filter((o) => o.startsWith('removed')), []);
  } finally {
    t.cleanup();
  }
});

test('a stopped background row without a job folder gets no CLI command either; its files still go', async () => {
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
    t.setListing((n) => (n === 1 ? [] : [{ sessionId: SESSION_ID, kind: 'interactive', pid: process.pid }]));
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

const idle = (t) => ({ sessionId: SESSION_ID, kind: 'background', id: JOB_ID, pid: DEAD_PID, cwd: t.cwd, state: 'blocked' });

test('Delete refuses a session that this window is opening or moving, before any question', async () => {
  const t = setup();
  try {
    t.handing.add(SESSION_ID);
    for (const rows of [[], [idle(t)]]) {
      t.setRows(rows);
      await t.deletion.run(t.session);
    }
    assert.equal(messages(t, 'warning').length, 2);
    assert.ok(messages(t, 'warning').every((m) => /is being opened or moved already/.test(m.message)));
    assert.equal(t.calls.confirm.length, 0);
    assert.deepEqual(t.calls.order, []);
    assert.equal(t.exists(t.transcript), true);
  } finally {
    t.cleanup();
  }
});

test('a hand-off that starts while the question is open ends the Stop and Delete before anything is stopped', async () => {
  const t = setup();
  try {
    t.setRows([idle(t)]);
    t.deletion.deps.confirm = async (message, detail, button) => { t.calls.confirm.push({ message, detail, button }); t.handing.add(SESSION_ID); return true; };
    await t.deletion.run(t.session);
    assert.match(messages(t, 'warning')[0].message, /is being opened or moved already, so nothing was stopped or deleted/);
    assert.ok(!t.calls.order.includes('stop'));
    assert.equal(t.exists(t.transcript), true);
    assert.ok(t.handing.has(SESSION_ID), 'the hand-off that is not ours is left alone');
  } finally {
    t.cleanup();
  }
});

test('while another window holds the session lock, Stop and Delete stops and deletes nothing and says so', async () => {
  const t = setup();
  try {
    t.setRows([idle(t)]);
    t.lockTakenByAnotherWindow();
    await t.deletion.run(t.session);
    assert.match(messages(t, 'warning')[0].message, /another window is starting "Fix the login bug" right now, so nothing was stopped or deleted/);
    assert.deepEqual(t.calls.order, ['claim', 'lock'], 'no stop');
    assert.equal(t.exists(t.transcript), true);
    assert.equal(t.handing.size, 0);
  } finally {
    t.cleanup();
  }
});

test('the session lock and the hand-off mark are held from before the stop until the files have moved, and let go after', async () => {
  const t = setup();
  try {
    t.setRows([idle(t)]);
    let heldAtStop;
    t.setStop(() => { heldAtStop = t.handing.has(SESSION_ID); return true; });
    await t.deletion.run(t.session);
    assert.deepEqual(t.calls.order, ['claim', 'lock', 'stop', 'unlock']);
    assert.equal(heldAtStop, true, 'marked as in hand-off during the stop');
    assert.deepEqual(t.calls.filesAtUnlock, [false], 'the lock is let go only after the files moved');
    assert.equal(t.handing.size, 0, 'the mark is cleared');
    assert.equal(t.exists(t.transcript), false);
  } finally {
    t.cleanup();
  }
});

test('the lock and the mark are let go when the stop fails and when the delete is called off after the stop', async () => {
  const t = setup();
  try {
    t.setRows([idle(t)]);
    t.setStop(() => false);
    await t.deletion.run(t.session);
    assert.deepEqual(t.calls.order, ['claim', 'lock', 'stop', 'unlock']);
    assert.equal(t.handing.size, 0);
    t.calls.order.length = 0;
    t.setStop(() => true);
    t.setListing((n) => (n === 1 ? [idle(t)] : [{ ...idle(t), pid: process.pid }]));
    await t.deletion.run(t.session);
    assert.deepEqual(t.calls.order, ['claim', 'lock', 'stop', 'unlock']);
    assert.equal(t.handing.size, 0);
    assert.equal(t.exists(t.transcript), true);
  } finally {
    t.cleanup();
  }
});

test('the listing after the stop must have begun after the stop ended, the check right before the move after that check began; the first listing needs no such bound', async () => {
  const t = setup();
  try {
    t.setRows([idle(t)]);
    let stoppedBefore;
    t.setStop(() => { stoppedBefore = Date.now(); return true; });
    await t.deletion.run(t.session);
    const [first, afterStop, ...rest] = t.calls.listArgs;
    assert.equal(first.startedAfter, undefined);
    assert.ok(afterStop.startedAfter >= stoppedBefore, `startedAfter ${afterStop.startedAfter} is not before the stop ended at ${stoppedBefore}`);
    assert.ok(rest.length > 0, 'a check right before the move');
    assert.ok(rest.every((a) => a.startedAfter >= afterStop.startedAfter), 'the check right before the move asks for a listing no older than itself, so it never reuses the one taken after the stop');
  } finally {
    t.cleanup();
  }
});

test('a progress notification shows while a job stops, and is closed when Delete is done', async () => {
  const t = setup();
  try {
    t.setRows([idle(t)]);
    let during;
    t.setStop(() => { during = t.fake.state.progress.map((p) => p.open); return true; });
    await t.deletion.run(t.session);
    const [progress] = t.fake.state.progress;
    assert.equal(progress.options.title, `Stopping "${TITLE}"…`);
    assert.equal(progress.options.location, 15, 'a notification, not a modal dialog');
    assert.deepEqual(during, [true]);
    assert.equal(progress.open, false);
  } finally {
    t.cleanup();
  }
});

test('Delete All: a session this window is opening is skipped and counted; one another window holds fails alone; the others are deleted', async () => {
  const t = setup();
  try {
    t.setRows([idle(t)]);
    t.handing.add(SESSION_ID);
    await t.deletion.runMany([t.session], 'group');
    assert.equal(messages(t, 'info')[0].message, 'Nothing to delete in "group": skipped 1 (1 being opened or moved).');
    assert.equal(t.calls.confirm.length, 0);
    t.handing.clear();
    t.lockTakenByAnotherWindow();
    await t.deletion.runMany([t.session], 'group');
    assert.match(messages(t, 'warning').at(-1).message, /^Deleted 0 of 1 sessions of "group"; skipped 0; 1 failed: another window is starting "Fix the login bug" right now, so it was not stopped or deleted/);
    assert.equal(t.exists(t.transcript), true);
    assert.deepEqual(t.calls.claude, [], 'nothing was stopped');
  } finally {
    t.cleanup();
  }
});

test('Delete All holds each stopped session until its files moved, shows progress for the stops, and listing after them began after the last stop', async () => {
  const t = setup();
  try {
    t.setRows([idle(t)]);
    let stoppedAt;
    t.setStop(() => { stoppedAt = Date.now(); return true; });
    await t.deletion.runMany([t.session], 'group');
    assert.deepEqual(t.calls.order.filter((e) => e !== 'claim'), ['lock', 'stop', 'unlock']);
    assert.deepEqual(t.calls.filesAtUnlock, [false]);
    assert.equal(t.handing.size, 0);
    const [progress] = t.fake.state.progress;
    assert.equal(progress.options.title, 'Stopping 1 session(s)…');
    assert.deepEqual(progress.reports, [{ message: '1 of 1 done' }]);
    assert.equal(progress.open, false);
    assert.ok(t.calls.listArgs.some((a) => a && a.startedAfter >= stoppedAt));
    assert.equal(messages(t, 'info').at(-1).message.startsWith('Deleted 1 of 1 sessions of "group" (1 stopped first)'), true);
  } finally {
    t.cleanup();
  }
});

test('Delete All with nothing to stop shows no progress and takes no lock', async () => {
  const t = setup();
  try {
    await t.deletion.runMany([t.session], 'group');
    assert.deepEqual(t.fake.state.progress, []);
    assert.ok(!t.calls.order.includes('lock'));
    assert.equal(t.exists(t.transcript), false);
  } finally {
    t.cleanup();
  }
});
