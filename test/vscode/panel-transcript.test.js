'use strict';
// The host side of the transcript (epic E3): the panel container with a fake editor and fake session files under .cache (never the real
// ~/.claude): what the page gets on `ready`, on growth and on show, what each `transcript.*` message does, and that every watcher
// and timer is closed with the tab.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, sid, DOCS } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { Transcript } = require('../core/transcript-fixture');
const { cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const { STORE_KEY } = require('../../src/core/bookmarks');
const { TranscriptSession } = require('../../src/core/transcript-session');

test.after(cleanup);

/** Write the transcript of session `n` where the host looks for it (`<configDir>/projects/<folder>/<id>.jsonl`). */
function writeSession(t, n, transcript) {
  const file = path.join(t.configDir, 'projects', '-work-docs', `${sid(n)}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, transcript.text_());
  return file;
}

function sample() {
  const tr = new Transcript();
  tr.user('Question one');
  const reply = tr.text('Answer **one** with a [link](https://example.test/a)');
  const call = tr.tool('Read', { file_path: path.join(DOCS, 'notes.md'), offset: 3 });
  tr.result(call.id, 'text');
  tr.user('Question two');
  const second = tr.text('Answer two');
  return { tr, reply, second };
}

/** The real inits of a page (the `loading` one sent before the first read is not counted). */
const inits = (panel) => panel.got('transcript.init').filter((m) => m.status !== 'loading');
const init = (panel) => inits(panel)[0];
const ready = (panel) => panel.send({ v: 1, type: 'ready' });

/** The channel of a panel that waits for one message, `text`: `told` counts the updates the page had when the channel heard that it is drawn. */
function waitingFor(panel, text, clientId) {
  const told = [];
  const drawn = (_id, inputs) => {
    const ids = inputs.filter(({ record }) => JSON.stringify(record.message.content).includes(text)).map(() => clientId);
    return { ids, done: () => { if (ids.length) told.push(panel.got('transcript.append').length); } };
  };
  return { told, drawn };
}

test('ready: the page gets the list: epoch, every height, the last window and the saved position, and the strings lie in the page; every message fits its schema', async () => {
  const t = setup();
  try {
    writeSession(t, 1, sample().tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const msg = init(panel);
    assert.equal(msg.status, 'ready');
    assert.equal(msg.n, 5);
    assert.equal(msg.est.length, 5);
    assert.deepEqual(msg.items.map((i) => i.k), ['user', 'assistant', 'tools', 'user', 'assistant']);
    assert.deepEqual([msg.scroll, msg.working, msg.bookmarks], [null, null, []]);
    const strings = JSON.parse(/id="familiar-tx-copy"[^>]*>([^<]*)</.exec(panel.webview.html)[1]);
    assert.equal(strings.strings['trn.copy'], 'Copy');
    assert.equal(strings.verbs.length, 20);
    assert.equal(msg.copy, undefined, 'and are not sent with each list');
    assert.equal(msg.v, protocol.PROTOCOL_VERSION);
    assert.ok(msg.epoch >= 1);
  } finally {
    t.cleanup();
  }
});

test('a file that moves while the first list is read (a /cd): the page gets the list from the new place by itself, and the records that follow', async () => {
  const t = setup();
  const { initPayload } = TranscriptSession.prototype;
  try {
    const { tr } = sample();
    const file = writeSession(t, 1, tr);
    const moved = path.join(t.configDir, 'projects', '-work-beta', path.basename(file));
    TranscriptSession.prototype.initPayload = function once(...args) {
      TranscriptSession.prototype.initPayload = initPayload;
      fs.mkdirSync(path.dirname(moved), { recursive: true });
      fs.renameSync(file, moved);
      return initPayload.apply(this, args);
    };
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init from the new place');
    assert.deepEqual([init(panel).status, init(panel).n], ['ready', 5]);
    tr.text('Written after the move.');
    fs.writeFileSync(moved, tr.text_());
    await waitFor(() => JSON.stringify([...panel.got('transcript.append'), ...inits(panel)]).includes('Written after the move.'), 'the new record');
  } finally {
    TranscriptSession.prototype.initPayload = initPayload;
    t.cleanup();
  }
});

test('a session whose file cannot be found says so; a new chat tab says it is starting; neither reads the real session folder', async () => {
  const t = setup();
  try {
    const panel = await t.open(7);
    await waitFor(() => inits(panel).length, 'transcript.init');
    assert.deepEqual([init(panel).status, init(panel).n], ['missing', 0]);
    t.panels.openDraft();
    const draft = t.all[t.all.length - 1];
    ready(draft);
    await waitFor(() => inits(draft).length, 'the starting init');
    assert.deepEqual([init(draft).status, init(draft).n, init(draft).epoch], ['starting', 0, 0]);
  } finally {
    t.cleanup();
  }
});

test('the file grows: the changed tail is appended with a rising seq, and a long window is capped; seq starts again after a new init', async () => {
  const t = setup();
  try {
    const { tr } = sample();
    const file = writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const more = new Transcript();
    more.leaf = tr.leaf;
    more.user('Question three');
    more.text('Answer three');
    fs.appendFileSync(file, more.text_());
    await waitFor(() => panel.got('transcript.append').length, 'transcript.append', 8000);
    const append = panel.got('transcript.append')[0];
    assert.deepEqual([append.seq, append.n, append.from, append.epoch], [1, 7, 4, init(panel).epoch], 'entry 4 changed (it is no longer the last reply) and two entries are new');
    assert.deepEqual(append.items.map((i) => i.k), ['assistant', 'user', 'assistant']);
    assert.equal(append.est.length, append.n - append.from);
    ready(panel);
    await waitFor(() => inits(panel).length === 2, 'a second init');
    assert.equal(inits(panel)[1].n, 7);
    fs.appendFileSync(file, `${(() => { const x = new Transcript(); x.leaf = more.leaf; x.text('Late'); return x.text_(); })()}`);
    await waitFor(() => panel.got('transcript.append').length === 2, 'the next append', 8000);
    assert.equal(panel.got('transcript.append')[1].seq, 1, 'seq starts again after a new init');
  } finally {
    t.cleanup();
  }
});

test('a hidden tab reads nothing; shown again, its page says ready and gets the current list (switching tabs loses nothing)', async () => {
  const t = setup();
  try {
    const { tr } = sample();
    const file = writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const entry = t.panels.entries.get(sid(1));
    panel.hide();
    assert.equal(entry.tx.tail.timer, undefined, 'the poll stopped');
    assert.equal(entry.tx.tail.watcher, undefined, 'the watcher closed');
    const more = new Transcript();
    more.leaf = tr.leaf;
    more.text('While hidden');
    fs.appendFileSync(file, more.text_());
    await new Promise((r) => setTimeout(r, 900));
    assert.equal(panel.got('transcript.append').length, 0, 'nothing was read or sent while hidden');
    panel.show();
    ready(panel);
    await waitFor(() => inits(panel).length === 2, 'init after show');
    assert.equal(inits(panel)[1].n, 6, 'the new turn is there');
  } finally {
    t.cleanup();
  }
});

test('closing the tab and deactivating dispose the watcher and the timers of every panel', async () => {
  const t = setup();
  try {
    writeSession(t, 1, sample().tr);
    writeSession(t, 2, sample().tr);
    const one = await t.open(1);
    const two = await t.open(2);
    await waitFor(() => inits(one).length && inits(two).length, 'both inits');
    const e1 = t.panels.entries.get(sid(1));
    const e2 = t.panels.entries.get(sid(2));
    const tails = [e1.tx.tail, e2.tx.tail];
    assert.ok(tails.every((tail) => tail.watcher && tail.timer));
    one.dispose();
    assert.equal(e1.tx, undefined);
    assert.ok(tails[0].disposed && !tails[0].watcher && !tails[0].timer);
    t.panels.dispose();
    assert.ok(tails[1].disposed && !tails[1].watcher && !tails[1].timer && !tails[1].debounce);
  } finally {
    t.cleanup();
  }
});

test('transcript.want: a window of items for the epoch the page holds; a stale epoch and an empty range are ignored', async () => {
  const t = setup();
  try {
    writeSession(t, 1, sample().tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const { epoch } = init(panel);
    panel.send({ v: 1, type: 'transcript.want', epoch, from: 1, to: 3 });
    await waitFor(() => panel.got('transcript.items').length, 'items');
    assert.deepEqual([panel.got('transcript.items')[0].from, panel.got('transcript.items')[0].items.map((i) => i.i)], [1, [1, 2]]);
    panel.send({ v: 1, type: 'transcript.want', epoch: epoch + 1, from: 0, to: 2 });
    panel.send({ v: 1, type: 'transcript.want', epoch, from: 2, to: 2 });
    panel.send({ v: 1, type: 'transcript.want', epoch, from: 9, to: 20 });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(panel.got('transcript.items').length, 1);
  } finally {
    t.cleanup();
  }
});

test('transcript.link: only http, https and mailto are opened, and the host checks again (the page is not trusted)', async () => {
  const t = setup();
  try {
    writeSession(t, 1, sample().tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    for (const url of ['https://example.test/a?b=1', 'mailto:a@b.test']) panel.send({ v: 1, type: 'transcript.link', url });
    for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'vscode://anthropic.claude-code/open', 'https://user:pw@evil.test/', 'https://a.test/\u202e', 'command:workbench.action.reloadWindow']) panel.send({ v: 1, type: 'transcript.link', url });
    await waitFor(() => t.fake.state.opened.length >= 2, 'the links');
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(t.fake.state.opened, ['https://example.test/a?b=1', 'mailto:a@b.test']);
    assert.equal(t.fake.state.messages.filter((m) => m.message === 'That link was not opened').length, 6);
  } finally {
    t.cleanup();
  }
});

test('transcript.copy and transcript.clip put text on the clipboard; Copy takes the whole reply from the file, a clip what the page sends', async () => {
  const t = setup();
  try {
    writeSession(t, 1, sample().tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const { epoch } = init(panel);
    panel.send({ v: 1, type: 'transcript.copy', epoch, item: 1 });
    panel.send({ v: 1, type: 'transcript.clip', text: '| a |\n|---|' });
    panel.send({ v: 1, type: 'transcript.copy', epoch: epoch + 1, item: 1 });
    panel.send({ v: 1, type: 'transcript.copy', epoch, item: 2 });
    panel.send({ v: 1, type: 'transcript.copy', epoch, item: 99 });
    await waitFor(() => t.fake.state.clipboard.length >= 2, 'the clipboard');
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(t.fake.state.clipboard.sort(), ['| a |\n|---|', 'Answer **one** with a [link](https://example.test/a)'].sort(), 'a tools entry, a stale epoch and a missing entry copy nothing');
  } finally {
    t.cleanup();
  }
});

test('transcript.copied: the host tells the page whether the text reached the clipboard, and says nothing for a stale epoch', async () => {
  const t = setup();
  try {
    writeSession(t, 1, sample().tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const { epoch } = init(panel);
    panel.send({ v: 1, type: 'transcript.copy', epoch, item: 1 });
    panel.send({ v: 1, type: 'transcript.copy', epoch, item: 2 });
    panel.send({ v: 1, type: 'transcript.copy', epoch: epoch + 1, item: 1 });
    await waitFor(() => panel.got('transcript.copied').length >= 2, 'the answers');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(panel.got('transcript.copied').map((m) => [m.epoch, m.item, m.ok]), [[epoch, 1, true], [epoch, 2, false]]);
    t.fake.vscode.env.clipboard.writeText = async () => { throw new Error('refused'); };
    panel.send({ v: 1, type: 'transcript.copy', epoch, item: 1 });
    await waitFor(() => panel.got('transcript.copied').length === 3, 'the failure answer');
    assert.equal(panel.got('transcript.copied')[2].ok, false, 'a refused write is a failed copy, not an error of the transcript');
    assert.equal(panel.got('transcript.status').filter((m) => m.status === 'error').length, 0);
  } finally {
    t.cleanup();
  }
});

test('transcript.clipped: every clip is answered in order, a refused clipboard as a failed copy', async () => {
  const t = setup();
  try {
    writeSession(t, 1, sample().tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    panel.send({ v: 1, type: 'transcript.clip', text: 'one' });
    await waitFor(() => panel.got('transcript.clipped').length === 1, 'the answer');
    t.fake.vscode.env.clipboard.writeText = async () => { throw new Error('refused'); };
    panel.send({ v: 1, type: 'transcript.clip', text: 'two' });
    await waitFor(() => panel.got('transcript.clipped').length === 2, 'the failure answer');
    assert.deepEqual(panel.got('transcript.clipped').map((m) => m.ok), [true, false]);
    assert.equal(panel.got('transcript.status').filter((m) => m.status === 'error').length, 0);
  } finally {
    t.cleanup();
  }
});

test('BMK: a bookmark toggles for a reply on the active chain only, is stored per machine as three fields, and Undo restores it', async () => {
  const t = setup({ fake: { answers: [] } });
  try {
    const { tr, reply } = sample();
    writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const { epoch } = init(panel);
    panel.send({ v: 1, type: 'transcript.bookmark', epoch, id: 'not-a-record' });
    panel.send({ v: 1, type: 'transcript.bookmark', epoch: epoch + 1, id: reply });
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(panel.got('transcript.bookmarks').length, 0, 'an id that is not on the chain, and a stale epoch, do nothing');
    panel.send({ v: 1, type: 'transcript.bookmark', epoch, id: reply });
    await waitFor(() => panel.got('transcript.bookmarks').length === 1, 'the bookmark');
    assert.deepEqual(panel.got('transcript.bookmarks')[0].ids, [reply]);
    assert.deepEqual(t.fake.state.status, ['Saved to Bookmarks']);
    const stored = t.context.globalState.get(STORE_KEY);
    assert.deepEqual(stored.map((b) => [b.session, b.id, typeof b.at]), [[sid(1), reply, 'number']]);
    assert.deepEqual(Object.keys(stored[0]).sort(), ['at', 'id', 'session'], 'no message text is stored');
    t.fake.state.answers.push('Undo');
    panel.send({ v: 1, type: 'transcript.bookmark', epoch, id: reply });
    await waitFor(() => panel.got('transcript.bookmarks').length === 3, 'removal and undo');
    assert.deepEqual(panel.got('transcript.bookmarks').map((m) => m.ids), [[reply], [], [reply]]);
    assert.equal(t.fake.state.messages.some((m) => m.message === 'Bookmark removed' && m.items.includes('Undo')), true);
    ready(panel);
    await waitFor(() => inits(panel).length === 2, 'init again');
    assert.deepEqual(inits(panel)[1].bookmarks, [reply], 'the page is told which replies are bookmarked');
  } finally {
    t.cleanup();
  }
});

test('D-1 and O-1: the scroll position is kept by the host (only its three keys) and given back on the next ready', async () => {
  const t = setup();
  try {
    const tr = new Transcript();
    for (let i = 0; i < 120; i += 1) {
      tr.user(`Question ${i}`);
      tr.text(`Answer ${i}`);
    }
    writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    assert.equal(init(panel).from, 200, 'the last 40 items when there is no saved position');
    panel.send({ v: 1, type: 'transcript.scroll', scroll: { anchor: 100, offset: 12, stick: false, path: '/etc/passwd', __proto__: { x: 1 } }, sessionId: sid(9) });
    await waitFor(() => t.panels.entries.get(sid(1)).state.scroll, 'the position');
    assert.deepEqual(t.panels.entries.get(sid(1)).state.scroll, { anchor: 100, offset: 12, stick: false });
    panel.hide();
    panel.show();
    ready(panel);
    await waitFor(() => inits(panel).length === 2, 'init after show');
    const back = inits(panel)[1];
    assert.deepEqual(back.scroll, { anchor: 100, offset: 12, stick: false });
    assert.equal(back.from, 92, 'the window starts a few items above the anchor');
    assert.deepEqual(back.items.map((i) => i.i).slice(0, 2), [92, 93]);
    assert.deepEqual(panel.got('init').pop().state.scroll, { anchor: 100, offset: 12, stick: false }, 'the header init carries it too, so the page state is not overwritten');
    panel.send({ v: 1, type: 'transcript.scroll', scroll: { anchor: -5, offset: 0, stick: true } });
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(t.panels.entries.get(sid(1)).state.scroll, { anchor: 100, offset: 12, stick: false }, 'an invalid position is refused');
  } finally {
    t.cleanup();
  }
});

test('transcript.file: a read row opens the file the transcript named, at its first line, only when it is a regular file; transcript.open only for a large item', async () => {
  const t = setup();
  try {
    const notes = path.join(DOCS, 'notes.md');
    fs.mkdirSync(DOCS, { recursive: true });
    fs.writeFileSync(notes, 'a\n');
    const opened = [];
    t.panels.transcripts.open.file = async (file, line) => { opened.push([file, line]); };
    const records = [];
    t.panels.transcripts.open.record = async (file, line) => { records.push([file, line]); };
    const tr = sample().tr;
    tr.user('big');
    tr.text('x'.repeat(1048576 + 5));
    writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const { epoch } = init(panel);
    panel.send({ v: 1, type: 'transcript.file', epoch, item: 2, row: 0 });
    await waitFor(() => opened.length, 'the file open');
    assert.deepEqual(opened, [[notes, 3]]);
    fs.rmSync(notes);
    panel.send({ v: 1, type: 'transcript.file', epoch, item: 2, row: 0 });
    panel.send({ v: 1, type: 'transcript.file', epoch, item: 2, row: 5 });
    panel.send({ v: 1, type: 'transcript.file', epoch, item: 0, row: 0 });
    panel.send({ v: 1, type: 'transcript.open', epoch, item: 0 });
    panel.send({ v: 1, type: 'transcript.open', epoch, item: 6 });
    await waitFor(() => records.length, 'the large item location');
    assert.equal(records.length, 1, 'only the large item opens');
    const lines = fs.readFileSync(records[0][0], 'utf8').split('\n');
    assert.equal(lines.findIndex((l) => l.length > 1048576) + 1, records[0][1], 'the editor opens the session file at the line of the record, not a copy of its text');
    assert.equal(opened.length, 1, 'a file that is gone, a row without a file and a user entry open nothing');
  } finally {
    fs.rmSync(path.join(DOCS, 'notes.md'), { force: true });
    t.cleanup();
  }
});

test('working: only a live state of working shows the line, whatever the transcript tail looks like', async () => {
  const sessions = [{ sessionId: sid(1), name: 'Session 1', cwd: DOCS, pid: process.pid + 1, kind: 'background', state: 'done' }];
  const t = setup({ rows: { sessions } });
  try {
    const tr = new Transcript();
    tr.user('Unanswered tail');
    writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    assert.equal(init(panel).working, null, 'a live process with an open turn but a state that is not working');
  } finally {
    t.cleanup();
  }
});

test('working: a live state of working shows the line; the state leaving working hides it', async () => {
  const sessions = [{ sessionId: sid(1), name: 'Session 1', cwd: DOCS, pid: process.pid + 1, kind: 'background', state: 'working' }];
  const t = setup({ rows: { sessions } });
  try {
    const tr = new Transcript();
    tr.user('Do it');
    writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    assert.equal(init(panel).working.phase, 'think');
    assert.equal(typeof init(panel).working.since, 'number');
    const file = path.join(t.configDir, 'projects', '-work-docs', `${sid(1)}.jsonl`);
    const more = new Transcript();
    more.leaf = tr.leaf;
    more.text('Done');
    fs.appendFileSync(file, more.text_());
    await waitFor(() => panel.got('transcript.append').length, 'the appended answer', 8000);
    assert.equal(panel.got('transcript.working').length, 0, 'an answer in the tail does not hide the line while the live state says working');
    sessions[0].state = 'done';
    t.panels.sync();
    await waitFor(() => panel.got('transcript.working').length, 'the working message', 8000);
    assert.deepEqual(panel.got('transcript.working')[0].working, null);
  } finally {
    t.cleanup();
  }
});

test('working: an idle session (the agent list says blocked and idle) shows no working line, even when the transcript ends mid-turn', async () => {
  const sessions = [{ sessionId: sid(1), name: 'Session 1', cwd: DOCS, pid: process.pid + 1, kind: 'background', id: 'aa000001', state: 'blocked', status: 'idle' }];
  const t = setup({ rows: { sessions } });
  try {
    const tr = new Transcript();
    tr.user('Do it');
    tr.raw({ type: 'api-request-blob', n: 1 });
    writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    assert.equal(init(panel).working, null);
  } finally {
    t.cleanup();
  }
});

test('working: a background job the agent list says is working shows the line', async () => {
  const sessions = [{ sessionId: sid(1), name: 'Session 1', cwd: DOCS, pid: process.pid + 1, kind: 'background', id: 'aa000001', state: 'working', status: 'busy' }];
  const t = setup({ rows: { sessions } });
  try {
    const tr = new Transcript();
    tr.user('Do it');
    writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    assert.equal(init(panel).working.phase, 'think');
  } finally {
    t.cleanup();
  }
});

test('a rewrite of the file (a new epoch) sends a full init, not an append the page would drop', async () => {
  const t = setup();
  try {
    const file = writeSession(t, 1, sample().tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const first = init(panel).epoch;
    const other = new Transcript();
    other.user('A different start');
    fs.writeFileSync(file, other.text_());
    await waitFor(() => inits(panel).length === 2, 'a second init', 8000);
    assert.ok(inits(panel)[1].epoch > first);
    assert.equal(inits(panel)[1].n, 1);
    assert.equal(panel.got('transcript.append').length, 0);
  } finally {
    t.cleanup();
  }
});

test('/cd moves the file to another project folder: the lookup by session id finds it and the list restarts there', async () => {
  const t = setup();
  try {
    const { tr } = sample();
    const file = writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const moved = path.join(t.configDir, 'projects', '-work-elsewhere', path.basename(file));
    fs.mkdirSync(path.dirname(moved), { recursive: true });
    fs.renameSync(file, moved);
    await waitFor(() => inits(panel).length === 2, 'init from the new place', 10000);
    assert.equal(inits(panel)[1].n, 5);
    assert.equal(t.panels.entries.get(sid(1)).tx.session.file, moved);
  } finally {
    t.cleanup();
  }
});

// ---------- fix round ----------

test('TL F-12: the page is told "loading" at once, before the first read ends, and then gets the real list', async () => {
  const t = setup();
  try {
    writeSession(t, 1, sample().tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'the real init');
    const all = panel.got('transcript.init');
    assert.deepEqual([all[0].status, all[0].n], ['loading', 0]);
    assert.equal(all[all.length - 1].status, 'ready');
  } finally {
    t.cleanup();
  }
});

test('TL F-6: a handler that fails tells the page once that the transcript has a problem, and nothing is thrown', async () => {
  const t = setup();
  try {
    writeSession(t, 1, sample().tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const { epoch } = init(panel);
    const tx = t.panels.entries.get(sid(1)).tx;
    tx.session.window = async () => { throw new Error('disk gone'); };
    panel.send({ v: 1, type: 'transcript.want', epoch, from: 0, to: 2 });
    panel.send({ v: 1, type: 'transcript.want', epoch, from: 0, to: 2 });
    await waitFor(() => panel.got('transcript.status').length, 'the error status');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(panel.got('transcript.status').map((m) => m.status), ['error'], 'once, not per failure');
    assert.equal(t.fake.state.messages.length, 0, 'no notice with the error text');
  } finally {
    t.cleanup();
  }
});

test('transcript.plan: Open in editor on a plan row gives the host the whole plan text; any other row, a user entry and a stale epoch open nothing', async () => {
  const t = setup();
  try {
    const plans = [];
    t.panels.transcripts.open.plan = async (text) => { plans.push(text); };
    const tr = new Transcript();
    tr.user('plan');
    const read = tr.tool('Read', { file_path: '/w/a.txt' });
    tr.result(read.id, 'x');
    tr.tool('ExitPlanMode', { plan: '# Plan\n1. one' });
    writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const { epoch } = init(panel);
    panel.send({ v: 1, type: 'transcript.plan', epoch, item: 1, row: 0 });
    panel.send({ v: 1, type: 'transcript.plan', epoch, item: 0, row: 0 });
    panel.send({ v: 1, type: 'transcript.plan', epoch: epoch + 1, item: 1, row: 1 });
    panel.send({ v: 1, type: 'transcript.plan', epoch, item: 1, row: 1 });
    await waitFor(() => plans.length, 'the plan open');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(plans, ['# Plan\n1. one']);
  } finally {
    t.cleanup();
  }
});

test('appsec F-8: a path that names a network share or a device is never opened, whatever the transcript says', async () => {
  const t = setup();
  try {
    const opened = [];
    t.panels.transcripts.open.file = async (file) => { opened.push(file); };
    const tr = new Transcript();
    tr.user('go');
    for (const p of ['\\\\host\\share\\a.txt', '//host/share/a.txt', '\\\\.\\pipe\\x', '\\\\?\\C:\\x']) {
      const c = tr.tool('Read', { file_path: p });
      tr.result(c.id, 'x');
    }
    writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const { epoch } = init(panel);
    for (let row = 0; row < 4; row += 1) panel.send({ v: 1, type: 'transcript.file', epoch, item: 1, row });
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(opened, []);
  } finally {
    t.cleanup();
  }
});

test('TL F-11: Undo works for 8 seconds only (here 60 ms): an answer given after that restores nothing; one given in time does', async () => {
  const t = setup();
  const notify = require('../../src/vscode/notify');
  const original = notify.info;
  try {
    t.panels.transcripts.undoMs = 60;
    const { tr, reply } = sample();
    writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const { epoch } = init(panel);
    const toggle = async (count) => {
      panel.send({ v: 1, type: 'transcript.bookmark', epoch, id: reply });
      await waitFor(() => panel.got('transcript.bookmarks').length === count, `bookmarks message ${count}`);
    };
    await toggle(1);
    notify.info = () => new Promise((resolve) => setTimeout(() => resolve('Undo'), 250));
    await toggle(2);
    await new Promise((r) => setTimeout(r, 450));
    assert.deepEqual(panel.got('transcript.bookmarks').map((m) => m.ids), [[reply], []], 'an answer after the limit restores nothing');
    await toggle(3);
    notify.info = () => new Promise((resolve) => setTimeout(() => resolve('Undo'), 10));
    await toggle(4);
    await waitFor(() => panel.got('transcript.bookmarks').length === 5, 'the restore');
    assert.deepEqual(panel.got('transcript.bookmarks').pop().ids, [reply], 'an answer in time restores it');
  } finally {
    notify.info = original;
    t.cleanup();
  }
});

test('transcript.rows: the next page of a long group arrives with its rows and the place to ask from next; a stale epoch and an empty range are ignored', async () => {
  const t = setup();
  try {
    const tr = new Transcript();
    tr.user('go');
    for (let i = 0; i < 300; i += 1) {
      const c = tr.tool('Bash', { command: `echo ${i}` });
      tr.result(c.id, `out ${i}`);
    }
    writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const { epoch } = init(panel);
    panel.send({ v: 1, type: 'transcript.rows', epoch, item: 1, from: 200, to: 400 });
    panel.send({ v: 1, type: 'transcript.rows', epoch: epoch + 1, item: 1, from: 0, to: 10 });
    panel.send({ v: 1, type: 'transcript.rows', epoch, item: 1, from: 5, to: 5 });
    await waitFor(() => panel.got('transcript.rowsPage').length, 'the page of rows');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(panel.got('transcript.rowsPage').length, 1);
    const page = panel.got('transcript.rowsPage')[0];
    assert.deepEqual([page.item, page.from, page.next, page.rows.length, page.rows[0].ri, page.rows[0].body.cmd], [1, 200, 400, 100, 100, 'echo 100']);
    panel.send({ v: 1, type: 'transcript.rows', epoch, item: 1, from: 400, to: 600 });
    await waitFor(() => panel.got('transcript.rowsPage').length === 2, 'the last page');
    assert.equal(panel.got('transcript.rowsPage')[1].next, undefined, 'the group ends there');
    assert.equal(panel.got('transcript.rowsPage')[1].rows.length, 100);
  } finally {
    t.cleanup();
  }
});

test('transcript.full for a message and for a command part answers with the whole text', async () => {
  const t = setup();
  try {
    const tr = new Transcript();
    tr.user('go');
    tr.text('z'.repeat(250000));
    const c = tr.tool('Bash', { command: 'c'.repeat(6000) });
    tr.result(c.id, 'r');
    writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const { epoch } = init(panel);
    panel.send({ v: 1, type: 'transcript.full', epoch, item: 1, row: 0 });
    panel.send({ v: 1, type: 'transcript.full', epoch, item: 2, row: 0, part: 'cmd' });
    await waitFor(() => panel.got('transcript.full').length === 2, 'both texts');
    const full = panel.got('transcript.full');
    assert.equal(full.find((m) => m.item === 1).text.length, 250000);
    const cmd = full.find((m) => m.item === 2);
    assert.deepEqual([cmd.part, cmd.text.length], ['cmd', 6000]);
  } finally {
    t.cleanup();
  }
});

test('transcript.image: the host reads picture N of a prompt from the session file and answers with its bytes; a wrong item, number or epoch gets nothing or a bare answer', async () => {
  const t = setup();
  try {
    const png = Buffer.from('picture').toString('base64');
    const tr = new Transcript();
    tr.add('user', { message: { role: 'user', content: [{ type: 'text', text: 'see [Image #1]' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }] } });
    tr.text('ok');
    writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const { epoch, items } = init(panel);
    assert.equal(items[0].images, 1);
    assert.ok(!JSON.stringify(init(panel)).includes(png), 'the init holds no bytes');
    panel.send({ v: 1, type: 'transcript.image', epoch, item: 0, n: 1 });
    await waitFor(() => panel.got('transcript.imageData').length === 1, 'the picture');
    assert.deepEqual(panel.got('transcript.imageData')[0], { v: protocol.PROTOCOL_VERSION, type: 'transcript.imageData', epoch, item: 0, n: 1, mime: 'image/png', data: png });
    panel.send({ v: 1, type: 'transcript.image', epoch, item: 0, n: 2 });
    await waitFor(() => panel.got('transcript.imageData').length === 2, 'the answer for a missing picture');
    assert.deepEqual(Object.keys(panel.got('transcript.imageData')[1]).sort(), ['epoch', 'item', 'n', 'type', 'v'], 'no bytes: the page keeps its placeholder');
    const before = panel.got('transcript.imageData').length;
    panel.send({ v: 1, type: 'transcript.image', epoch: epoch + 5, item: 0, n: 1 });
    panel.send({ v: 1, type: 'transcript.image', epoch, item: -1, n: 1 });
    panel.send({ v: 1, type: 'transcript.image', epoch, item: 0, n: 'x' });
    panel.send({ v: 1, type: 'transcript.image', epoch, item: 1, n: 1 });
    await waitFor(() => panel.got('transcript.imageData').length === before + 1, 'the answer for a reply item');
    assert.equal(panel.got('transcript.imageData').at(-1).mime, undefined, 'a reply has no pictures');
    assert.equal(panel.got('transcript.imageData').length, before + 1, 'a stale epoch, -1 and a string are dropped by the schema or the epoch check');
  } finally {
    t.cleanup();
  }
});

test('a message the panel is waiting for travels with the transcript that draws it: init and append name its bubble', async () => {
  const t = setup();
  try {
    const { tr } = sample();
    const file = writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const { told, drawn } = waitingFor(panel, 'Question three', 'c1');
    t.panels.composer.input.drawn = drawn;
    const more = new Transcript();
    more.leaf = tr.leaf;
    more.n = 100;
    more.user('Question three');
    fs.appendFileSync(file, more.text_());
    await waitFor(() => panel.got('transcript.append').length, 'transcript.append');
    assert.deepEqual(panel.got('transcript.append')[0].settled, ['c1']);
    assert.deepEqual(told, [1], 'and it counts as Sent only once the page has been told');
  } finally {
    t.cleanup();
  }
});

test('a message that lies outside the items of an update is named with the items that hold it, when the page asks for them (bug of 2026-12-30)', async () => {
  const t = setup();
  try {
    const tr = new Transcript();
    tr.user('Question one');
    const { id } = tr.tool('Bash', { command: 'watch', run_in_background: true });
    tr.result(id, 'started', { extra: { toolUseResult: { backgroundTaskId: 'bg1', stdout: '' } } });
    for (let i = 0; i < 50; i += 1) {
      tr.text(`step ${i}`);
      tr.result(tr.tool('Read', { file_path: `${i}.md` }).id, 'ok');
    }
    const file = writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    t.panels.composer.input.drawn = waitingFor(panel, 'Question two', 'c1').drawn;
    const before = tr.text_().length;
    tr.raw({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date(tr.clock).toISOString(), sessionId: sid(1), content: '<task-notification>\n<task-id>bg1</task-id>\n<status>completed</status>\n</task-notification>' });
    tr.user('Question two');
    fs.appendFileSync(file, tr.text_().slice(before));
    await waitFor(() => panel.got('transcript.append').length, 'transcript.append');
    const [append] = panel.got('transcript.append');
    const end = append.from + append.items.length;
    assert.ok(end < append.n, 'the update stops before the new message');
    assert.deepEqual(append.settled, []);
    panel.send({ v: 1, type: 'transcript.want', epoch: append.epoch, from: end, to: append.n });
    await waitFor(() => panel.got('transcript.items').length, 'transcript.items');
    const given = panel.got('transcript.items').at(-1);
    assert.equal(given.items.at(-1).text, 'Question two');
    assert.deepEqual(given.settled, ['c1']);
  } finally {
    t.cleanup();
  }
});

test('the reply read from the screen reaches the page, and the record replaces it in the message that carries it', async () => {
  const t = setup();
  try {
    const { tr } = sample();
    const file = writeSession(t, 1, tr);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const readers = [];
    Object.assign(t.panels.stream, {
      enabled: () => true, cliVersion: () => '2.1.348', sizeOf: async () => ({ cols: 100, rows: 30 }), launchOf: async () => ({}),
      Screen: class { constructor(args) { Object.assign(this, args); readers.push(this); } start() {} stop() {} },
    });
    const entry = t.panels.entries.get(sid(1));
    entry.state.jobId = 'abc123';
    entry.working = true;
    t.panels.transcripts.syncWorking(entry);
    await waitFor(() => readers.length, 'the reader');
    readers[0].onReply('A reply on its way');
    await waitFor(() => panel.got('transcript.preview').length, 'transcript.preview');
    const more = new Transcript();
    more.leaf = tr.leaf;
    more.text('A reply on its way.');
    fs.appendFileSync(file, more.text_());
    await waitFor(() => panel.got('transcript.append').length, 'transcript.append', 8000);
    assert.equal(panel.got('transcript.append')[0].preview, '');
  } finally {
    t.cleanup();
  }
});

test('a mid-turn message with a pasted picture: the thumbnail and the viewer read the file it names; a file elsewhere opens only on a click', async () => {
  const t = setup();
  try {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const storage = path.join(t.context.globalStorageUri.fsPath, 'attachments');
    const elsewhere = path.join(path.dirname(t.context.globalStorageUri.fsPath), 'elsewhere');
    fs.mkdirSync(storage, { recursive: true });
    fs.mkdirSync(elsewhere, { recursive: true });
    const pasted = path.join(storage, 'paste-0123456789abcdef.png');
    const picked = path.join(elsewhere, 'shot.png');
    fs.writeFileSync(pasted, png);
    fs.writeFileSync(picked, png);
    const tr = new Transcript();
    tr.user('go');
    tr.midTurn(`see [Image #1] [Image #2]\n@${pasted}\n@${picked}`);
    tr.text('ok');
    writeSession(t, 1, tr);
    const opened = [];
    t.panels.preview.open = async (walk, target) => opened.push({ walk, target });
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length, 'transcript.init');
    const { epoch, items } = init(panel);
    assert.equal(items[1].images, 2);
    panel.send({ v: 1, type: 'transcript.image', epoch, item: 1, n: 1 });
    await waitFor(() => panel.got('transcript.imageData').length === 1, 'the pasted picture');
    assert.equal(panel.got('transcript.imageData')[0].data, png.toString('base64'));
    panel.send({ v: 1, type: 'transcript.image', epoch, item: 1, n: 2 });
    await waitFor(() => panel.got('transcript.imageData').length === 2, 'the answer for the other file');
    assert.equal(panel.got('transcript.imageData')[1].data, undefined);
    panel.send({ v: 1, type: 'transcript.view', epoch, item: 1, n: 2 });
    await waitFor(() => opened.length === 1, 'the viewer');
    const [{ walk, target }] = opened;
    assert.equal((await walk.load(target, { asked: true })).url, `data:image/png;base64,${png.toString('base64')}`);
    fs.rmSync(pasted);
    assert.equal(await walk.load({ ...target, n: 1 }, { asked: true }), undefined, 'a file that is gone: the viewer says so');
  } finally {
    t.cleanup();
  }
});
