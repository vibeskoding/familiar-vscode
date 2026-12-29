'use strict';
// Sidebar and chat panel drive each other through one session-change event (core/session-events.js): what the panel tabs do on each event,
// what the outside watcher publishes, and the sidebar's own actions reaching an open tab. The cells of the action matrix are named per test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { setup, sid: panelSid, DOCS } = require('./panel-fixture');
const { window, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');
const { FakeTabInputWebview } = require('./fake-vscode');
const { waitFor } = require('./harness');
const { tempDir, cleanup } = require('../core/helpers');
const { SessionEvents, REASONS, queuedLine } = require('../../src/core/session-events');

test.after(cleanup);

const QUEUE_KEY = 'familiar.sendQueue';
const flush = () => new Promise((resolve) => setImmediate(resolve));
const held = (text) => ({ id: text, text, files: [], named: [] });

// ---------- the event itself ----------

test('a failing subscriber does not keep the others from hearing; a disposed one hears nothing; no id publishes nothing', () => {
  const errors = [];
  const events = new SessionEvents({ onError: (e) => errors.push(e.message) });
  const heard = [];
  events.subscribe(() => { throw new Error('boom'); });
  const sub = events.subscribe((e) => heard.push(e.type));
  events.gone(undefined, REASONS.deleted, { purge: true });
  events.back('');
  events.changed();
  sub.dispose();
  events.changed();
  assert.deepEqual(heard, ['changed']);
  assert.deepEqual(errors, ['boom', 'boom']);
});

test('the queued line: absent for none, names the count otherwise', () => {
  assert.equal(queuedLine(0), undefined);
  assert.equal(queuedLine(1), '1 queued message of its chat tab is discarded.');
  assert.equal(queuedLine(2), '2 queued messages of its chat tab are discarded.');
});

// ---------- the panel's answers ----------

const listed = (n, extra = {}) => ({ sessionId: panelSid(n), cwd: DOCS, name: `Session ${n}`, kind: 'background', id: `abcd000${n}`, state: 'done', ...extra });

async function panelWith(t, n = 1) {
  const panel = await t.open(n);
  await t.context.globalState.update(QUEUE_KEY, { [panelSid(n)]: [held('later')], other: [held('kept')] });
  return panel;
}

test('delete closes the tab, visible or hidden, and discards its queued messages only', async () => {
  for (const hidden of [false, true]) {
    const t = setup({ rows: { sessions: [listed(1)] } });
    try {
      const panel = await panelWith(t);
      if (hidden) panel.hide();
      t.panels.sessionEvents.gone(panelSid(1), REASONS.deleted, { purge: true });
      assert.equal(panel.disposed, true, `hidden ${hidden}`);
      assert.equal(t.panels.size, 0);
      assert.deepEqual(Object.keys(t.context.globalState.get(QUEUE_KEY)), ['other']);
    } finally {
      t.cleanup();
    }
  }
});

test('dismiss closes the tab and keeps the queue; its undo brings the tab back; a later purge discards', async () => {
  const t = setup({ rows: { sessions: [listed(1)] } });
  try {
    const panel = await panelWith(t);
    t.panels.sessionEvents.gone(panelSid(1), REASONS.dismissed, { purge: false });
    assert.equal(panel.disposed, true);
    assert.equal(t.panels.queuedCount(panelSid(1)), 1);
    t.panels.sessionEvents.back(panelSid(1));
    assert.equal(t.panels.has(panelSid(1)), true, 'the tab is back');
    t.panels.sessionEvents.gone(panelSid(1), REASONS.dismissed, { purge: true });
    t.panels.sessionEvents.back(panelSid(1));
    assert.equal(t.panels.size, 0, 'nothing comes back after a purge');
    assert.equal(t.panels.queuedCount(panelSid(1)), 0);
  } finally {
    t.cleanup();
  }
});

test('the event of another session leaves the tab open', async () => {
  const t = setup({ rows: { sessions: [listed(1), listed(2)] } });
  try {
    const panel = await t.open(1);
    t.panels.sessionEvents.gone(panelSid(2), REASONS.deleted, { purge: true });
    assert.equal(panel.disposed, false);
  } finally {
    t.cleanup();
  }
});

test('a tab restored but not yet revived is closed by its title, only when exactly one tab and no open panel carries it', async () => {
  const ours = () => new FakeTabInputWebview('mainThreadWebview-familiar.panel');
  for (const [labels, closed] of [[['Session 2'], ['Session 2']], [['Session 2', 'Session 2'], []], [['Session 3'], []]]) {
    const tabs = [{ tabs: labels.map((label) => ({ label, input: ours() })) }];
    const t = setup({ rows: { sessions: [listed(2)] }, fake: { tabGroups: tabs } });
    try {
      t.panels.sessionEvents.gone(panelSid(2), REASONS.deleted, { purge: true });
      await flush();
      assert.deepEqual(t.fake.state.closedTabs, closed, labels.join());
    } finally {
      t.cleanup();
    }
  }
});

test('the picture viewer and the preview panel of the session close with it, those of another stay', async () => {
  const t = setup({ rows: { sessions: [listed(1)] } });
  try {
    t.panels.images.open({ n: 1, count: 1, load: async () => undefined, owner: panelSid(1) });
    const image = t.fake.state.panels.at(-1);
    assert.equal(t.panels.preview.showBlock('b', { lang: 'mermaid', source: 'graph TD; A' }, panelSid(2)), true);
    const preview = t.fake.state.panels.at(-1);
    t.panels.sessionEvents.gone(panelSid(1), REASONS.deleted, { purge: true });
    assert.equal(image.disposed, true);
    assert.equal(preview.disposed, false);
    t.panels.sessionEvents.gone(panelSid(2), REASONS.dismissed, { purge: false });
    assert.equal(preview.disposed, true);
  } finally {
    t.cleanup();
  }
});

test('a restored tab whose session is gone closes; one whose session is there stays; an own job removal is forgotten', async () => {
  for (const [reason, open] of [[REASONS.deleted, false], [undefined, true]]) {
    const t = setup({ rows: { sessions: [] } });
    try {
      t.panels.goneReason = async () => reason;
      const serializer = t.fake.state.serializers.get('familiar.panel');
      await t.panels.open({ sessionId: panelSid(1), name: 'Session 1', cwd: DOCS });
      const panel = t.all.at(-1);
      const state = { ...t.panels.entries.get(panelSid(1)).state, jobId: 'abcd0001' };
      panel.dispose();
      const restored = t.fake.vscode.window.createWebviewPanel('familiar.panel', state.title, {}, {});
      await serializer.deserializeWebviewPanel(restored, state);
      await flush();
      assert.equal(restored.disposed, !open);
      if (open) {
        t.panels.sessionEvents.jobRemoved('abcd0001');
        assert.equal(t.panels.entries.get(panelSid(1)).state.jobId, undefined);
      }
    } finally {
      t.cleanup();
    }
  }
});

test('after a reload a tab whose job another window removed closes but keeps its queued messages and plan comments; a deleted one loses them', async () => {
  for (const [name, onDisk, kept] of [['handed off or dismissed', true, true], ['deleted', false, false]]) {
    const w = watching([]);
    const t = setup({ rows: { sessions: [] } });
    try {
      if (onDisk) fs.writeFileSync(path.join(w.configDir, 'projects', 'p', `${panelSid(1)}.jsonl`), '{}\n');
      t.panels.goneReason = (state) => w.watch.goneReason(state);
      const dropped = [];
      t.panels.planReview.store.drop = (id) => dropped.push(id);
      await t.context.globalState.update(QUEUE_KEY, { [panelSid(1)]: [held('later')] });
      await t.panels.open({ sessionId: panelSid(1), name: 'Session 1', cwd: DOCS });
      const state = { ...t.panels.entries.get(panelSid(1)).state, jobId: 'abcd0001' };
      t.all.at(-1).dispose();
      const restored = t.fake.vscode.window.createWebviewPanel('familiar.panel', state.title, {}, {});
      await t.fake.state.serializers.get('familiar.panel').deserializeWebviewPanel(restored, state);
      await waitFor(() => restored.disposed, `${name}: the tab to close`);
      await flush();
      assert.deepEqual(dropped, kept ? [] : [panelSid(1)], name);
      const queued = () => Boolean(t.context.globalState.get(QUEUE_KEY)[panelSid(1)]);
      if (kept) assert.ok(queued(), name);
      else await waitFor(() => !queued(), `${name}: the queue to be discarded`);
    } finally {
      t.cleanup();
      w.cleanup();
    }
  }
});

test('a config folder that cannot be read is no delete', async () => {
  const w = watching([]);
  const { readdir } = fs.promises;
  try {
    fs.promises.readdir = async () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); };
    assert.equal(await w.watch.goneReason({ sessionId: panelSid(1) }), undefined);
    await w.watch.transcriptGone(path.join(w.configDir, 'projects', 'p', `${panelSid(1)}.jsonl`));
    assert.deepEqual(w.gone(), []);
  } finally {
    fs.promises.readdir = readdir;
    w.cleanup();
  }
});

test('a restored preview of a deleted session closes; of a session that is there it is drawn again', async () => {
  for (const [reason, open] of [[REASONS.deleted, false], [undefined, true]]) {
    const t = setup();
    try {
      t.panels.goneReason = async () => reason;
      const panel = t.fake.vscode.window.createWebviewPanel('familiar.preview', 'p', {}, {});
      await t.fake.state.serializers.get('familiar.preview').deserializeWebviewPanel(panel, { lang: 'mermaid', source: 'graph TD; A', title: 'p', session: panelSid(1) });
      assert.equal(panel.disposed, !open);
    } finally {
      t.cleanup();
    }
  }
});

// ---------- changes made outside the window ----------

/** A SessionWatch on the fake editor's watchers: `rows` is the listing, `gone` what it published. */
function watching(rows = []) {
  const t = setup();
  const { SessionWatch } = require('../../src/vscode/session-watch');
  const events = new SessionEvents();
  const seen = [];
  /** The order of what the watcher says: `noted` before each `changed`. */
  const said = [];
  events.subscribe((e) => { seen.push(e); said.push(e.type); });
  const configDir = path.join(tempDir('test-watch-'), 'claude');
  fs.mkdirSync(path.join(configDir, 'projects', 'p'), { recursive: true });
  const watch = new SessionWatch({
    events, life: t.life, configDir, list: async () => rows, noted: () => said.push('noted'), settleMs: 5, coalesceMs: 5,
    sessionOfJob: (id) => (id === 'abcd0001' ? panelSid(1) : undefined),
  });
  // The watchers hand their work to these three; keeping its promises lets a test wait for the work itself, however slow the file system is.
  const running = [];
  for (const name of ['jobWritten', 'jobGone', 'transcriptGone']) {
    const handle = watch[name].bind(watch);
    watch[name] = (file) => {
      const done = handle(file);
      running.push(done);
      return done;
    };
  }
  const settled = async () => {
    await Promise.all(running.splice(0));
    // A `changed` held back by the coalescing window goes out when the window ends.
    await waitFor(() => !watch.quiet, 'the held-back change to go out');
  };
  const disposables = watch.start();
  const [projects, jobs] = t.fake.state.watchers.slice(-2);
  const uri = (...parts) => t.fake.vscode.Uri.file(path.join(configDir, ...parts));
  return {
    watch, events, seen, said, configDir, projects, jobs, uri, settled,
    gone: () => seen.filter((e) => e.type === 'gone').map((e) => [e.sessionId, e.reason]),
    cleanup() {
      for (const d of disposables) d.dispose();
      t.cleanup();
    },
  };
}

test('a transcript deleted outside is a delete; one that only moved (/cd) is not', async () => {
  const w = watching();
  try {
    fs.mkdirSync(path.join(w.configDir, 'projects', 'q'));
    fs.writeFileSync(path.join(w.configDir, 'projects', 'q', `${panelSid(2)}.jsonl`), '{}\n');
    w.projects.deleted.fire(w.uri('projects', 'p', `${panelSid(2)}.jsonl`));
    w.projects.deleted.fire(w.uri('projects', 'p', `${panelSid(1)}.jsonl`));
    w.projects.deleted.fire(w.uri('projects', 'p', 'not-a-session.jsonl'));
    await w.settled();
    assert.deepEqual(w.gone(), [[panelSid(1), REASONS.deleted]]);
  } finally {
    w.cleanup();
  }
});

test('a job removed outside is a dismiss; not when Familiar removed it, when it is listed anew, or when it is still there', async () => {
  const relisted = [{ sessionId: panelSid(1), kind: 'background', id: 'ffff0001' }];
  const cases = [
    ['outside claude rm', [], () => {}, [[panelSid(1), REASONS.dismissed]]],
    ['own removal', [], (w) => w.events.jobRemoved('abcd0001'), []],
    ['listed under a new job (/cd)', relisted, () => {}, []],
    ['folder still there', [], (w) => fs.mkdirSync(path.join(w.configDir, 'jobs', 'abcd0001'), { recursive: true }), []],
  ];
  for (const [name, rows, prepare, expected] of cases) {
    const w = watching(rows);
    try {
      prepare(w);
      w.jobs.deleted.fire(w.uri('jobs', 'abcd0001'));
      w.jobs.deleted.fire(w.uri('jobs', 'abcd0001', 'timeline.jsonl'));
      await w.settled();
      assert.deepEqual(w.gone(), expected, name);
    } finally {
      w.cleanup();
    }
  }
});

test('a job another window removed after a hand-off is no dismiss while a process has the session; without one its held messages are kept', async () => {
  const chat = { sessionId: panelSid(1), kind: 'interactive', pid: DEAD_PID };
  const cases = [
    ['handed to a chat panel', [chat], true, []],
    ['a process of another session', [{ ...chat, sessionId: panelSid(2) }], true, [[REASONS.dismissed, false]]],
    ['dismissed, the conversation is on disk', [], true, [[REASONS.dismissed, false]]],
    ['dismissed, no conversation', [], false, [[REASONS.dismissed, true]]],
  ];
  for (const [name, rows, onDisk, expected] of cases) {
    const w = watching(rows);
    try {
      if (onDisk) fs.writeFileSync(path.join(w.configDir, 'projects', 'p', `${panelSid(1)}.jsonl`), '{}\n');
      w.jobs.deleted.fire(w.uri('jobs', 'abcd0001'));
      await w.settled();
      assert.deepEqual(w.seen.filter((e) => e.type === 'gone').map((e) => [e.reason, e.purge]), expected, name);
    } finally {
      w.cleanup();
    }
  }
});

test('a job state write is a change only when its name, state, session or folder differ', async () => {
  const w = watching();
  try {
    const file = path.join(w.configDir, 'jobs', 'abcd0001', 'state.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const write = async (state) => {
      fs.writeFileSync(file, JSON.stringify(state));
      const before = w.seen.length;
      w.jobs.changed.fire(w.uri('jobs', 'abcd0001', 'state.json'));
      await w.settled();
      return w.seen.length - before;
    };
    assert.equal(await write({ sessionId: panelSid(1), name: 'a', state: 'working' }), 1);
    assert.equal(await write({ sessionId: panelSid(1), name: 'a', state: 'working', tokens: 5 }), 0, 'other fields do not count');
    assert.equal(await write({ sessionId: panelSid(1), name: 'b', state: 'working' }), 1, 'a rename');
  } finally {
    w.cleanup();
  }
});

test('goneReason: deleted, dismissed, present, and unknown when the listing fails', async () => {
  const w = watching([]);
  try {
    const gone = (state) => w.watch.goneReason(state);
    assert.equal(await gone({ sessionId: panelSid(1) }), REASONS.deleted);
    fs.writeFileSync(path.join(w.configDir, 'projects', 'p', `${panelSid(1)}.jsonl`), '{}\n');
    assert.equal(await gone({ sessionId: panelSid(1) }), undefined, 'a saved session');
    assert.equal(await gone({ sessionId: panelSid(1), jobId: 'abcd0001' }), REASONS.dismissed);
    w.watch.list = async () => [{ sessionId: panelSid(1), kind: 'interactive', pid: DEAD_PID }];
    assert.equal(await gone({ sessionId: panelSid(1), jobId: 'abcd0001' }), undefined, 'a chat panel has it now');
    w.watch.list = async () => { throw new Error('no CLI'); };
    assert.equal(await gone({ sessionId: panelSid(2) }), undefined);
  } finally {
    w.cleanup();
  }
});

// ---------- the sidebar's actions reaching an open tab ----------

/** A window with running job 1 and stopped job 2 in one folder; the tab of each is open. */
async function sidebar(options = {}) {
  const t = window(options);
  const dir = t.dir('proj-a');
  t.write(dir, sid(1));
  t.write(dir, sid(2));
  t.rows.push(job(1, { cwd: dir, pid: DEAD_PID, state: 'blocked' }), job(2, { cwd: dir }));
  await t.command('familiar.refresh');
  const rows = await waitFor(async () => {
    const found = [];
    const walk = async (nodes) => {
      for (const n of nodes) {
        if (n.session) found.push(n);
        else if (n.children) await walk(await n.children());
      }
    };
    await walk(await t.view('background').options.treeDataProvider.getChildren());
    return found.length === 2 && found;
  }, 'the two Background rows');
  const rowOf = (n) => rows.find((r) => r.session.sessionId === sid(n));
  const tab = async (n) => {
    await t.command('familiar.openPanel', rowOf(n));
    return t.run.fake.state.panels.at(-1);
  };
  return { t, dir, rowOf, tab };
}

test('sidebar Delete closes the open tab, and the question names the queued messages', async () => {
  const { t, rowOf, tab } = await sidebar({ answers: ['Delete'] });
  try {
    await t.run.context.globalState.update(QUEUE_KEY, { [sid(2)]: [held('one'), held('two')] });
    const panel = await tab(2);
    const other = await tab(1);
    await t.command('familiar.deletePermanently', rowOf(2));
    await waitFor(() => panel.disposed, 'the tab to close');
    assert.equal(other.disposed, false);
    assert.match(t.messages('warning')[0].detail, /2 queued messages of its chat tab are discarded\./);
    assert.equal(t.run.context.globalState.get(QUEUE_KEY)[sid(2)], undefined);
  } finally {
    t.cleanup();
  }
});

test('sidebar Delete answered with nothing keeps the tab and the queue', async () => {
  const { t, rowOf, tab } = await sidebar();
  try {
    await t.run.context.globalState.update(QUEUE_KEY, { [sid(2)]: [held('one')] });
    const panel = await tab(2);
    await t.command('familiar.deletePermanently', rowOf(2));
    assert.equal(panel.disposed, false);
    assert.equal(t.run.context.globalState.get(QUEUE_KEY)[sid(2)].length, 1);
  } finally {
    t.cleanup();
  }
});

test('Delete All of a folder group closes every tab of its sessions', async () => {
  const { t, tab } = await sidebar({ answers: ['Stop and Delete'] });
  try {
    const panels = [await tab(1), await tab(2)];
    const [group] = await t.view('background').options.treeDataProvider.getChildren();
    await t.command('familiar.group.delete', group);
    await waitFor(() => panels.every((p) => p.disposed), 'both tabs to close');
  } finally {
    t.cleanup();
  }
});

test('sidebar Dismiss closes the tab at once, says what is queued, and Restore reopens it', async () => {
  const { t, rowOf, tab } = await sidebar({ answers: ['Restore'] });
  try {
    await t.run.context.globalState.update(QUEUE_KEY, { [sid(2)]: [held('one')] });
    const panel = await tab(2);
    const before = t.run.fake.state.panels.length;
    await t.command('familiar.remove', rowOf(2));
    assert.equal(panel.disposed, true);
    assert.equal(t.messages('info').some((m) => /Dismissed "Chat 2" from Background\. 1 queued message/.test(m.message)), true);
    await waitFor(() => t.run.fake.state.panels.length > before && !t.run.fake.state.panels.at(-1).disposed, 'the tab back');
    assert.equal(t.run.context.globalState.get(QUEUE_KEY)[sid(2)].length, 1, 'nothing was discarded');
  } finally {
    t.cleanup();
  }
});

test('Dismiss All of a folder group closes the tabs', async () => {
  const { t, tab } = await sidebar({ answers: ['Remove'] });
  try {
    const panels = [await tab(1), await tab(2)];
    const [group] = await t.view('background').options.treeDataProvider.getChildren();
    await t.command('familiar.group.remove', group);
    await waitFor(() => panels.every((p) => p.disposed), 'both tabs to close');
  } finally {
    t.cleanup();
  }
});

test('outside the window: a deleted transcript closes the tab, a rename retitles it, both without a manual refresh', async () => {
  const { t, dir, tab } = await sidebar();
  try {
    const panel = await tab(2);
    const watcher = (name) => t.run.fake.state.watchers.find((w) => String(w.pattern.base.fsPath).endsWith(name));
    const uri = (file) => t.run.fake.vscode.Uri.file(file);
    t.rows.find((r) => r.sessionId === sid(2)).name = 'Renamed outside';
    const state = path.join(t.run.configDir, 'jobs', 'ab12cd02', 'state.json');
    fs.writeFileSync(state, JSON.stringify({ sessionId: sid(2), cwd: dir, name: 'Renamed outside', state: 'done' }));
    watcher('jobs').changed.fire(uri(state));
    await waitFor(() => panel.title.startsWith('Renamed outside'), 'the new title');
    fs.rmSync(t.transcriptIn(dir, sid(2)));
    watcher('projects').deleted.fire(uri(t.transcriptIn(dir, sid(2))));
    await waitFor(() => panel.disposed, 'the tab to close');
  } finally {
    t.cleanup();
  }
});

test('the other-section rule: Archive and Unarchive keep the tab open', async () => {
  const { t, rowOf, tab } = await sidebar();
  try {
    const panel = await tab(2);
    await t.command('familiar.archive', rowOf(2));
    await t.command('familiar.unarchive', rowOf(2));
    assert.equal(panel.disposed, false);
  } finally {
    t.cleanup();
  }
});

test('an open Switch Session pick drops a deleted session without being reopened', async () => {
  const t = setup();
  const { SessionPicker } = require('../../src/vscode/session-picker');
  try {
    let entries = [{ sessionId: panelSid(1), label: 'one' }, { sessionId: panelSid(2), label: 'two' }];
    const picker = new SessionPicker({ list: async () => entries, rowOf: (e) => ({ sessionId: e.sessionId }), open: () => {}, run: () => {} });
    const shown = picker.show();
    const pick = t.fake.state.pickers.at(-1);
    await flush();
    assert.equal(pick.items.length, 2);
    entries = entries.slice(1);
    await picker.refresh();
    assert.deepEqual(pick.items.map((i) => i.label), ['two']);
    pick.hide();
    await shown;
    await picker.refresh();
  } finally {
    t.cleanup();
  }
});

// ---------- Background without groups ----------

test('custom grouping lists the sessions directly while there is no group; the first group brings Ungrouped, deleting the last removes it', async () => {
  const t = window({ settings: { 'familiar.background.groupBy': 'custom' }, answers: ['Delete Group'] });
  try {
    const dir = t.dir('proj-a');
    t.rows.push(job(1, { cwd: dir, pid: DEAD_PID, state: 'blocked' }), job(2, { cwd: dir, pid: DEAD_PID, state: 'blocked' }));
    const roots = () => t.view('background').options.treeDataProvider.getChildren();
    const shape = async () => (await roots()).map((n) => n.label);
    const until = (want, what) => waitFor(async () => JSON.stringify(await shape()) === JSON.stringify(want), what);
    await t.command('familiar.refresh');
    await until(['Chat 1', 'Chat 2'], 'the flat list');
    assert.ok((await roots()).every((n) => n.session));
    t.run.fake.state.input = 'backend';
    await t.command('familiar.newGroup');
    await until(['backend', 'Ungrouped'], 'the first group');
    const [group] = await roots();
    await t.run.context.globalState.update(`familiar.assign.${sid(1)}`, 'backend');
    await t.run.context.globalState.update(`familiar.assign.${sid(2)}`, 'backend');
    await t.command('familiar.refresh');
    await until(['backend'], 'every session grouped');
    await t.command('familiar.deleteGroup', group);
    await until(['Chat 1', 'Chat 2'], 'the flat list again');
  } finally {
    t.cleanup();
  }
});

test('a change is noted before it is published, also one that a burst folds away', async () => {
  const w = watching();
  try {
    w.said.length = 0;
    w.watch.poke();
    w.watch.poke();
    assert.deepEqual(w.said, ['noted', 'changed', 'noted']);
    await w.settled();
    assert.equal(w.said.filter((s) => s === 'changed').length, 2);
  } finally {
    w.cleanup();
  }
});

test('a session file is a change when its session starts, does something else or ends; a wait that a hook answers at once is none', async () => {
  const w = watching();
  const dir = path.join(w.configDir, 'sessions');
  const file = path.join(dir, '4242.json');
  const write = (status, more = {}) => fs.writeFileSync(file, JSON.stringify({ pid: 4242, sessionId: panelSid(1), status, statusUpdatedAt: Date.now(), ...more }));
  const changes = () => w.seen.filter((e) => e.type === 'changed').length;
  const next = async (act, what) => {
    const before = changes();
    act();
    await waitFor(() => changes() > before, what, 2000);
    await w.settled();
  };
  const still = async (act, what) => {
    const before = changes();
    act();
    await delay(400);
    assert.equal(changes(), before, what);
  };
  try {
    assert.equal(w.watch.isWatching(), false, 'no folder yet');
    fs.mkdirSync(dir);
    assert.equal(w.watch.isWatching(), true, 'watched once it is there');
    await next(() => write('busy'), 'a start');
    await still(() => write('busy', { tokens: 5 }), 'other fields do not count');
    await still(() => { write('waiting', { waitingFor: 'permission prompt' }); setTimeout(() => write('busy'), 200); }, 'answered at once');
    await delay(700);
    await next(() => write('waiting', { waitingFor: 'permission prompt' }), 'a wait that stays');
    await next(() => write('idle'), 'the end of a turn');
    await next(() => fs.unlinkSync(file), 'the end of the session');
    fs.rmdirSync(dir);
    await waitFor(() => w.watch.sessions === undefined, 'the watcher of a deleted folder to close');
    assert.equal(w.watch.isWatching(), false);
  } finally {
    w.cleanup();
  }
});
