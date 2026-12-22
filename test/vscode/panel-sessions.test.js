'use strict';
// Epic E7: the History popover (the host's side), New session (folder pick, draft tab, background start, attach) and a tab that follows
// its job across `/clear` and `/cd`, against the fake editor. No real session is ever started: the starter is a stand-in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { cleanup } = require('../core/helpers');
const { setup, sid, DOCS, OTHER, NOW, MIN } = require('./panel-fixture');
const { Transcript } = require('../core/transcript-fixture');

test.after(cleanup);

const flush = () => new Promise((resolve) => setImmediate(resolve));
const SITE = path.resolve('work-site');
const project = (n, title, ageMin, cwd = DOCS, extra = {}) => ({ sessionId: sid(n), title, lastActivity: NOW - ageMin * MIN, cwd, ...extra });
const job = (n, extra = {}) => ({ id: `aa${String(n).padStart(6, '0')}`, kind: 'background', sessionId: sid(n), cwd: DOCS, name: `Job ${n}`, ...extra });

/** The popover's answers the page received, and the last ready one. */
const answers = (panel) => panel.got('history');
const lastReady = (panel) => answers(panel).filter((m) => m.state === 'ready').pop();
const ask = async (panel, query) => {
  const before = answers(panel).filter((m) => m.state === 'ready').length;
  panel.send({ v: 1, type: 'history.query', query });
  await waitFor(() => answers(panel).filter((m) => m.state === 'ready').length > before, `the answer for ${JSON.stringify(query)}`);
  return lastReady(panel);
};
const openHistory = async (panel) => {
  panel.send({ v: 1, type: 'history.open' });
  await waitFor(() => lastReady(panel), 'the list');
  return lastReady(panel);
};

// ---------- History ----------

test('history: the popover lists every folder, newest first, with the age and the folder name; the page is told "loading" first', async () => {
  const allSessions = { listAll: async () => [project(20, 'Elsewhere', 400, OTHER), project(21, 'Site', 30, SITE)] };
  const t = setup({ allSessions, rows: { projects: [project(10, 'Old one', 3 * 24 * 60, DOCS), project(11, 'Fresh one', 2)], sessions: [job(12, { updatedAt: NOW - 90 * MIN, cwd: OTHER })] } });
  try {
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'history.open' });
    await waitFor(() => lastReady(panel), 'the list');
    assert.equal(answers(panel)[0].state, 'loading');
    const ready = lastReady(panel);
    assert.deepEqual(ready.rows.map((r) => [r.label, r.time, r.folder]), [
      ['Fresh one', '2m', path.basename(DOCS)], ['Site', '30m', path.basename(SITE)], ['Job 12', '1h', path.basename(OTHER)], ['Elsewhere', '6h', path.basename(OTHER)], ['Old one', '3d', path.basename(DOCS)],
    ]);
    assert.deepEqual(ready.rows.map((r) => r.n), [0, 1, 2, 3, 4]);
    assert.equal(ready.total, 5);
    assert.equal(ready.query, '');
    assert.equal(t.fake.state.quickPicks.length, 0, 'no quick pick any more');
    for (const row of ready.rows) assert.deepEqual(Object.keys(row).sort(), ['folder', 'label', 'n', 'time'], 'no session id and no path reaches the page');
    assert.equal(JSON.stringify(answers(panel)).includes(sid(20)), false);
  } finally {
    t.cleanup();
  }
});

test('history: 250 sessions are listed 100 at a time; each page asked for adds rows of the same list, with no upper bound, and a row of a later page opens its session', async () => {
  const projects = Array.from({ length: 250 }, (unused, i) => project(i + 1, `Session ${i}`, i + 1));
  const t = setup({ rows: { projects, sessions: [] } });
  try {
    const panel = await t.open(1);
    const first = await openHistory(panel);
    assert.deepEqual([first.rows.length, first.total], [100, 250]);
    const before = answers(panel).filter((m) => m.state === 'ready').length;
    panel.send({ v: 1, type: 'history.query', query: '', rows: 200 });
    await waitFor(() => answers(panel).filter((m) => m.state === 'ready').length > before, 'the second page');
    assert.equal(lastReady(panel).rows.length, 200);
    panel.send({ v: 1, type: 'history.query', query: '', rows: 100000 });
    await waitFor(() => lastReady(panel).rows.length === 250, 'every session');
    assert.equal(lastReady(panel).rows.at(-1).label, 'Session 249', 'the oldest session is listed');
    panel.send({ v: 1, type: 'history.choose', n: 249 });
    await waitFor(() => t.all.length === 2, 'the oldest session in a tab');
    assert.equal(t.all[1].title, 'Session 249');
  } finally {
    t.cleanup();
  }
});

test('history: choosing a row opens that session in a tab; a session that is open already is revealed, not opened twice', async () => {
  const t = setup({ rows: { projects: [project(10, 'Older', 20), project(11, 'Newest', 1)] } });
  try {
    const panel = await t.open(1);
    await openHistory(panel);
    panel.send({ v: 1, type: 'history.choose', n: 1 });
    await waitFor(() => t.all.length === 2, 'the chosen session in a tab');
    assert.equal(t.all[1].title, 'Older');
    assert.equal(t.panels.entries.has(sid(10)), true);
    assert.equal(panel.disposed, false, 'the current tab stays');
    await openHistory(panel);
    panel.send({ v: 1, type: 'history.choose', n: 1 });
    await flush();
    await flush();
    assert.equal(t.all.length, 2, 'revealed, not a third tab');
    assert.ok(t.all[1].revealed.length >= 1);
  } finally {
    t.cleanup();
  }
});

test('history: the row number means the list the page was shown; a number out of range, without a list, after a close or after the tab was hidden does nothing', async () => {
  const t = setup({ rows: { projects: [project(10, 'One', 1), project(11, 'Two', 2)] } });
  try {
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'history.choose', n: 0 });
    await flush();
    assert.equal(t.all.length, 1, 'no list was opened');
    await openHistory(panel);
    panel.send({ v: 1, type: 'history.choose', n: 2 });
    await flush();
    assert.equal(t.all.length, 1, 'out of range');
    panel.send({ v: 1, type: 'history.close' });
    panel.send({ v: 1, type: 'history.choose', n: 0 });
    await flush();
    assert.equal(t.all.length, 1, 'after a close');
    await openHistory(panel);
    panel.hide();
    panel.send({ v: 1, type: 'history.choose', n: 0 });
    await flush();
    assert.equal(t.all.length, 1, 'after the tab was hidden');
    panel.send({ v: 1, type: 'history.choose', n: 100 });
    panel.send({ v: 1, type: 'history.choose', n: -1 });
    panel.send({ v: 1, type: 'history.choose', n: 'x' });
    await flush();
    assert.equal(t.all.length, 1, 'refused by the protocol');
  } finally {
    t.cleanup();
  }
});

test('history: after a search the row number is the place in the filtered list the page was shown', async () => {
  const t = setup({ rows: { projects: [project(10, 'Alpha release', 1), project(11, 'Beta fix', 2), project(12, 'Gamma release', 3)] } });
  try {
    const panel = await t.open(1);
    await openHistory(panel);
    const filtered = await ask(panel, 'release');
    assert.deepEqual(filtered.rows.map((r) => r.label), ['Alpha release', 'Gamma release']);
    assert.equal(filtered.query, 'release');
    panel.send({ v: 1, type: 'history.choose', n: 1 });
    await waitFor(() => t.all.length === 2, 'the chosen session');
    assert.equal(t.all[1].title, 'Gamma release');
  } finally {
    t.cleanup();
  }
});

test('history: the search matches the title and the folder name, every word, in any case; no match says total 0; a blank query is the whole list', async () => {
  const t = setup({ rows: { projects: [project(10, 'Docs sweep', 1, DOCS), project(11, 'Fix the build', 2, SITE), project(12, 'Caf\u00e9 \u65e5\u672c\u8a9e', 3, OTHER)] } });
  try {
    const panel = await t.open(1);
    await openHistory(panel);
    assert.deepEqual((await ask(panel, 'DOCS')).rows.map((r) => r.label), ['Docs sweep']);
    assert.deepEqual((await ask(panel, path.basename(SITE))).rows.map((r) => r.label), ['Fix the build'], 'the folder name counts');
    assert.deepEqual((await ask(panel, 'fix build')).rows.map((r) => r.label), ['Fix the build'], 'every word');
    assert.deepEqual((await ask(panel, 'fix docs')).rows, []);
    assert.deepEqual((await ask(panel, 'cafe')).rows.map((r) => r.label), ['Caf\u00e9 \u65e5\u672c\u8a9e'], 'without accents');
    assert.deepEqual((await ask(panel, '\u65e5\u672c')).rows.length, 1);
    const none = await ask(panel, 'zzz');
    assert.deepEqual([none.rows.length, none.total], [0, 0]);
    assert.equal((await ask(panel, '  ')).total, 3, 'a blank query is the whole list');
    assert.equal((await ask(panel, '')).total, 3);
  } finally {
    t.cleanup();
  }
});

test('history: words that are only in a conversation the search index already holds match; nothing is read from disk for a keystroke', async () => {
  const held = new Set();
  const reads = [];
  const index = {
    has: (file) => held.has(file),
    messages: async (file) => { reads.push(file); return [{ role: 'you', text: 'rotate the signing key', lower: 'rotate the signing key' }]; },
  };
  const configDir = path.resolve('work-config');
  const { transcriptOf } = require('../../src/core/sources');
  const t = setup({ index, configDir, rows: { projects: [project(10, 'First', 1), project(11, 'Second', 2)] } });
  try {
    held.add(transcriptOf(sid(11), DOCS, configDir));
    const panel = await t.open(1);
    await openHistory(panel);
    assert.deepEqual((await ask(panel, 'signing key')).rows.map((r) => r.label), ['Second'], 'only the session whose conversation is indexed');
    assert.equal(reads.length, 1, 'one indexed session read, the other was not touched');
    assert.deepEqual((await ask(panel, 'unknown words')).rows, []);
  } finally {
    t.cleanup();
  }
});

test('history: an answer that is stale by the time it is ready is dropped; only the newest keystroke is answered', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const index = { has: () => true, messages: async () => { await gate; return []; } };
  const t = setup({ index, rows: { projects: [project(10, 'Alpha', 1), project(11, 'Beta', 2)] } });
  try {
    const panel = await t.open(1);
    await openHistory(panel);
    const before = answers(panel).length;
    panel.send({ v: 1, type: 'history.query', query: 'alpha' });
    await flush();
    panel.send({ v: 1, type: 'history.query', query: 'beta' });
    await flush();
    release();
    await waitFor(() => answers(panel).length > before, 'an answer');
    await flush();
    await flush();
    const fresh = answers(panel).slice(before);
    assert.deepEqual(fresh.map((m) => m.query), ['beta'], 'one answer, for the newest query');
  } finally {
    t.cleanup();
  }
});

test('history: at most 100 rows with the real total; the 101st session is counted, not sent', async () => {
  const projects = Array.from({ length: 150 }, (_, i) => project(100 + i, `S${i}`, i + 1));
  const t = setup({ rows: { projects } });
  try {
    const panel = await t.open(1);
    const ready = await openHistory(panel);
    assert.equal(ready.rows.length, 100);
    assert.equal(ready.total, 150);
    assert.equal(ready.rows[99].label, 'S99');
    const narrowed = await ask(panel, 'S12');
    assert.deepEqual([narrowed.total, narrowed.rows.length], [11, 11], 'S12 and S120 to S129');
  } finally {
    t.cleanup();
  }
});

test('history: an empty history is an answer with no rows (the page says so); a source that fails still shows what the views know; a failing read shows the error state', async () => {
  const empty = setup();
  try {
    const panel = await empty.open(1);
    const ready = await openHistory(panel);
    assert.deepEqual([ready.rows, ready.total], [[], 0]);
  } finally {
    empty.cleanup();
  }
  const failing = setup({ allSessions: { listAll: async () => { throw new Error('disk'); } }, rows: { projects: [project(10, 'Known', 1)] } });
  try {
    const panel = await failing.open(1);
    assert.deepEqual((await openHistory(panel)).rows.map((r) => r.label), ['Known']);
    failing.data.visible = () => { throw new Error('views broke'); };
    panel.send({ v: 1, type: 'history.open' });
    await waitFor(() => answers(panel).some((m) => m.state === 'error'), 'the error state');
    assert.deepEqual(failing.fake.state.messages.filter((m) => m.level === 'error'), [], 'no notice, the popover says it');
  } finally {
    failing.cleanup();
  }
});

test('history: a title is cleaned (controls, bidi, markup stays text) and a session that no longer has a conversation is not listed', async () => {
  const t = setup({ rows: { projects: [project(10, ' a\n\u202eb ', 1), project(11, '<img src=x onerror=1>', 2), { ...project(12, 'Empty', 3), empty: true }] } });
  try {
    const panel = await t.open(1);
    assert.deepEqual((await openHistory(panel)).rows.map((r) => r.label), ['a b', '<img src=x onerror=1>']);
  } finally {
    t.cleanup();
  }
});

test('history: one label rule: a session opened from History keeps its tab title when the views redraw, and a rename follows', async () => {
  const rows = { projects: [project(10, 'ai title', 1)], sessions: [job(10, { name: 'Docs sweep', updatedAt: NOW - 2 * MIN })] };
  const t = setup({ rows });
  try {
    const panel = await t.open(1);
    await openHistory(panel);
    panel.send({ v: 1, type: 'history.choose', n: 0 });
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

test('new session: the session starts with its own approval hook settings file, and the cards find the folder again through the link to the session the CLI picked', async () => {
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
    [{ ok: false, reason: 'unlisted', jobId: 'aa000001' }, 'The session started but is not listed yet. Find it under Background'],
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

test('new session: the tab limit is checked before anything starts; a session that already has a tab closes the draft', async () => {
  const t = setup();
  try {
    t.fake.state.quickPick = (items) => items[0];
    for (let i = 1; i <= 30; i += 1) await t.panels.open({ sessionId: sid(i), name: `s${i}`, cwd: DOCS });
    const panel = t.all[0];
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => t.fake.state.messages.some((m) => m.level === 'warning'), 'the limit notice');
    assert.deepEqual(t.calls.start, [], 'no session started for a tab that cannot open');
  } finally {
    t.cleanup();
  }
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

test('follow: where the new session already has a tab, this tab stays and the next redraw tries again; closing that tab lets it follow', async () => {
  const t = setup({ rows: { sessions: [job(1)] } });
  try {
    const panel = await t.open(1);
    const other = await t.open(2);
    t.data.sessions = [job(1, { sessionId: sid(2) })];
    t.panels.sync();
    assert.equal(t.panels.entries.get(sid(1)).panel, panel, 'unchanged');
    assert.equal(t.events.filter((e) => e.type === 'session.followed').length, 0);
    other.dispose();
    t.panels.sync();
    assert.equal(t.panels.entries.get(sid(2)).panel, panel);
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
