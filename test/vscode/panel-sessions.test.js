'use strict';
// Epic E7: the list the Switch Session pick shows (it was the History popover's), New session (folder pick, draft tab, background start, attach) and a tab that follows
// its job across `/clear` and `/cd`, against the fake editor. No real session is ever started: the starter is a stand-in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { cleanup, NO_APPROVAL_HOOK } = require('../core/helpers');
const { setup, sid, DOCS, OTHER, NOW, MIN } = require('./panel-fixture');
const { Transcript } = require('../core/transcript-fixture');
const { LIST_ATTEMPTS } = require('../../src/core/panel-newchat');

/** A test of the approval hook's cards: skipped on Windows, where Familiar builds no hook. */
const hookTest = (name, fn) => test(name, { skip: NO_APPROVAL_HOOK }, fn);

test.after(cleanup);

const flush = () => new Promise((resolve) => setImmediate(resolve));
const SITE = path.resolve('work-site');
const project = (n, title, ageMin, cwd = DOCS, extra = {}) => ({ sessionId: sid(n), title, lastActivity: NOW - ageMin * MIN, cwd, ...extra });
const job = (n, extra = {}) => ({ id: `aa${String(n).padStart(6, '0')}`, kind: 'background', sessionId: sid(n), cwd: DOCS, name: `Job ${n}`, ...extra });

// ---------- Switch Session (the list the quick pick shows; the History popover lists a chat's messages now) ----------

test('switch session list: every folder, newest first, one entry per session; a title is cleaned and a chat with no conversation is not listed', async () => {
  const t = setup({ rows: { projects: [project(10, ' a\n\u202eb ', 1), project(11, '<img src=x onerror=1>', 2, SITE), { ...project(12, 'Empty', 3), empty: true }] } });
  try {
    await t.open(1);
    const list = await t.panels.sessions.historyList();
    assert.deepEqual(list.map((e) => e.label), ['a b', '<img src=x onerror=1>']);
    assert.deepEqual(list.map((e) => e.cwd), [DOCS, SITE]);
    assert.deepEqual(list.map((e) => typeof e.time), ['string', 'string']);
  } finally {
    t.cleanup();
  }
});

test('one label rule: a session opened from Switch Session keeps its tab title when the views redraw, and a rename follows', async () => {
  const rows = { projects: [project(10, 'ai title', 1)], sessions: [job(10, { name: 'Docs sweep', updatedAt: NOW - 2 * MIN })] };
  const t = setup({ rows });
  try {
    await t.open(1);
    const [entry] = await t.panels.sessions.historyList();
    await t.panels.open({ sessionId: entry.sessionId, name: entry.label, cwd: entry.cwd });
    await waitFor(() => t.all.length === 2, 'the chosen session');
    const opened = t.all[1];
    assert.equal(opened.title, 'Docs sweep');
    opened.send({ v: 1, type: 'ready' });
    await waitFor(() => opened.got('init').length, 'init');
    t.panels.sync();
    assert.deepEqual(opened.got('title'), [], 'no flip at the first redraw');
    t.data.sessions[0] = { ...t.data.sessions[0], name: 'Renamed' };
    t.panels.sync();
    assert.equal(opened.title, 'Renamed');
  } finally {
    t.cleanup();
  }
});

// ---------- New session ----------

test('new session: the pick offers this tab\'s folder first and the open folders, then Browse; the choice opens a draft tab, starts the session there and attaches the tab', async () => {
  const t = setup({ fake: { folders: [DOCS, SITE] } });
  try {
    t.fake.state.quickPick = (items) => items[0];
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => t.all.length === 2, 'the new tab');
    const { items, options } = t.fake.state.quickPicks[0];
    assert.deepEqual(items.map((i) => i.detail || i.label), [DOCS, SITE, 'Choose another folder\u2026'], 'the tab\'s folder is first and listed once');
    assert.deepEqual(items.slice(0, 2).map((i) => i.description), ['This session\'s folder', 'Open in this window']);
    assert.equal(options.placeHolder, 'Choose the folder for the new session');
    await waitFor(() => t.panels.entries.has(sid(501)), 'the tab attached to the new session');
    assert.deepEqual(t.calls.start, [DOCS]);
    const tab = t.all[1];
    assert.equal(tab.title, 'New session', 'the title stays until the session has a name');
    assert.equal(t.panels.entries.size, 2, 'the draft key is gone');
    assert.deepEqual(t.events.map((e) => e.type), ['chat.newRequested', 'chat.started']);
    assert.equal(t.events[0].cwd, DOCS);
    assert.deepEqual([t.events[1].sessionId, t.events[1].jobId], [sid(501), 'aa000501']);
    assert.equal(panel.disposed, false, 'the current tab stays');
    tab.send({ v: 1, type: 'ready' });
    await waitFor(() => tab.got('init').length, 'init');
    const { state, controls } = tab.got('init')[0];
    assert.deepEqual(state, { v: 2, sessionId: sid(501), jobId: 'aa000501', title: 'New session', bookmarksOpen: false, cwd: DOCS });
    assert.equal(state.draftId, undefined);
    assert.equal(controls.newChat, 'enabled');
  } finally {
    t.cleanup();
  }
});

hookTest('new session: the session starts with its own approval hook settings file, and the cards find the folder again through the link to the session the CLI picked', async () => {
  const t = setup();
  try {
    t.fake.state.quickPick = (items) => items[0];
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => t.panels.entries.has(sid(501)), 'the tab attached to the new session');
    const [args] = t.calls.startArgs;
    assert.equal(args[0], '--settings');
    assert.equal(args.length, 2, 'no --session-id: --bg ignores it');
    const draftId = path.basename(args[1], '.json');
    const settings = JSON.parse(fs.readFileSync(args[1], 'utf8'));
    assert.deepEqual(Object.keys(settings).sort(), ['hooks'], 'Familiar\'s own file: hooks only (no environment, no mode, nothing of the owner\'s)');
    assert.match(draftId, /^n[a-z0-9]+$/, 'named after the draft');
    assert.ok(path.resolve(args[1]).startsWith(path.resolve(t.context.globalStorageUri.fsPath)), 'under the extension\'s own storage');
    const tab = t.panels.entries.get(sid(501));
    // The file exists before its text is written, so the wait is for the text.
    const link = path.join(t.panels.cards.bindRoot, sid(501));
    await waitFor(() => fs.existsSync(link) && fs.readFileSync(link, 'utf8') !== '', 'the link file');
    assert.equal(fs.readFileSync(link, 'utf8'), draftId, 'the session is linked to the folder made for it');
    assert.equal(await t.panels.cards.hasSettingsFile(tab), true, 'a reload still knows the session has the hook');
    assert.ok(t.panels.cards.recs.has(sid(501)) && !t.panels.cards.recs.has(draftId), 'the record follows the tab\'s new key');
  } finally {
    t.cleanup();
  }
});

test('new session: with no storage folder the session starts with no hook arguments and the terminal keeps its dialogs', async () => {
  const t = setup();
  try {
    t.panels.sessions.cardSettings = () => { throw new Error('the approval cards are not available'); };
    t.fake.state.quickPick = (items) => items[0];
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => t.panels.entries.has(sid(501)), 'the tab attached to the new session');
    assert.deepEqual(t.calls.startArgs, [[]]);
  } finally {
    t.cleanup();
  }
});

test('new session: a page that was ready before the session was attached is sent init again, with the session', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const t = setup({
    start: async (cwd) => { await gate; return { ok: true, jobId: 'aa000777', sessionId: sid(777), row: job(777, { cwd }) }; },
  });
  try {
    t.fake.state.quickPick = (items) => items[0];
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => t.all.length === 2, 'the draft tab');
    const draft = t.all[1];
    draft.send({ v: 1, type: 'ready' });
    await waitFor(() => draft.got('init').length === 1, 'the first init');
    assert.equal(draft.got('init')[0].state.draftId !== undefined, true, 'a draft while the session starts');
    assert.equal(draft.got('init')[0].state.sessionId, undefined);
    release();
    await waitFor(() => draft.got('init').length === 2, 'the second init');
    assert.equal(draft.got('init')[1].state.sessionId, sid(777));
    assert.equal(draft.got('init')[1].state.draftId, undefined);
  } finally {
    t.cleanup();
  }
});

test('new session: Choose another folder opens the folder picker at this tab\'s folder; its pick is the folder; a cancelled pick, a cancelled dialog and a relative path start nothing', async () => {
  const t = setup();
  try {
    const panel = await t.open(1);
    t.fake.state.quickPick = (items) => items[items.length - 1];
    t.fake.state.openDialog = (options) => { t.dialog = options; return [{ fsPath: SITE }]; };
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => t.calls.start.length === 1, 'a start');
    assert.deepEqual(t.calls.start, [SITE]);
    assert.equal(t.dialog.canSelectFolders, true);
    assert.equal(t.dialog.canSelectMany, false);
    assert.equal(t.dialog.openLabel, 'Start session here');
    assert.equal(t.dialog.defaultUri.fsPath, DOCS);
    await waitFor(() => t.all.length === 2, 'the tab');

    for (const picked of [undefined, [], [{ fsPath: 'relative/dir' }], [{ fsPath: '' }]]) {
      t.fake.state.openDialog = () => picked;
      panel.send({ v: 1, type: 'chat.new' });
      await flush();
      await flush();
    }
    t.fake.state.quickPick = () => undefined;
    panel.send({ v: 1, type: 'chat.new' });
    await flush();
    await flush();
    assert.equal(t.calls.start.length, 1, 'nothing else started');
    assert.equal(t.all.length, 2, 'no draft tab for a pick that was not made');
  } finally {
    t.cleanup();
  }
});

test('new session: with no folder to offer the folder picker opens at once; a second click while a pick is open adds nothing', async () => {
  const t = setup({ fake: { folders: [] } });
  try {
    t.fake.state.openDialog = () => [{ fsPath: SITE }];
    const panel = await t.open(1, { cwd: undefined });
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => t.calls.start.length === 1, 'a start');
    assert.equal(t.fake.state.quickPicks.length, 0, 'no quick pick of one item');
  } finally {
    t.cleanup();
  }
  const u = setup();
  try {
    let release;
    u.fake.state.quickPick = () => new Promise((resolve) => { release = resolve; });
    const panel = await u.open(1);
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => u.fake.state.quickPicks.length === 1, 'the pick');
    panel.send({ v: 1, type: 'chat.new' });
    panel.send({ v: 1, type: 'chat.new' });
    await flush();
    assert.equal(u.fake.state.quickPicks.length, 1, 'a double click is one pick');
    release(undefined);
    await flush();
    assert.equal(u.all.length, 1);
  } finally {
    u.cleanup();
  }
});

test('new session: a failed start keeps the draft tab with one sentence and no notice (folder, CLI, not listed); Retry starts again', async () => {
  const cases = [
    [{ ok: false, reason: 'folder' }, 'That folder is not available, so no session was started'],
    [{ ok: false, reason: 'unlisted' }, 'The session started but is not listed yet. Find it under Background'],
    [{ ok: false, reason: 'cli', error: Object.assign(new Error('Workspace not trusted\nsecond line'), { code: 1 }) }, 'The session could not start: Workspace not trusted'],
    [{ ok: false, reason: 'cli', error: Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }) }, 'The session could not start: Claude Code CLI not found. Install Claude Code or set familiar.claudePath.'],
  ];
  for (const [failure, message] of cases) {
    let fail = true;
    const t = setup({ start: (cwd) => (fail ? failure : { ok: true, jobId: 'aa000889', sessionId: sid(889), row: { ...job(889), cwd } }) });
    try {
      t.fake.state.quickPick = (items) => items[0];
      const panel = await t.open(1);
      panel.send({ v: 1, type: 'chat.new' });
      await waitFor(() => t.all.length === 2, 'the draft tab');
      const draft = t.all[1];
      draft.send({ v: 1, type: 'ready' });
      await waitFor(() => draft.got('transcript.status').some((m) => m.status === 'startFailed'), 'the failure in the tab');
      assert.equal(draft.got('transcript.status').find((m) => m.status === 'startFailed').note.split('\n')[0], message);
      assert.equal(draft.disposed, false, 'the tab stays');
      assert.equal(t.fake.state.messages.length, 0, 'the tab says it, no notice');
      fail = false;
      draft.send({ v: 1, type: 'transcript.retry' });
      await waitFor(() => t.events.some((e) => e.type === 'chat.started'), 'the retried start');
      assert.equal(t.calls.start.length, 2);
      assert.equal(t.panels.size, 2);
    } finally {
      t.cleanup();
    }
  }
});

const UNLISTED = { ok: false, reason: 'unlisted', jobId: 'aa000777' };
const lateJob = () => job(777, { name: undefined });

/** Press New session in a first tab and wait until the start of the draft failed. Resolves the draft's panel. */
async function failedDraft(t) {
  t.life.sleep = async () => undefined;
  t.fake.state.quickPick = (items) => items[0];
  const panel = await t.open(1);
  panel.send({ v: 1, type: 'chat.new' });
  await waitFor(() => t.all.length === 2, 'the draft tab');
  const draft = t.all[1];
  draft.send({ v: 1, type: 'ready' });
  await waitFor(() => draft.got('transcript.status').some((m) => m.status === 'startFailed'), 'the failure in the tab');
  return draft;
}

test('new session: Retry after "not listed yet" takes the session that was started, not a second one', async () => {
  const t = setup({ start: UNLISTED });
  try {
    const draft = await failedDraft(t);
    let reads = 0;
    t.panels.sessions.refreshList = () => { reads += 1; if (reads === 3) t.data.sessions = [lateJob()]; };
    draft.send({ v: 1, type: 'transcript.retry' });
    await waitFor(() => t.panels.entries.has(sid(777)), 'the tab of the session that was started');
    assert.equal(t.panels.entries.get(sid(777)).panel, draft);
    assert.equal(t.calls.start.length, 1, 'nothing is started twice');
    assert.equal(reads, 3, 'a fresh listing is asked for each look');
    assert.deepEqual(t.context.workspaceState.keys(), [], 'the note of the job is gone');
  } finally {
    t.cleanup();
  }
});

test('new session: a session that is listed after its tab gave up takes the tab by itself', async () => {
  const t = setup({ start: UNLISTED });
  try {
    const draft = await failedDraft(t);
    t.data.sessions = [job(776), lateJob()];
    t.panels.sync();
    assert.equal(t.panels.entries.get(sid(777)).panel, draft);
    assert.equal(t.panels.entries.get(sid(777)).startError, '', 'Retry of this tab is the transcript\'s again');
    assert.equal(t.calls.start.length, 1);
  } finally {
    t.cleanup();
  }
});

test('new session: a session that takes its tab while Retry still checks the folder stays there; nothing else is started', async () => {
  const t = setup({ start: UNLISTED });
  try {
    const draft = await failedDraft(t);
    let release;
    const checked = new Promise((resolve) => { release = resolve; });
    let asked = 0;
    t.panels.sessions.starter.off = () => { asked += 1; return checked; };
    draft.send({ v: 1, type: 'transcript.retry' });
    await waitFor(() => asked === 1, 'the check of the folder');
    t.data.sessions = [lateJob()];
    t.panels.sync();
    release(false);
    await flush();
    await flush();
    assert.equal(t.calls.start.length, 1, 'no second session');
    assert.deepEqual([...t.panels.entries.keys()], [sid(1), sid(777)]);
    assert.equal(t.panels.entries.get(sid(777)).panel, draft);
  } finally {
    t.cleanup();
  }
});

test('new session: Retry starts a new session only when the one it started is not listed after the wait', async () => {
  let first = true;
  const t = setup({ start: () => { const result = first ? UNLISTED : { ok: true, jobId: 'aa000778', sessionId: sid(778), row: job(778) }; first = false; return result; } });
  try {
    const draft = await failedDraft(t);
    let reads = 0;
    t.panels.sessions.refreshList = () => { reads += 1; };
    draft.send({ v: 1, type: 'transcript.retry' });
    await waitFor(() => t.panels.entries.has(sid(778)), 'the new session');
    assert.equal(reads, LIST_ATTEMPTS);
    assert.equal(t.calls.start.length, 2);
  } finally {
    t.cleanup();
  }
});

test('new session: a window reload while the session starts: the restored tab finds the session, and Retry starts no second one', async () => {
  let release;
  const t = setup({ start: async (cwd, isCancelled) => { isCancelled('aa000777'); await new Promise((resolve) => { release = resolve; }); return UNLISTED; } });
  let saved;
  try {
    t.fake.state.quickPick = (items) => items[0];
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => release, 'the start');
    saved = { state: [...t.panels.entries.values()].find((e) => e.state.draftId).state, store: t.context.workspaceState };
  } finally {
    t.cleanup();
    release();
  }
  const u = setup();
  try {
    u.panels.sessions.memento = saved.store;
    const restored = await u.fake.restorePanel('familiar.panel', saved.state);
    assert.match([...u.panels.entries.values()][0].startError, /./, 'the start was interrupted');
    u.data.sessions = [lateJob()];
    u.panels.sync();
    assert.equal(u.panels.entries.get(sid(777)).panel, restored);
    assert.deepEqual(u.calls.start, []);
    assert.deepEqual(saved.store.keys(), []);
  } finally {
    u.cleanup();
  }
});

test('new session: closing the tab of a failed start forgets its job; a stored value that is no job id is not used', async () => {
  const t = setup({ start: UNLISTED });
  try {
    const draft = await failedDraft(t);
    assert.equal(t.context.workspaceState.keys().length, 1);
    const [key] = t.context.workspaceState.keys();
    await t.context.workspaceState.update(key, '../x');
    assert.equal(t.panels.sessions.startedJob([...t.panels.entries.values()].find((e) => e.state.draftId)), undefined);
    draft.dispose();
    assert.deepEqual(t.context.workspaceState.keys(), []);
  } finally {
    t.cleanup();
  }
});

test('new session: a draft tab the user closed while the session started is not attached and says nothing; one cancelled start says nothing', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const t = setup({ start: async (cwd, isCancelled) => { await gate; return isCancelled() ? { ok: false, reason: 'cancelled' } : { ok: true, jobId: 'aa000888', sessionId: sid(888), row: job(888) }; } });
  try {
    t.fake.state.quickPick = (items) => items[0];
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => t.all.length === 2, 'the draft tab');
    t.all[1].dispose();
    release();
    await flush();
    await flush();
    assert.equal(t.panels.entries.has(sid(888)), false);
    assert.deepEqual(t.fake.state.messages, []);
    assert.deepEqual(t.events.map((e) => e.type), ['chat.newRequested']);
  } finally {
    t.cleanup();
  }
});

test('new session: refused in Restricted Mode with the one explanation; the starter is never called and no tab opens', async () => {
  const t = setup({ fake: { trusted: false } });
  try {
    t.fake.state.quickPick = () => { throw new Error('no pick in Restricted Mode'); };
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => t.fake.state.messages.length > 0, 'the explanation');
    assert.match(t.fake.state.messages[0].message, /^New session starts the claude CLI in a workspace folder/);
    assert.deepEqual(t.calls.start, []);
    assert.equal(t.all.length, 1);
  } finally {
    t.cleanup();
  }
});

test('new session: a session that already has a tab closes the draft', async () => {
  const u = setup({ start: { ok: true, jobId: 'aa000009', sessionId: sid(9), row: job(9) } });
  try {
    u.fake.state.quickPick = (items) => items[0];
    const panel = await u.open(1);
    await u.panels.open({ sessionId: sid(9), name: 'already open', cwd: DOCS });
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => u.calls.start.length === 1, 'a start');
    await waitFor(() => u.all[2] && u.all[2].disposed, 'the draft closed');
    assert.equal(u.panels.size, 2, 'the session keeps the tab it had');
  } finally {
    u.cleanup();
  }
});

test('new session: the title follows the session once it has a name; before that it stays "New session"', async () => {
  const t = setup({ rows: { sessions: [] } });
  try {
    t.fake.state.quickPick = (items) => items[0];
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => t.panels.entries.has(sid(501)), 'attached');
    const tab = t.all[1];
    t.data.sessions = [job(501, { name: undefined })];
    t.panels.sync();
    assert.equal(tab.title, 'New session', 'a folder name is not a name');
    t.data.sessions = [job(501, { name: 'Release notes' })];
    t.panels.sync();
    assert.equal(tab.title, 'Release notes');
  } finally {
    t.cleanup();
  }
});

// ---------- following a session ----------

test('follow: when the job gets a new session id (/clear) the tab moves to it: same tab, new key, fresh init, typed event', async () => {
  const t = setup({ rows: { sessions: [job(1)] } });
  try {
    const panel = await t.open(1);
    assert.equal(panel.got('init')[0].state.jobId, 'aa000001', 'the job is known from the first open');
    t.data.sessions = [job(1, { sessionId: sid(2), name: 'Job 1' })];
    t.panels.sync();
    assert.equal(t.panels.entries.has(sid(1)), false);
    assert.equal(t.panels.entries.get(sid(2)).panel, panel);
    assert.equal(t.all.length, 1, 'no new tab');
    await waitFor(() => panel.got('init').length === 2, 'init for the new session');
    assert.deepEqual(panel.got('init')[1].state, { v: 2, sessionId: sid(2), jobId: 'aa000001', title: 'Job 1', bookmarksOpen: false, cwd: DOCS });
    assert.deepEqual(t.events.filter((e) => e.type === 'session.followed'), [{ type: 'session.followed', from: sid(1), to: sid(2), jobId: 'aa000001' }]);
    const again = t.events.length;
    t.panels.sync();
    t.panels.sync();
    assert.equal(t.events.length, again, 'a redraw that changes nothing follows nothing');
    assert.equal(panel.got('init').length, 2);
  } finally {
    t.cleanup();
  }
});

/** Write a request of session `n` into the shared spool as the hook does, and let the window see it. Resolves the card id. */
async function askIn(t, n, stamp, ask = { tool_name: 'Write', tool_input: { file_path: path.join(DOCS, 'a.txt'), content: String(stamp) } }) {
  const id = `${Date.now() - 1000}${String(stamp).padStart(6, '0')}-${stamp}`;
  const { spool } = t.panels.cards;
  fs.writeFileSync(spool.paths.req(id), JSON.stringify({ session_id: sid(n), cwd: DOCS, permission_mode: 'default', ...ask }), { mode: 0o600 });
  await spool.scan();
  return id;
}

hookTest('follow: the approval cards go with the tab through /clear: an open card is still answered, the session stays watched, also after a reload', async () => {
  const t = setup({ rows: { sessions: [job(1)] } });
  try {
    const panel = await t.open(1);
    const { cards } = t.panels;
    await cards.ready;
    await cards.sessionSettings(sid(1));
    const record = cards.recs.get(sid(1));
    const shown = (id) => panel.got('card.upsert').filter((m) => m.card.id === id).pop();
    const before = await askIn(t, 1, 7001);
    await waitFor(() => shown(before), 'the card');

    for (const next of [2, 3]) {
      t.data.sessions = [job(1, { sessionId: sid(next) })];
      t.panels.sync();
      assert.deepEqual([...cards.recs.keys()], [sid(next)], 'one record, under the new session');
      assert.equal(cards.recs.get(sid(next)), record);
      assert.deepEqual([cards.approvalsOf(record).state, cards.approvalsOf(record).route], ['pending', 'hook']);
      await waitFor(() => fs.existsSync(path.join(cards.bindRoot, sid(next))), 'the link to the settings of the first session');
    }
    assert.equal(await cards.hasSettingsFile({ state: { sessionId: sid(3) } }), true, 'watched after a reload too');

    const after = await askIn(t, 3, 7002);
    await waitFor(() => shown(after), 'a request of the new session becomes a card');
    for (const id of [before, after]) {
      panel.send({ v: 1, type: 'card.answer', id, choice: 'once' });
      await waitFor(() => fs.existsSync(cards.spool.paths.dec(id)), 'the decision');
    }
  } finally {
    t.cleanup();
  }
});

hookTest('follow: the comments and the note of an open plan go with the tab through /clear, on the card and in the review tab', async () => {
  const t = setup({ rows: { sessions: [job(1)] } });
  try {
    const panel = await t.open(1);
    const { cards } = t.panels;
    await cards.ready;
    const plan = '# Plan\n\n1. Write a.txt.';
    const id = await askIn(t, 1, 7003, { tool_name: 'ExitPlanMode', tool_input: { plan } });
    const shown = () => panel.got('card.upsert').filter((m) => m.card.id === id).pop();
    await waitFor(shown, 'the plan card');
    panel.send({ v: 1, type: 'plan.review' });
    const review = await waitFor(() => t.all.find((p) => p.viewType === 'familiar.planReview'), 'the review tab');
    const page = () => review.got('show').pop();
    review.send({ type: 'ready' });
    await waitFor(page, 'the plan on show');
    review.send({ type: 'add', key: page().key, start: 0, quote: 'Write a.txt.', text: 'Name it b.txt.' });
    review.send({ type: 'note', key: page().key, note: 'Shorter.' });
    await waitFor(() => page().comments.length === 1 && page().review.note === 'Shorter.', 'the comment and the note');

    t.data.sessions = [job(1, { sessionId: sid(2) })];
    t.panels.sync();
    await waitFor(() => page().session === sid(2), 'the review tab of the new session');
    assert.deepEqual([page().status, page().comments.length, page().review.note], ['pending', 1, 'Shorter.']);
    assert.deepEqual(cards.reviews.read(sid(1), page().key), { comments: [], note: '' }, 'moved, not copied');
    panel.send({ v: 1, type: 'card.answer', id, choice: 'feedback' });
    await waitFor(() => fs.existsSync(cards.spool.paths.dec(id)), 'the decision');
    const sent = fs.readFileSync(cards.spool.paths.dec(id), 'utf8');
    assert.match(sent, /Name it b\.txt\..*Shorter\./);
  } finally {
    t.cleanup();
  }
});

/** Write the transcript of session `n` where the host looks for it, from `texts` (one user turn each). */
function writeTranscript(t, n, ...texts) {
  const tr = new Transcript();
  for (const text of texts) tr.user(text);
  const file = path.join(t.configDir, 'projects', '-work-docs', `${sid(n)}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, tr.text_());
  return file;
}

const lastInit = (panel) => panel.got('transcript.init').filter((m) => m.status !== 'loading').pop();
const textsOf = (msg) => JSON.stringify(msg.items);

test('follow: /clear into a NEW transcript file: the same tab stops reading the old file and shows the new conversation, live', async () => {
  const t = setup({ rows: { sessions: [job(1)] } });
  try {
    writeTranscript(t, 1, 'Old question');
    const panel = await t.open(1);
    await waitFor(() => lastInit(panel), 'the first conversation');
    assert.match(textsOf(lastInit(panel)), /Old question/);
    const fresh = writeTranscript(t, 2, 'After the clear');
    t.data.sessions = [job(1, { sessionId: sid(2) })];
    t.panels.sync();
    await waitFor(() => /After the clear/.test(textsOf(lastInit(panel))) && !/Old question/.test(textsOf(lastInit(panel))), 'the new conversation');
    const tr = new Transcript();
    tr.user('After the clear');
    tr.user('Typed later');
    fs.writeFileSync(fresh, tr.text_());
    await waitFor(() => panel.got('transcript.append').some((m) => /Typed later/.test(JSON.stringify(m.items))) || /Typed later/.test(textsOf(lastInit(panel))), 'a record written after the follow');
  } finally {
    t.cleanup();
  }
});

test('follow: /clear before the new transcript exists: the tab shows nothing of the old conversation, then the new file appears and is shown', async () => {
  const t = setup({ rows: { sessions: [job(1)] } });
  try {
    writeTranscript(t, 1, 'Old question');
    const panel = await t.open(1);
    await waitFor(() => lastInit(panel), 'the first conversation');
    t.data.sessions = [job(1, { sessionId: sid(2) })];
    t.panels.sync();
    await waitFor(() => lastInit(panel) && !/Old question/.test(textsOf(lastInit(panel))), 'the old conversation to go');
    writeTranscript(t, 2, 'First after the clear');
    await waitFor(() => /First after the clear/.test(textsOf(lastInit(panel))), 'the new file to be found');
  } finally {
    t.cleanup();
  }
});

test('follow: /clear that truncates and rewrites the SAME transcript file: the tab shows the rewritten conversation', async () => {
  const t = setup({ rows: { sessions: [job(1)] } });
  try {
    const file = writeTranscript(t, 1, 'Old question with a long text to make the file larger than its rewrite', 'Second old question');
    const panel = await t.open(1);
    await waitFor(() => lastInit(panel), 'the first conversation');
    const tr = new Transcript();
    tr.user('Short');
    fs.writeFileSync(file, tr.text_());
    await waitFor(() => /Short/.test(textsOf(lastInit(panel))) && !/Old question/.test(textsOf(lastInit(panel))), 'the rewritten conversation');
  } finally {
    t.cleanup();
  }
});

test('follow: a second /clear is followed too; and History opened on the old session id opens its own tab', async () => {
  const t = setup({ rows: { sessions: [job(1)], projects: [project(1, 'Before the clear', 10)] } });
  try {
    const panel = await t.open(1);
    t.data.sessions = [job(1, { sessionId: sid(2) })];
    t.panels.sync();
    t.data.sessions = [job(1, { sessionId: sid(3) })];
    t.panels.sync();
    assert.equal(t.panels.entries.get(sid(3)).panel, panel);
    assert.equal(t.panels.entries.size, 1);
    await t.panels.open({ sessionId: sid(1), name: 'Before the clear', cwd: DOCS });
    assert.equal(t.all.length, 2, 'the old conversation is history: its own tab');
    assert.equal(t.panels.entries.size, 2);
  } finally {
    t.cleanup();
  }
});

test('follow: where the new session already has a tab, the following tab is a second view of it and closes; the user looking at it sees the other', async () => {
  const t = setup({ rows: { sessions: [job(1)] } });
  try {
    const panel = await t.open(1);
    const other = await t.open(2);
    t.data.sessions = [job(1, { sessionId: sid(2) })];
    const before = other.revealed.length;
    t.panels.sync();
    assert.equal(panel.disposed, true, 'one tab per session');
    assert.equal(t.panels.entries.get(sid(2)).panel, other);
    assert.equal(t.panels.entries.size, 1);
    assert.equal(other.revealed.length, before + 1, 'the active tab closed, so the other is shown');
    assert.equal(t.events.filter((e) => e.type === 'session.followed').length, 0);
  } finally {
    t.cleanup();
  }
});

test('follow: a hidden second view closes without taking the focus', async () => {
  const t = setup({ rows: { sessions: [job(1)] } });
  try {
    const panel = await t.open(1);
    const other = await t.open(2);
    panel.active = false;
    t.data.sessions = [job(1, { sessionId: sid(2) })];
    const before = other.revealed.length;
    t.panels.sync();
    assert.equal(panel.disposed, true);
    assert.equal(other.revealed.length, before);
  } finally {
    t.cleanup();
  }
});

test('follow: a tab without a job (a saved conversation opened from History) follows nothing, even when another job has the same folder', async () => {
  const t = setup({ rows: { projects: [project(5, 'Saved', 1)] } });
  try {
    await t.open(5);
    t.data.sessions = [job(1), job(2)];
    t.panels.sync();
    assert.equal([...t.panels.entries.keys()].join(), sid(5));
  } finally {
    t.cleanup();
  }
});

test('follow: a job found for a tab later is remembered in the state the page keeps for a reload', async () => {
  const t = setup({ rows: { projects: [project(5, 'Saved', 1)] } });
  try {
    const panel = await t.open(5);
    assert.equal(panel.got('init')[0].state.jobId, undefined);
    t.data.sessions = [job(5)];
    t.panels.sync();
    await waitFor(() => panel.got('state').length === 1, 'the state message');
    assert.equal(panel.got('state')[0].state.jobId, 'aa000005');
    assert.equal(t.panels.entries.get(sid(5)).state.jobId, 'aa000005');
  } finally {
    t.cleanup();
  }
});

test('follow: /cd lists the session under a new job in the new folder: the tab keeps its session, takes the job and folder, reads the new folder and says so', async () => {
  const t = setup({ fake: { folders: [DOCS, SITE] }, rows: { sessions: [job(1)] } });
  try {
    const panel = await t.open(1);
    await waitFor(() => t.calls.readEdits.length > 0, 'the first read');
    const reads = t.calls.readEdits.length;
    t.data.sessions = [job(1, { id: 'bb000002', cwd: SITE })];
    t.panels.sync();
    assert.equal(t.panels.entries.get(sid(1)).panel, panel, 'same session, same tab');
    assert.deepEqual([t.panels.entries.get(sid(1)).state.cwd, t.panels.entries.get(sid(1)).state.jobId], [SITE, 'bb000002']);
    await waitFor(() => panel.got('state').length === 1, 'the state message');
    assert.equal(panel.got('state')[0].state.cwd, SITE);
    assert.deepEqual(t.events.filter((e) => e.type === 'session.moved'), [{ type: 'session.moved', sessionId: sid(1), cwd: SITE }]);
    await waitFor(() => t.calls.readEdits.length > reads && t.calls.readEdits[t.calls.readEdits.length - 1].cwd === SITE, 'a read of the new folder');
    assert.equal(panel.got('init').length, 1, 'no new init: the session is the same');
  } finally {
    t.cleanup();
  }
});

test('follow: transcriptOf finds the transcript by session id after a /cd moved it, and undefined for a session without one', async () => {
  const fs = require('fs');
  const model = require('../../src/core/model');
  const configDir = path.join(require('../core/helpers').tempDir('test-follow-'), 'claude');
  const moved = path.join(configDir, 'projects', model.encodeProjectDir(SITE), `${sid(1)}.jsonl`);
  fs.mkdirSync(path.dirname(moved), { recursive: true });
  fs.writeFileSync(moved, '{"type":"user"}\n');
  const t = setup({ configDir, rows: { sessions: [job(1)] } });
  try {
    await t.open(1);
    const entry = t.panels.entries.get(sid(1));
    assert.equal(await t.panels.transcriptOf(entry), moved, 'cwd says docs, the file is under site');
    await t.open(2);
    assert.equal(await t.panels.transcriptOf(t.panels.entries.get(sid(2))), undefined);
  } finally {
    t.cleanup();
  }
});

test('reload: a tab saved with its job comes back with it and follows a /clear that happened while the window was closed', async () => {
  const t = setup({ rows: { sessions: [job(1, { sessionId: sid(2) })] } });
  try {
    await t.fake.restorePanel('familiar.panel', { v: 1, sessionId: sid(1), jobId: 'aa000001', title: 'Job 1', cwd: DOCS, bookmarksOpen: false });
    assert.equal(t.panels.entries.has(sid(1)), true, 'restored under the saved id first');
    t.panels.sync();
    assert.equal(t.panels.entries.has(sid(2)), true, 'then moved to the session the job has now');
    assert.equal(t.panels.entries.size, 1);
  } finally {
    t.cleanup();
  }
});
