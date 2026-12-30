'use strict';
// Fork of the session menu on the host (src/vscode/session-fork.js) against the fake editor. The CLI is a fake runner that writes the copy
// into a fake config folder as the real one does (CLI 2.1.357, 2026-12-30): same record uuids, new session id, a title, no `forkedFrom`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, sid } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { tempDir, cleanup, writeJsonl, user, assistant } = require('../core/helpers');
const { encodeProjectDir } = require('../../src/core/model');
const { ProjectsSource } = require('../../src/core/projects');

test.after(cleanup);

const COPY = sid(77);
const TITLE = 'Fix ünï bug';
const answer = (sessionId = COPY) => JSON.stringify({ type: 'result', is_error: false, session_id: sessionId, result: 'Session renamed', local_command: 'rename' });
const errors = (t) => t.fake.state.messages.filter((m) => m.level === 'error').map((m) => m.message);
const said = (t) => t.fake.state.messages.map((m) => m.message);
const forkControl = (panel) => (panel.got('controls').at(-1) || panel.got('init').at(-1).controls).fork;
const flush = () => new Promise((resolve) => setImmediate(resolve));

/** The records of the original, or of a copy of it under `sessionId`. */
const records = (sessionId, cwd) => [
  user('Fix it', { uuid: sid(901), sessionId, cwd }),
  assistant('Done.', { uuid: sid(902), sessionId, cwd }),
  { type: 'custom-title', customTitle: sessionId === sid(1) ? TITLE : `Fork of ${TITLE}`, sessionId },
];

/**
 * A tab of session 1. `row`: what its listing row adds (null: not listed). `saved: false`: no transcript on disk. `run` replaces what the fake CLI does;
 * by default it saves the copy where the real one does. `keptIn(cwd)`: the folder the conversation is kept under, when it is not the listed one.
 * `folders(cwd, home)`: the folders open in the window.
 */
async function open({ row = {}, saved = true, run, fake = {}, keptIn, folders = (cwd, home) => [cwd, home] } = {}) {
  const configDir = path.join(tempDir('fork-config-'), 'claude');
  const cwd = tempDir('fork-folder-');
  const home = keptIn ? keptIn(cwd) : cwd;
  const fileOf = (sessionId, folder) => path.join(configDir, 'projects', encodeProjectDir(folder), `${sessionId}.jsonl`);
  if (saved) writeJsonl(fileOf(sid(1), home), records(sid(1), home));
  const rows = row ? [{ sessionId: sid(1), cwd, name: TITLE, kind: 'background', id: 'abcd1234', state: 'done', ...row }] : [];
  const t = setup({ configDir, rows: { sessions: rows }, fake: { folders: folders(cwd, home), ...fake }, input: { available: true, claudePath: () => '/fake/claude' } });
  const calls = [];
  const save = (options) => {
    writeJsonl(fileOf(COPY, options.cwd), records(COPY, options.cwd));
    return answer();
  };
  t.panels.menu.fork.runner = async (file, args, options) => {
    calls.push({ file, args, options });
    return run ? run(options, save) : save(options);
  };
  const changes = [];
  t.panels.sessionEvents.subscribe((event) => changes.push(event.type));
  const panel = await t.open(1, { cwd, name: TITLE });
  return { t, panel, calls, changes, cwd, home, configDir, source: fileOf(sid(1), home), choose: () => panel.send({ v: 1, type: 'menu.run', item: 'fork' }) };
}
const tabs = (t) => t.all.length;
const settled = (w) => waitFor(() => w.t.panels.menu.fork.forking.size === 0 && w.t.fake.state.progress.every((p) => !p.open), 'the fork to end');

for (const [what, row] of [
  ['finished', { state: 'done' }],
  ['stopped', { state: 'stopped' }],
  ['working', { state: 'working', status: 'busy', pid: 4242 }],
  ['open in another window', { kind: 'interactive', id: undefined, state: undefined, pid: 4242, inOtherWindow: true }],
  ['open in the Claude Code panel of this window', { kind: 'interactive', id: undefined, state: undefined, pid: 4242, inPanel: true }],
  ['not listed at all', null],
]) {
  test(`a session that is ${what} is forked: a new tab shows the copy, and the original is only read`, async () => {
    const w = await open({ row });
    try {
      const before = fs.readFileSync(w.source, 'utf8');
      assert.equal(forkControl(w.panel), 'enabled');
      w.choose();
      await waitFor(() => tabs(w.t) === 2, 'the tab of the copy');
      assert.equal(w.calls.length, 1);
      const [{ file, args, options }] = w.calls;
      assert.equal(file, '/fake/claude');
      assert.equal(args[args.indexOf('--resume') + 1], sid(1));
      assert.equal(args.at(-1), `/rename Fork of ${TITLE}`);
      assert.equal(options.cwd, w.cwd);
      assert.ok(options.timeoutMs > 0 && options.group === true && options.signal, 'bounded, and it ends with the window');
      assert.deepEqual([options.env.GIT_CONFIG_KEY_0, options.env.GIT_CONFIG_VALUE_0, options.env.PATH], ['core.fsmonitor', 'false', process.env.PATH]);
      const entry = w.t.panels.entries.get(COPY);
      assert.equal(entry.state.cwd, w.cwd);
      assert.match(w.t.all[1].title, new RegExp(`Fork of ${TITLE}`));
      assert.equal(fs.readFileSync(w.source, 'utf8'), before, 'the original\'s file is untouched');
      assert.equal(w.panel.disposed, false, 'its tab stays');
      assert.ok(w.changes.includes('changed'), 'the lists are read again at once');
      assert.deepEqual(said(w.t), []);
    } finally {
      w.t.cleanup();
    }
  });
}

test('the sidebar\'s own listing has the copy under its own name, forked from the original, which does not count as replaced', async () => {
  const w = await open();
  try {
    // The copy is known by its later creation time: it is made only once the clock has passed the original's.
    const born = fs.statSync(w.source).birthtimeMs;
    await waitFor(() => Date.now() > born + 1, 'a later creation time');
    w.choose();
    await waitFor(() => tabs(w.t) === 2, 'the tab of the copy');
    const rows = await new ProjectsSource({ configDir: w.configDir }).list([w.cwd]);
    const [original, made] = [sid(1), COPY].map((id) => rows.find((r) => r.sessionId === id));
    assert.deepEqual([original.title, made.title, made.endState], [TITLE, `Fork of ${TITLE}`, 'done']);
    assert.equal(original.rewoundTo, undefined);
    if (born > 0) assert.equal(made.copiedFrom, sid(1));
  } finally {
    w.t.cleanup();
  }
});

test('a double click makes one fork: the second one does nothing, and the item is off until the first ends', async () => {
  let finish;
  const w = await open({ run: (options, save) => new Promise((resolve) => { finish = () => resolve(save(options)); }) });
  try {
    w.choose();
    w.choose();
    await waitFor(() => finish, 'the CLI call');
    w.choose();
    await flush();
    assert.equal(forkControl(w.panel), 'busy');
    assert.deepEqual(w.t.fake.state.progress.map((p) => [p.options.title, p.open]), [[`Forking "${TITLE}"…`, true]]);
    finish();
    await waitFor(() => tabs(w.t) === 2, 'the tab of the copy');
    assert.equal(w.calls.length, 1);
    assert.equal(forkControl(w.panel), 'enabled', 'another fork can be made afterwards');
  } finally {
    w.t.cleanup();
  }
});

test('Fork Session of a sidebar row without a tab: the copy opens in the only tab, and the original is only read', async () => {
  const w = await open();
  try {
    w.panel.dispose();
    await waitFor(() => !w.t.panels.entries.has(sid(1)), 'the tab to close');
    const before = fs.readFileSync(w.source, 'utf8');
    await w.t.panels.forkSession({ sessionId: sid(1), cwd: w.cwd, name: TITLE });
    assert.deepEqual([...w.t.panels.entries.keys()], [COPY]);
    assert.equal(w.calls[0].args.at(-1), `/rename Fork of ${TITLE}`);
    assert.equal(fs.readFileSync(w.source, 'utf8'), before);
    assert.deepEqual(said(w.t), []);
  } finally {
    w.t.cleanup();
  }
});

test('Fork Session of a sidebar row whose session has a tab: the tab\'s own item is off meanwhile, and both together make one fork', async () => {
  let finish;
  const w = await open({ run: (options, save) => new Promise((resolve) => { finish = () => resolve(save(options)); }) });
  try {
    const forked = w.t.panels.forkSession({ sessionId: sid(1), cwd: w.cwd, name: TITLE });
    await waitFor(() => finish, 'the CLI call');
    assert.equal(forkControl(w.panel), 'busy');
    w.choose();
    await flush();
    finish();
    await forked;
    assert.equal(w.calls.length, 1);
    assert.equal(forkControl(w.panel), 'enabled');
  } finally {
    w.t.cleanup();
  }
});

test('Fork Session of a row whose folder is not open in this window starts nothing and says why', async () => {
  const w = await open({ folders: () => [tempDir('fork-other-')] });
  try {
    w.panel.dispose();
    await w.t.panels.forkSession({ sessionId: sid(1), cwd: w.cwd, name: TITLE });
    assert.equal(w.calls.length, 0);
    assert.deepEqual(said(w.t), [`"${TITLE}" was not forked: its folder is not open in this window. Open the folder first.`]);
  } finally {
    w.t.cleanup();
  }
});

test('Fork Session of a row that has no session id yet starts nothing and says why', async () => {
  const w = await open();
  try {
    await w.t.panels.forkSession({ id: 'abcd1234', kind: 'background', cwd: w.cwd, name: 'New job' });
    assert.equal(w.calls.length, 0);
    assert.deepEqual(said(w.t), ['"New job" was not forked: it has no saved conversation yet. Send a message first.']);
  } finally {
    w.t.cleanup();
  }
});

test('a session without a title is named after its folder, as its row and its tab are', async () => {
  const w = await open({ row: { name: undefined, id: undefined, kind: 'saved' } });
  try {
    w.choose();
    await waitFor(() => tabs(w.t) === 2, 'the tab of the copy');
    assert.equal(w.calls[0].args.at(-1), `/rename Fork of ${path.basename(w.cwd)}`);
  } finally {
    w.t.cleanup();
  }
});

test('closing the original\'s tab meanwhile does not lose the copy', async () => {
  let finish;
  const w = await open({ run: (options, save) => new Promise((resolve) => { finish = () => resolve(save(options)); }) });
  try {
    w.choose();
    await waitFor(() => finish, 'the CLI call');
    w.panel.dispose();
    finish();
    await waitFor(() => w.t.panels.entries.has(COPY), 'the tab of the copy');
    assert.deepEqual(errors(w.t), []);
  } finally {
    w.t.cleanup();
  }
});

test('the CLI runs in the folder that keeps the conversation when the session moved since', async () => {
  const w = await open({ keptIn: () => tempDir('fork-moved-') });
  try {
    w.choose();
    await waitFor(() => tabs(w.t) === 2, 'the tab of the copy');
    assert.notEqual(w.home, w.cwd);
    assert.equal(w.calls[0].options.cwd, w.home);
    assert.equal(w.t.panels.entries.get(COPY).state.cwd, w.home);
  } finally {
    w.t.cleanup();
  }
});

test('a session without a saved conversation: the item is off, and a click that comes all the same starts nothing and says why once', async () => {
  const w = await open({ row: { empty: true, pid: 4242 }, saved: false });
  try {
    assert.equal(forkControl(w.panel), 'none');
    w.choose();
    await waitFor(() => errors(w.t).length > 0, 'the reason');
    await settled(w);
    assert.equal(w.calls.length, 0);
    assert.equal(said(w.t).length, 1);
    assert.match(errors(w.t)[0], /was not forked: it has no saved conversation yet/);
    assert.equal(tabs(w.t), 1);
  } finally {
    w.t.cleanup();
  }
});

test('Restricted Mode: the item is off, and a click that comes all the same starts nothing', async () => {
  const w = await open({ fake: { trusted: false } });
  try {
    assert.equal(forkControl(w.panel), 'untrusted');
    w.choose();
    await waitFor(() => said(w.t).length > 0, 'the explanation');
    await settled(w);
    assert.match(said(w.t)[0], /Forking a session starts the claude CLI in a workspace folder, which Restricted Mode does not allow/);
    assert.equal(w.calls.length, 0);
    assert.equal(tabs(w.t), 1);
  } finally {
    w.t.cleanup();
  }
});

test('a session of a folder that is not open in this window: the item is off, and a click that comes all the same starts nothing', async () => {
  const w = await open({ folders: () => [tempDir('fork-other-')] });
  try {
    assert.equal(forkControl(w.panel), 'outside');
    w.choose();
    await waitFor(() => errors(w.t).length > 0, 'the reason');
    await settled(w);
    assert.deepEqual(said(w.t), [`"${TITLE}" was not forked: its folder is not open in this window. Open the folder first.`]);
    assert.equal(w.calls.length, 0);
  } finally {
    w.t.cleanup();
  }
});

test('the conversation is kept in a folder that is not open in this window, whatever its tab says: nothing starts there', async () => {
  const w = await open({ keptIn: () => tempDir('fork-moved-'), folders: (cwd) => [cwd] });
  try {
    assert.equal(forkControl(w.panel), 'enabled');
    w.choose();
    await waitFor(() => errors(w.t).length > 0, 'the reason');
    assert.match(errors(w.t)[0], /its folder is not open in this window/);
    assert.equal(w.calls.length, 0);
  } finally {
    w.t.cleanup();
  }
});

test('the folder of the conversation is gone: nothing starts', async () => {
  const w = await open();
  try {
    fs.rmdirSync(w.cwd);
    w.choose();
    await waitFor(() => errors(w.t).length > 0, 'the reason');
    assert.match(errors(w.t)[0], /its folder is not available/);
    assert.equal(w.calls.length, 0);
  } finally {
    w.t.cleanup();
  }
});

// `sure`: nothing was started, so no copy can exist and the notice does not speak of one.
const failing = (props) => async () => { throw Object.assign(new Error(props.message), props); };
for (const [what, run, reason, sure] of [
  ['a failing exit', failing({ code: 1, message: `No conversation found with session ID: ${sid(1)}` }), /No conversation found/],
  ['a failure the CLI prints as JSON', failing({ code: 1, message: 'the program exited with code 1', stdout: JSON.stringify({ is_error: true, result: 'Not logged in' }) }), /Not logged in/],
  ['no answer in time', failing({ code: 'ETIMEDOUT', message: 'timed out' }), /did not answer within 120 s/],
  ['no program', failing({ code: 'ENOENT', message: 'claude was not found' }), /Claude Code CLI not found/, 'sure'],
  ['an answer that is not JSON', async () => 'backgrounded', /did not confirm the copy/],
  ['the original\'s own id', async () => answer(sid(1)), /did not confirm the copy/],
  ['a /rename that went to the model', async (options, save) => save(options) && JSON.stringify({ is_error: false, session_id: COPY, result: 'Renamed!' }), /did not confirm the copy/],
  ['a copy that is not on disk', async () => answer(), /did not save the copy/],
]) {
  test(`the fork fails (${what}): one notice with the reason, no tab, and it can be tried again`, async () => {
    const w = await open({ run });
    try {
      w.choose();
      await waitFor(() => errors(w.t).length > 0, 'the reason');
      await settled(w);
      assert.equal(said(w.t).length, 1);
      assert.ok(errors(w.t)[0].startsWith(sure ? `"${TITLE}" was not forked: ` : `The fork of "${TITLE}" did not open, but the copy may be in your sessions: `), errors(w.t)[0]);
      assert.ok(w.changes.includes('changed'), 'the lists are read again: a copy may exist');
      assert.match(errors(w.t)[0], reason);
      assert.equal(tabs(w.t), 1);
      assert.equal(forkControl(w.panel), 'enabled');
    } finally {
      w.t.cleanup();
    }
  });
}
