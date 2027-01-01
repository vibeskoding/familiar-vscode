'use strict';
// The session menu of the chat panel on the host (src/vscode/panel-menu.js) against the fake editor. The page only names an
// item; the session is the tab's own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, sid, DOCS } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { tempDir, cleanup } = require('../core/helpers');

test.after(cleanup);

const flush = () => new Promise((resolve) => setImmediate(resolve));
const job = (n, extra = {}) => ({ sessionId: sid(n), cwd: DOCS, name: `Session ${n}`, kind: 'background', id: 'abcd1234', state: 'done', ...extra });
const commandsOf = (t) => t.fake.state.executed.filter(([id]) => id.startsWith('familiar.')).map(([id, arg]) => [id, arg && arg.session && arg.session.sessionId]);
const messages = (t, level) => t.fake.state.messages.filter((m) => m.level === level).map((m) => m.message);

/** A panel of session 1 whose listing rows are `rows`, with a recording job runner. `run` is what `claude rm` does. */
async function open(rows, { run = async () => '', answers, fake = {}, cwd } = {}) {
  const calls = [];
  const jobs = {
    run: async (verb, id, dir) => { calls.push(['run', verb, id, dir]); return run(verb, id, dir); },
    claim: async () => { calls.push(['claim']); },
    refresh: () => calls.push(['refresh']),
  };
  const t = setup({ rows: { sessions: rows }, fake: { answers, ...fake } });
  t.panels.menu.jobs = jobs;
  const panel = await t.open(1, cwd ? { cwd } : {});
  const choose = async (item) => {
    panel.send({ v: 1, type: 'menu.run', item });
    await flush();
    await flush();
  };
  return { t, panel, calls, choose };
}

test('each command item runs the existing command on the row of this tab, never an id from the page', async () => {
  const { t, panel, choose } = await open([job(1)]);
  try {
    panel.send({ v: 1, type: 'menu.run', item: 'rename', sessionId: sid(9), path: '/etc' });
    await flush();
    await choose('terminal');
    await choose('changeDir');
    await waitFor(() => commandsOf(t).length === 3, 'three commands');
    assert.deepEqual(commandsOf(t), [['familiar.rename', sid(1)], ['familiar.attach', sid(1)], ['familiar.moveToFolder', sid(1)]]);
    await choose('deleteEverything');
    assert.equal(commandsOf(t).length, 3, 'an unknown item is dropped');
  } finally {
    t.cleanup();
  }
});

test('the copy items copy the title, the id and the absolute folder (spaces and Unicode) and say Copied', async () => {
  const cwd = path.resolve('work docs ünï');
  const { t, panel, choose } = await open([job(1, { cwd, name: 'Fix ünï bug' })], { cwd });
  try {
    for (const item of ['copyTitle', 'copyId', 'copyDir']) await choose(item);
    await waitFor(() => panel.got('menu.copied').length === 3, 'three toasts');
    assert.match(panel.title, /ünï/);
    assert.deepEqual(t.fake.state.clipboard, [panel.title, sid(1), cwd]);
  } finally {
    t.cleanup();
  }
});

test('a session that is no longer listed (deleted or stale): nothing runs, the user is told', async () => {
  const { t, choose, calls } = await open([]);
  try {
    for (const item of ['rename', 'terminal', 'dismiss', 'delete', 'changeDir']) await choose(item);
    assert.deepEqual(commandsOf(t), []);
    assert.deepEqual(calls, []);
    assert.equal(messages(t, 'info').filter((m) => /no longer listed/.test(m)).length, 4);
    // Open in Terminal looks the transcript up by id, whatever folder, and none is found here.
    assert.equal(messages(t, 'info').filter((m) => /was not found, so nothing was started/.test(m)).length, 1);
  } finally {
    t.cleanup();
  }
});

test('dismiss: asks first, says what claude rm does, and runs it with the job id and no other flag', async () => {
  const { t, choose, calls } = await open([job(1, { pid: 4242 })], { answers: ['Dismiss'] });
  try {
    await choose('dismiss');
    await waitFor(() => calls.some(([c]) => c === 'refresh'), 'the refresh');
    assert.deepEqual(calls.map((c) => c.slice(0, 3)), [['claim'], ['run', 'rm', 'abcd1234'], ['refresh']]);
    const question = t.fake.state.messages.find((m) => m.items.includes('Dismiss'));
    assert.match(question.detail, /background job abcd1234 with the CLI's rm command/);
    assert.match(question.detail, /leaves the background list/);
    assert.match(question.detail, /conversation is kept/);
    assert.match(question.detail, /running now and is stopped/);
    assert.equal(commandsOf(t).length, 0);
  } finally {
    t.cleanup();
  }
});

test('dismiss: the question names the worktree of a job that has one', async () => {
  const cwd = path.join(tempDir('menu-worktree-'), '.claude', 'worktrees', 'fix bug');
  fs.mkdirSync(cwd, { recursive: true });
  const { t, choose } = await open([job(1, { cwd })], { cwd });
  try {
    await choose('dismiss');
    await waitFor(() => t.fake.state.messages.length > 0, 'the question');
    assert.ok(t.fake.state.messages[0].detail.includes(`Worktree: ${cwd}`));
  } finally {
    t.cleanup();
  }
});

test('dismiss: closing the question does nothing', async () => {
  const { t, choose, calls } = await open([job(1)]);
  try {
    await choose('dismiss');
    await waitFor(() => t.fake.state.messages.length > 0, 'the question');
    await flush();
    assert.deepEqual(calls, []);
  } finally {
    t.cleanup();
  }
});

for (const [what, run] of [
  ['a failing exit', async () => { throw new Error('the worktree has unpushed commits; claude rm abcd1234 --discard-unpushed 1a2b@3c'); }],
  ['a refusal on standard output', async () => 'Worktree has uncommitted changes, so the session was kept.'],
]) {
  test(`dismiss: claude rm refuses (${what}): the reason is shown, it is asked once and never forced`, async () => {
    const { t, choose, calls } = await open([job(1)], { answers: ['Dismiss'], run });
    try {
      await choose('dismiss');
      await waitFor(() => messages(t, 'warning').some((m) => /was not dismissed/.test(m)), 'the reason');
      assert.equal(calls.filter(([c]) => c === 'run').length, 1);
      assert.deepEqual(calls.find(([c]) => c === 'run').slice(1, 3), ['rm', 'abcd1234']);
    } finally {
      t.cleanup();
    }
  });
}

test('dismiss: a session that is not a background job is refused without a question', async () => {
  const { t, choose, calls } = await open([{ sessionId: sid(1), cwd: DOCS, name: 'saved', kind: 'saved' }]);
  try {
    await choose('dismiss');
    assert.deepEqual(calls, []);
    assert.equal(messages(t, 'info').filter((m) => /not a background session/.test(m)).length, 1);
    assert.equal(t.fake.state.messages.some((m) => m.items.includes('Dismiss')), false);
  } finally {
    t.cleanup();
  }
});

test('the controls say what works: a background job, a saved session, one held by another window, and a setting turned off', async () => {
  const state = async (rows, settings) => {
    const { t, panel } = await open(rows, { fake: settings ? { settings } : {} });
    try {
      const { session, dismiss, terminal, move } = panel.got('init')[0].controls;
      return [session, dismiss, terminal, move];
    } finally {
      t.cleanup();
    }
  };
  assert.deepEqual(await state([job(1)]), ['enabled', 'enabled', 'enabled', 'enabled']);
  assert.deepEqual(await state([{ sessionId: sid(1), cwd: DOCS, kind: 'saved' }]), ['enabled', 'notBackground', 'enabled', 'enabled']);
  assert.deepEqual(await state([job(1, { inOtherWindow: true })]), ['enabled', 'notBackground', 'none', 'none']);
  // No row here is no reason to refuse a terminal: a saved session of another folder has none.
  assert.deepEqual(await state([]), ['none', 'notBackground', 'enabled', 'none']);
  assert.deepEqual(await state([job(1)], { 'familiar.attachInTerminal.enabled': false }), ['enabled', 'enabled', 'off', 'enabled']);
});

test('delete asks through the existing command; the tab closes on the session-change event of the delete, not before', async () => {
  const t = setup({ rows: { sessions: [job(1)] } });
  try {
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'menu.run', item: 'delete' });
    await waitFor(() => commandsOf(t).length === 1, 'the delete command');
    await flush();
    assert.equal(panel.disposed, false, 'cancelled: the tab stays');
    t.fake.vscode.commands.executeCommand = async () => t.panels.sessionEvents.gone(sid(1), 'deleted', { purge: true });
    panel.send({ v: 1, type: 'menu.run', item: 'delete' });
    await waitFor(() => panel.disposed, 'the tab to close');
  } finally {
    t.cleanup();
  }
});

test('manage directory: the list has the primary folder, follows the session file and stops when closed', async () => {
  const config = tempDir('menu-dirs-');
  const file = path.join(config, 'projects', 'p', `${sid(1)}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // A folder as this platform writes it (a Windows path carries a drive, without which it is refused).
  const added = path.resolve('/x y');
  const say = (text) => `${JSON.stringify({ type: 'user', rowSource: 'local', message: { content: `<local-command-stdout>${text}</local-command-stdout>` } })}\n`;
  fs.writeFileSync(file, say(`Added ${added} as a working directory for this session`));
  const t = setup({ rows: { sessions: [job(1)] }, configDir: config });
  try {
    const panel = await t.open(1);
    const entry = [...t.panels.entries.values()][0];
    panel.send({ v: 1, type: 'dirs.open' });
    await waitFor(() => panel.got('dirs').length === 1, 'the list');
    assert.equal(panel.got('dirs')[0].primary, DOCS);
    assert.deepEqual(panel.got('dirs')[0].rows, [{ path: added, short: added, source: 'session' }]);
    fs.appendFileSync(file, say(`Removed directory ${added} from workspace`));
    await t.panels.menu.refreshDirs(entry);
    await waitFor(() => panel.got('dirs').some((m) => m.rows.length === 0), 'the update');
    const sent = panel.got('dirs').length;
    panel.send({ v: 1, type: 'dirs.close' });
    await flush();
    await t.panels.menu.refreshDirs(entry);
    assert.equal(panel.got('dirs').length, sent, 'closed: nothing more');
  } finally {
    t.cleanup();
  }
});

test('the sidebar commands open the tab: Manage Directory asks a new page once it is ready, Add Directory picks a folder', async () => {
  const picked = path.join(path.resolve('work docs'), 'ünï');
  const t = setup({ rows: { sessions: [job(1, { pid: process.pid })] }, fake: { openDialog: () => [{ fsPath: picked }] } });
  try {
    await t.panels.manageDirectory(job(1));
    const panel = t.all[0];
    assert.deepEqual(panel.got('dirs.show'), [], 'not ready yet');
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('dirs.show').length === 1, 'the request to show the list');
    await t.panels.addDirectory(job(1));
    assert.deepEqual(t.calls.addDir, [[sid(1), picked]]);
  } finally {
    t.cleanup();
  }
});
