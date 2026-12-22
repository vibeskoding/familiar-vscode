'use strict';
// The Bookmarks pane on the host side (epic E7, FC-BMK-03 to 18): the panel container on a fake editor with fake session files under
// .cache (never the real ~/.claude). What the page gets for each scope, the first lines that follow, the text of a reply, removal with
// Undo for 8 seconds, "Show in session" in this panel and in another session's tab, and the picker.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, sid, DOCS } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { Transcript } = require('../core/transcript-fixture');
const { cleanup } = require('../core/helpers');
const { STORE_KEY } = require('../../src/core/bookmarks');
const protocol = require('../../src/core/panel-protocol');

test.after(cleanup);

/** Write the transcript of session `n` where the host looks for it; resolves the uuids of its two replies. */
function writeSession(t, n, { first = '# Answer one\nwith **words**', second = 'Second reply' } = {}) {
  const tr = new Transcript();
  tr.user(`Question ${n}`);
  const one = tr.text(first);
  tr.user('Another');
  const two = tr.text(second);
  const file = path.join(t.configDir, 'projects', '-work-docs', `${sid(n)}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, tr.text_());
  return { one, two, file };
}

/** The entry indexes of the two replies `writeSession` makes: user, reply, user, reply. */
const ENTRY = { one: 1, two: 3 };
const send = (panel, type, payload) => panel.send({ v: protocol.PROTOCOL_VERSION, type, ...payload });
const openPane = (panel) => send(panel, 'bookmarks.toggle', { open: true });
const rowsOf = (panel) => panel.got('bookmarks.rows');
/** The lists the page was given: the first of a long file is a `loading` one with epoch 0, so tests wait for and use the newest. */
const inits = (panel) => panel.got('transcript.init').filter((m) => m.status !== 'loading');
const newest = (panel) => inits(panel)[inits(panel).length - 1];
const labels = { rows: [{ sessionId: sid(2), name: 'Other session', cwd: DOCS }] };

/** Open session `n`, wait for its transcript, and open its pane. */
async function openWithPane(t, n) {
  const panel = await t.open(n);
  await waitFor(() => inits(panel).length, 'transcript.init');
  openPane(panel);
  return panel;
}

/** Save a bookmark with a clock that never repeats (a minute ago, then one millisecond per save), so two saves in one millisecond keep their order. */
let clock = Date.now() - 60000;
const save = async (t, n, id) => {
  t.panels.bookmarks.now = () => (clock += 1);
  return t.panels.bookmarks.toggle(sid(n), id);
};
const refOf = (msg, index = 0) => msg.rows[index].ref;

test('FC-BMK-03, 04: This session lists this session only, oldest saved first, rows at once and first lines after; every message fits its schema', async () => {
  const t = setup({ rows: { projects: labels.rows } });
  try {
    const a = writeSession(t, 1);
    const b = writeSession(t, 2);
    await save(t, 1, a.two);
    await save(t, 2, b.one);
    await save(t, 1, a.one);
    const panel = await openWithPane(t, 1);
    send(panel, 'bookmarks.list', { scope: 'this' });
    await waitFor(() => panel.got('bookmarks.first').length, 'the first lines');
    const rows = rowsOf(panel)[0];
    assert.deepEqual([rows.scope, rows.total, rows.rows.length], ['this', 3, 2]);
    assert.deepEqual(rows.rows.map((r) => [r.first, r.state]), [[null, 'pending'], [null, 'pending']], 'rows appear before the text is read');
    assert.ok(rows.rows.every((r) => /^(now|\d+m ago)$/.test(r.time)), 'relative time');
    const first = panel.got('bookmarks.first')[0];
    assert.deepEqual([first.scope, first.rev], ['this', rows.rev]);
    assert.deepEqual(first.items.map((i) => [i.ref, i.first, i.state]), [[refOf(rows, 0), 'Second reply', 'ok'], [refOf(rows, 1), 'Answer one', 'ok']], 'oldest saved first: a.two then a.one');
  } finally {
    t.cleanup();
  }
});

test('FC-BMK-12: All sessions lists every bookmark newest saved first, with the session title and the clock time', async () => {
  const t = setup({ rows: { projects: labels.rows } });
  try {
    const a = writeSession(t, 1);
    const b = writeSession(t, 2);
    await save(t, 1, a.one);
    await save(t, 2, b.two);
    const panel = await openWithPane(t, 1);
    send(panel, 'bookmarks.list', { scope: 'all' });
    await waitFor(() => panel.got('bookmarks.first').length === 2, 'two sessions read');
    const rows = rowsOf(panel)[0];
    assert.equal(rows.scope, 'all');
    assert.deepEqual(rows.rows.map((r) => r.title), ['Other session', 'Session 1'], 'newest saved first; the title of an open tab or a known row');
    assert.ok(rows.rows.every((r) => /^\d\d:\d\d$/.test(r.time)), 'hh:mm today');
    const lines = panel.got('bookmarks.first').flatMap((m) => m.items.map((i) => i.first));
    assert.deepEqual(lines.sort(), ['Answer one', 'Second reply']);
  } finally {
    t.cleanup();
  }
});

test('FC-BMK-15: a reply that is gone, a session that is gone and an unreadable transcript each say so, keep their row and can be removed', async () => {
  const t = setup();
  try {
    const a = writeSession(t, 1);
    const bad = writeSession(t, 3);
    fs.writeFileSync(bad.file, 'garbage\n{');
    await save(t, 1, a.one);
    await save(t, 1, 'no-longer-in-transcript');
    await save(t, 3, bad.one);
    await save(t, 9, 'x');
    const panel = await openWithPane(t, 1);
    send(panel, 'bookmarks.list', { scope: 'all' });
    await waitFor(() => panel.got('bookmarks.first').length === 3, 'every session read');
    const states = new Map(panel.got('bookmarks.first').flatMap((m) => m.items).map((i) => [i.ref, i]));
    const rows = rowsOf(panel)[0].rows;
    assert.equal(rows.length, 4);
    const byState = [...states.values()].map((i) => i.state).sort();
    assert.deepEqual(byState, ['gone', 'gone', 'nosession', 'ok']);
    assert.ok([...states.values()].filter((i) => i.state !== 'ok').every((i) => i.first === null));
    for (const [n, r] of rows.entries()) {
      send(panel, 'bookmarks.remove', { ref: r.ref });
      await waitFor(() => panel.got('bookmarks.removed').length === n + 1, 'removal');
    }
    assert.deepEqual(t.context.globalState.get(STORE_KEY).length, 0, 'every row could be removed');
  } finally {
    t.cleanup();
  }
});

test('FC-BMK-05: the detail is the full reply text; a gone reply, a gone session and an unknown ref are answered or ignored', async () => {
  const t = setup();
  try {
    const long = `Intro line\n\n${'word '.repeat(50)}\n\n- one\n- two`;
    const a = writeSession(t, 1, { first: long });
    await save(t, 1, a.one);
    await save(t, 1, 'gone-entry');
    await save(t, 9, 'x');
    const panel = await openWithPane(t, 1);
    send(panel, 'bookmarks.list', { scope: 'all' });
    await waitFor(() => rowsOf(panel).length, 'rows');
    const rows = rowsOf(panel)[0].rows;
    const stateOf = {};
    await waitFor(() => panel.got('bookmarks.first').length === 2, 'first lines');
    for (const i of panel.got('bookmarks.first').flatMap((m) => m.items)) stateOf[i.ref] = i.state;
    for (const r of rows) send(panel, 'bookmarks.detail', { ref: r.ref });
    send(panel, 'bookmarks.detail', { ref: 'b999' });
    send(panel, 'bookmarks.detail', { ref: '__proto__' });
    await waitFor(() => panel.got('bookmarks.text').length === 3, 'three texts');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(panel.got('bookmarks.text').length, 3, 'an unknown ref gets no answer');
    const text = new Map(panel.got('bookmarks.text').map((m) => [m.ref, m]));
    const ok = [...text.values()].find((m) => m.state === 'ok');
    assert.equal(ok.md, long, 'the whole reply, as the transcript has it');
    assert.equal(ok.cut, false);
    assert.deepEqual([...text.values()].map((m) => m.state).sort(), ['gone', 'nosession', 'ok']);
    assert.ok([...text.values()].filter((m) => m.state !== 'ok').every((m) => m.md === ''));
  } finally {
    t.cleanup();
  }
});

test('FC-BMK-05: a reply over the limit is cut and says so; the cut text is well formed', async () => {
  const t = setup();
  try {
    const a = writeSession(t, 1, { first: `${'\u{1F600}'.repeat(200000)}tail` });
    await save(t, 1, a.one);
    const panel = await openWithPane(t, 1);
    send(panel, 'bookmarks.list', { scope: 'this' });
    await waitFor(() => rowsOf(panel).length, 'rows');
    send(panel, 'bookmarks.detail', { ref: refOf(rowsOf(panel)[0]) });
    await waitFor(() => panel.got('bookmarks.text').length, 'the text', 8000);
    const msg = panel.got('bookmarks.text')[0];
    assert.equal(msg.cut, true);
    assert.ok(msg.md.length <= 300000);
    assert.doesNotMatch(msg.md, /[\ud800-\udbff]$/, 'no half of a surrogate pair at the cut');
    assert.ok(msg.md.startsWith('\u{1F600}') && msg.md.endsWith('\u{1F600}'));
  } finally {
    t.cleanup();
  }
});

test('FC-BMK-07, 14: removal takes the bookmark out, sends the new rows and a token, and the reply glyph follows; Undo returns it at its original place', async () => {
  const t = setup();
  try {
    const a = writeSession(t, 1);
    await save(t, 1, a.one);
    await save(t, 1, a.two);
    const panel = await openWithPane(t, 1);
    send(panel, 'bookmarks.list', { scope: 'this' });
    await waitFor(() => panel.got('bookmarks.first').length, 'first lines');
    const [r1, r2] = rowsOf(panel)[0].rows;
    const original = t.context.globalState.get(STORE_KEY).find((b) => b.id === a.one).at;
    send(panel, 'bookmarks.remove', { ref: r1.ref });
    await waitFor(() => panel.got('bookmarks.removed').length, 'the removal');
    assert.deepEqual(t.context.globalState.get(STORE_KEY).map((b) => b.id), [a.two]);
    const afterRemoval = rowsOf(panel)[rowsOf(panel).length - 1];
    assert.deepEqual(afterRemoval.rows.map((r) => r.ref), [r2.ref], 'the other row keeps its ref (selection survives)');
    assert.deepEqual(panel.got('transcript.bookmarks').pop().ids, [a.two], 'the glyph under the reply follows');
    const { token } = panel.got('bookmarks.removed')[0];
    send(panel, 'bookmarks.undo', { token });
    await waitFor(() => t.context.globalState.get(STORE_KEY).length === 2, 'the undo');
    assert.equal(t.context.globalState.get(STORE_KEY).find((b) => b.id === a.one).at, original, 'the original saved time');
    await waitFor(() => rowsOf(panel)[rowsOf(panel).length - 1].rows.length === 2, 'the rows after the undo');
    assert.deepEqual(rowsOf(panel)[rowsOf(panel).length - 1].rows.map((r) => r.ref), [r1.ref, r2.ref], 'the same place, and the same ref (the selection can come back)');
    assert.deepEqual(panel.got('transcript.bookmarks').pop().ids, [a.one, a.two].sort(() => 0));
    send(panel, 'bookmarks.undo', { token });
    send(panel, 'bookmarks.undo', { token: 'u999' });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(t.context.globalState.get(STORE_KEY).length, 2, 'a token works once; an unknown token does nothing');
  } finally {
    t.cleanup();
  }
});

test('FC-BMK-14: Undo works at 8 seconds and not after (limit and limit + 1), and a removal of another panel\'s session updates that panel', async (c) => {
  const t = setup();
  try {
    const a = writeSession(t, 1);
    const b = writeSession(t, 2);
    await save(t, 1, a.one);
    await save(t, 2, b.one);
    const panel = await openWithPane(t, 1);
    const other = await t.open(2);
    await waitFor(() => inits(other).length, 'init of the other panel');
    send(panel, 'bookmarks.list', { scope: 'all' });
    await waitFor(() => rowsOf(panel).length, 'rows');
    const rows = rowsOf(panel)[0].rows;
    const ofOther = rows.find((r) => r.title === 'Session 2');
    c.mock.timers.enable({ apis: ['Date'], now: 1000000 });
    send(panel, 'bookmarks.remove', { ref: ofOther.ref });
    await waitFor(() => panel.got('bookmarks.removed').length === 1, 'removal');
    assert.deepEqual(other.got('transcript.bookmarks').pop().ids, [], 'the page of the session the bookmark belongs to follows');
    c.mock.timers.tick(8000);
    send(panel, 'bookmarks.undo', { token: panel.got('bookmarks.removed')[0].token });
    await waitFor(() => t.context.globalState.get(STORE_KEY).length === 2, 'undo at exactly 8000 ms');
    send(panel, 'bookmarks.remove', { ref: ofOther.ref });
    await waitFor(() => panel.got('bookmarks.removed').length === 2, 'second removal');
    c.mock.timers.tick(8001);
    send(panel, 'bookmarks.undo', { token: panel.got('bookmarks.removed')[1].token });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.equal(t.context.globalState.get(STORE_KEY).length, 1, 'too late');
  } finally {
    c.mock.timers.reset();
    t.cleanup();
  }
});

test('a save from a reply, or a removal made elsewhere, shows in an open pane at once; a closed pane is left alone and stops reading', async () => {
  const t = setup();
  try {
    const a = writeSession(t, 1);
    const panel = await openWithPane(t, 1);
    send(panel, 'bookmarks.list', { scope: 'this' });
    await waitFor(() => rowsOf(panel).length === 1, 'first rows');
    assert.deepEqual([rowsOf(panel)[0].rows.length, rowsOf(panel)[0].total], [0, 0]);
    await save(t, 1, a.one);
    await waitFor(() => rowsOf(panel).length === 2, 'the new row');
    assert.equal(rowsOf(panel)[1].rows.length, 1);
    assert.ok(rowsOf(panel)[1].rev > rowsOf(panel)[0].rev, 'rev rises with each list');
    send(panel, 'bookmarks.toggle', { open: false });
    await save(t, 1, a.two);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(rowsOf(panel).length, 2, 'a closed pane gets nothing');
  } finally {
    t.cleanup();
  }
});

test('FC-BMK-06: Show in session in this panel scrolls to the reply (epoch and id), and a reply that is gone does nothing', async () => {
  const t = setup();
  try {
    const a = writeSession(t, 1);
    await save(t, 1, a.one);
    await save(t, 1, 'gone-entry');
    const panel = await openWithPane(t, 1);
    send(panel, 'bookmarks.list', { scope: 'this' });
    await waitFor(() => panel.got('bookmarks.first').length, 'first lines');
    const rows = rowsOf(panel)[0].rows;
    const lines = new Map(panel.got('bookmarks.first')[0].items.map((i) => [i.ref, i.state]));
    const ok = rows.find((r) => lines.get(r.ref) === 'ok');
    const gone = rows.find((r) => lines.get(r.ref) === 'gone');
    send(panel, 'bookmarks.show', { ref: gone.ref });
    send(panel, 'bookmarks.show', { ref: 'nope' });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(panel.got('transcript.reveal').length, 0);
    send(panel, 'bookmarks.show', { ref: ok.ref });
    await waitFor(() => panel.got('transcript.reveal').length, 'the reveal');
    assert.deepEqual(panel.got('transcript.reveal')[0], { epoch: newest(panel).epoch, item: ENTRY.one, v: 1, type: 'transcript.reveal' }, 'the entry index of the reply, as the page counts');
  } finally {
    t.cleanup();
  }
});

test('FC-BMK-12: Show in session for another session opens its tab, waits for its list, then scrolls there; an open tab is revealed; a gone session opens nothing', async () => {
  const t = setup();
  try {
    const a = writeSession(t, 1);
    const b = writeSession(t, 2);
    await save(t, 1, a.one);
    await save(t, 2, b.two);
    await save(t, 9, 'x');
    const panel = await openWithPane(t, 1);
    send(panel, 'bookmarks.list', { scope: 'all' });
    await waitFor(() => panel.got('bookmarks.first').length === 3, 'every session read');
    const rows = rowsOf(panel)[0].rows;
    const states = new Map(panel.got('bookmarks.first').flatMap((m) => m.items).map((i) => [i.ref, i.state]));
    const dead = rows.find((r) => states.get(r.ref) === 'nosession');
    const other = rows.find((r) => r.title === 'Session 2' || states.get(r.ref) === 'ok' && r.title !== 'Session 1');
    send(panel, 'bookmarks.show', { ref: dead.ref });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(t.all.length, 1, 'a gone session cannot be opened');
    send(panel, 'bookmarks.show', { ref: other.ref });
    await waitFor(() => t.all.length === 2, 'the other session tab');
    const second = t.all[1];
    assert.equal(second.got('transcript.reveal').length, 0, 'the page has no list yet');
    send(second, 'ready');
    await waitFor(() => second.got('transcript.reveal').length, 'the reveal after the list');
    assert.equal(second.got('transcript.reveal')[0].item, ENTRY.two);
    assert.equal(panel.got('transcript.reveal').length, 0, 'this pane and this page stay as they are');
    send(panel, 'bookmarks.show', { ref: other.ref });
    await waitFor(() => second.got('transcript.reveal').length === 2, 'revealed again in the open tab');
    assert.equal(t.all.length, 2, 'the open tab is revealed, not opened twice');
  } finally {
    t.cleanup();
  }
});

test('a reveal for a reply that is gone from a freshly opened session opens it without a jump', async () => {
  const t = setup();
  try {
    writeSession(t, 2);
    await save(t, 2, 'gone-entry');
    await t.panels.openBookmark({ session: sid(2), id: 'gone-entry', at: 1 });
    const panel = t.all[0];
    send(panel, 'ready');
    await waitFor(() => inits(panel).length, 'the list');
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(panel.got('transcript.reveal').length, 0);
    assert.equal(t.panels.entries.get(sid(2)).reveal, undefined, 'the waiting reveal is dropped');
  } finally {
    t.cleanup();
  }
});

test('a page cannot name a bookmark it was not given: unknown refs, and refs of a list that no longer holds them, do nothing', async () => {
  const t = setup();
  try {
    const a = writeSession(t, 1);
    await save(t, 1, a.one);
    const panel = await openWithPane(t, 1);
    send(panel, 'bookmarks.list', { scope: 'this' });
    await waitFor(() => rowsOf(panel).length, 'rows');
    const ref = refOf(rowsOf(panel)[0]);
    for (const bad of ['b99', 'constructor', '', 'x'.repeat(24)]) {
      send(panel, 'bookmarks.remove', { ref: bad });
      send(panel, 'bookmarks.show', { ref: bad });
    }
    send(panel, 'bookmarks.remove', { ref: 5 });
    send(panel, 'bookmarks.list', { scope: 'weird' });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(t.context.globalState.get(STORE_KEY).length, 1);
    assert.equal(panel.got('bookmarks.removed').length, 0);
    send(panel, 'bookmarks.remove', { ref });
    await waitFor(() => panel.got('bookmarks.removed').length, 'the real ref works');
    send(panel, 'bookmarks.remove', { ref });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(panel.got('bookmarks.removed').length, 1, 'the same ref twice removes once');
  } finally {
    t.cleanup();
  }
});

test('FC-BMK-17: the command shows the picker; saving a reply shows "Saved to Bookmarks" in the status bar', async () => {
  const t = setup();
  try {
    const a = writeSession(t, 1);
    const panel = await openWithPane(t, 1);
    await waitFor(() => inits(panel).length, 'init');
    send(panel, 'transcript.bookmark', { epoch: newest(panel).epoch, id: a.one });
    await waitFor(() => t.fake.state.status.length, 'the status message');
    assert.deepEqual(t.fake.state.status, ['Saved to Bookmarks']);
  } finally {
    t.cleanup();
  }
});

/** Run the picker; resolves `{ pick, done }` once it is shown. */
async function showPicker(t) {
  const done = t.panels.showBookmarks();
  await waitFor(() => t.fake.state.pickers.length && t.fake.state.pickers[t.fake.state.pickers.length - 1].shown, 'the picker');
  return { pick: t.fake.state.pickers[t.fake.state.pickers.length - 1], done };
}

test('FC-BMK-18: the picker lists every bookmark newest first, two lines each, with a remove button and a filter over both lines; first lines fill in', async () => {
  const t = setup({ rows: { projects: labels.rows } });
  try {
    const a = writeSession(t, 1);
    const b = writeSession(t, 2);
    await save(t, 1, a.one);
    await save(t, 2, b.two);
    await save(t, 9, 'x');
    const { pick, done } = await showPicker(t);
    assert.equal(pick.title, 'Bookmarks');
    assert.equal(pick.placeholder, 'Search bookmarks');
    assert.equal(pick.matchOnDetail, true);
    await waitFor(() => pick.items.every((i) => i.label !== '\u2026'), 'every row read');
    assert.deepEqual(pick.items.map((i) => i.label), ['Session no longer available', 'Second reply', 'Answer one']);
    assert.match(pick.items[1].detail, /^Other session \u00b7 \d\d:\d\d$/);
    assert.ok(pick.items.every((i) => i.buttons.length === 1 && i.buttons[0].tooltip === 'Remove bookmark'));
    pick.hide();
    await done;
    assert.equal(pick.disposed, true);
    const again = await showPicker(t);
    const twice = t.panels.showBookmarks();
    assert.equal(t.fake.state.pickers.length, 2, 'a second call while one is open opens no second picker');
    again.pick.hide();
    await Promise.all([again.done, twice]);
  } finally {
    t.cleanup();
  }
});

test('FC-BMK-18: choosing a row opens that session and scrolls to the reply; a gone session keeps the picker open and does nothing', async () => {
  const t = setup();
  try {
    const b = writeSession(t, 2);
    await save(t, 2, b.one);
    await save(t, 9, 'x');
    const { pick, done } = await showPicker(t);
    await waitFor(() => pick.items.every((i) => i.label !== '\u2026'), 'every row read');
    const dead = pick.items.find((i) => i.label === 'Session no longer available');
    pick.selectedItems = [dead];
    pick.accept.fire();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(pick.shown, true);
    assert.equal(t.all.length, 0);
    pick.selectedItems = [pick.items.find((i) => i.label !== 'Session no longer available')];
    pick.accept.fire();
    await done;
    await waitFor(() => t.all.length === 1, 'the session tab');
    send(t.all[0], 'ready');
    await waitFor(() => t.all[0].got('transcript.reveal').length, 'the reveal');
    assert.equal(t.all[0].got('transcript.reveal')[0].item, ENTRY.one);
  } finally {
    t.cleanup();
  }
});

test('FC-BMK-14, 18: the picker button removes with "Bookmark removed" and Undo; Undo brings the row back and the open page follows', async () => {
  const t = setup({ fake: { answers: ['Undo'] } });
  try {
    const a = writeSession(t, 1);
    await save(t, 1, a.one);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'init');
    const { pick, done } = await showPicker(t);
    pick.button.fire({ item: pick.items[0], button: pick.items[0].buttons[0] });
    await waitFor(() => t.context.globalState.get(STORE_KEY).length === 1 && panel.got('transcript.bookmarks').length === 2, 'removal and undo');
    assert.deepEqual(panel.got('transcript.bookmarks').map((m) => m.ids), [[], [a.one]]);
    assert.equal(t.fake.state.messages.some((m) => m.message === 'Bookmark removed' && m.items.includes('Undo')), true);
    assert.equal(pick.items.length, 1, 'the list follows the store');
    pick.hide();
    await done;
  } finally {
    t.cleanup();
  }
});

test('timers and listeners: closing a panel mid-read and disposing the container leave nothing behind', async () => {
  const t = setup();
  try {
    const a = writeSession(t, 1);
    await save(t, 1, a.one);
    const panel = await openWithPane(t, 1);
    send(panel, 'bookmarks.list', { scope: 'all' });
    panel.dispose();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(t.panels.bookmarks.listeners.size, 1, 'the pane host is the only listener of the store');
  } finally {
    t.cleanup();
  }
  assert.equal(t.panels.bookmarks.listeners.size, 0, 'dispose removes the store listener');
});

test('fit: text within the limit is kept whole; one unit over is cut and flagged; a surrogate pair is never split', () => {
  const { fit } = require('../../src/vscode/panel-bookmarks');
  assert.deepEqual(fit('abc', 3), { md: 'abc', cut: false });
  assert.deepEqual(fit('abcd', 3), { md: 'abc', cut: true });
  assert.deepEqual(fit('', 3), { md: '', cut: false });
  assert.deepEqual(fit('ab\u{1F600}', 3), { md: 'ab', cut: true }, 'the cut would fall inside the pair');
  assert.deepEqual(fit('a\u{1F600}b', 3), { md: 'a\u{1F600}', cut: true });
});
