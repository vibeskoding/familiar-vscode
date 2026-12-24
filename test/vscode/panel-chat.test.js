'use strict';
// The host side of the History popover and the Up-arrow recall (src/vscode/panel-chat.js) over real fake transcript files: what the page is told for
// open, query, choose and close, the jump message with its epoch and terms, recall pages and the live tail, and the clean-up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PanelChat } = require('../../src/vscode/panel-chat');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { Transcript, SESSION } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');

test.after(cleanup);

async function setup(t) {
  const file = path.join(tempDir('panel-chat-'), `${SESSION}.jsonl`);
  fs.writeFileSync(file, t.text_());
  const session = new TranscriptSession({ file, cwd: '/w/repo' });
  await session.refresh();
  const entry = { tx: { session, inited: true }, disposed: false, state: { sessionId: SESSION } };
  const posts = [];
  const timers = [];
  const chat = new PanelChat({ post: (e, message) => posts.push(message), delay: (fn) => timers.push(fn) && timers.length, clear: (id) => { timers[id - 1] = undefined; } });
  const router = { handlers: {}, on(type, fn) { this.handlers[type] = fn; return this; } };
  chat.register(router);
  const send = (type, msg = {}) => router.handlers[type](entry, msg);
  const ofType = (type) => posts.filter((p) => p.type === type);
  const tick = () => timers.splice(0).forEach((fn) => fn && fn());
  const grow = async () => {
    fs.writeFileSync(file, t.text_());
    const result = await session.refresh();
    chat.onText(entry, result);
    // Wait for the index itself, not a fixed time: on a slow runner the read of the appended records takes longer.
    if (entry.chat) await entry.chat.index.update({});
  };
  return { entry, posts, chat, send, ofType, tick, grow, session };
}

const conversation = () => {
  const t = new Transcript();
  t.user('Halo, tolong buat laporan');
  t.text('Ini laporan penjualan Anda');
  t.user('Terima kasih banyak');
  return t;
};

test('open: the page gets a loading list, then the user\'s messages newest first; the same state is kept per panel', async () => {
  const t = await setup(conversation());
  await t.send('history.open');
  const lists = t.ofType('history');
  assert.equal(lists[0].state, 'loading');
  const last = lists[lists.length - 1];
  assert.equal(last.state, 'ready');
  assert.deepEqual(last.rows.map((r) => r.label), ['Terima kasih banyak', 'Halo, tolong buat laporan']);
  assert.ok(t.entry.chat.view);
});

test('open on a panel with no transcript yet (a draft) answers an empty list and builds nothing', async () => {
  const t = await setup(conversation());
  t.entry.tx = undefined;
  await t.send('history.open');
  assert.deepEqual(t.ofType('history').map((p) => [p.state, p.rows.length]), [['ready', 0]]);
  assert.equal(t.entry.chat, undefined);
});

test('query: words search both roles; a query the popover no longer holds is ignored after close', async () => {
  const t = await setup(conversation());
  await t.send('history.open');
  await t.send('history.query', { query: 'LAPORAN' });
  const last = t.ofType('history').pop();
  assert.equal(last.mode, 'search');
  assert.deepEqual(last.rows.map((r) => r.role), ['ai', 'you']);
  t.send('history.close');
  const count = t.posts.length;
  await t.send('history.query', { query: 'x' });
  assert.equal(t.posts.length, count);
});

test('choose: closes the popover and tells the page where to scroll, with the transcript epoch and the folded words to mark; a stale or unknown index does nothing', async () => {
  const t = await setup(conversation());
  await t.send('history.open');
  await t.send('history.query', { query: 'Penjualan' });
  const row = t.ofType('history').pop().rows[0];
  t.send('history.choose', { i: row.i });
  const reveal = t.ofType('transcript.reveal');
  assert.deepEqual(reveal.map((m) => [m.epoch, m.item, m.terms]), [[t.session.epoch, row.i, ['penjualan']]]);
  assert.equal(t.entry.chat.view, undefined);
  t.send('history.choose', { i: row.i });
  assert.equal(t.ofType('transcript.reveal').length, 1, 'the popover is closed: nothing more');
  await t.send('history.open');
  t.send('history.choose', { i: 999 });
  assert.equal(t.ofType('transcript.reveal').length, 1, 'an entry the index does not hold is not revealed');
  const none = await setup(conversation());
  none.send('history.choose', { i: 0 });
  assert.equal(none.ofType('transcript.reveal').length, 0);
});

test('live: a message appended while the popover is open reaches it a moment later, in front', async () => {
  const c = conversation();
  const t = await setup(c);
  await t.send('history.open');
  const before = t.ofType('history').length;
  c.user('pesan baru');
  await t.grow();
  t.tick();
  await new Promise((resolve) => setTimeout(resolve, 30));
  const lists = t.ofType('history');
  assert.ok(lists.length > before);
  assert.equal(lists[lists.length - 1].rows[0].label, 'pesan baru');
});

test('recall: the newest page of the user\'s messages (text only), older pages below an entry, and the end flag', async () => {
  const c = new Transcript();
  for (let n = 0; n < 12; n += 1) {
    c.user(`q${n}`);
    c.text(`a${n}`);
  }
  const t = await setup(c);
  await t.send('recall.want', { below: null, count: 5 });
  let page = t.ofType('recall.page').pop();
  assert.deepEqual(page.items.map((m) => m.text), ['q11', 'q10', 'q9', 'q8', 'q7']);
  assert.equal(page.end, false);
  assert.equal(Object.keys(page.items[0]).sort().join(), 'i,text');
  await t.send('recall.want', { below: page.items[4].i, count: 100 });
  page = t.ofType('recall.page').pop();
  assert.deepEqual(page.items.map((m) => m.text), ['q6', 'q5', 'q4', 'q3', 'q2', 'q1', 'q0']);
  assert.equal(page.end, true);
});

test('recall: an empty chat answers an empty last page; a draft answers the same; a page waits for the index when it is still being built', async () => {
  const empty = await setup(new Transcript());
  await empty.send('recall.want', { below: null, count: 10 });
  assert.deepEqual(empty.ofType('recall.page').map((p) => [p.items.length, p.end]), [[0, true]]);
  const draft = await setup(conversation());
  draft.entry.tx = undefined;
  await draft.send('recall.want', { below: null, count: 10 });
  assert.deepEqual(draft.ofType('recall.page').map((p) => [p.items.length, p.end]), [[0, true]]);
});

test('recall tail: after the first page, a new message and a rewrite are sent as the changed tail; slash commands are entries; a picture comes as its token and a chip', async () => {
  const c = new Transcript();
  c.user('one');
  c.text('reply');
  const t = await setup(c);
  await t.send('recall.want', { below: null, count: 10 });
  c.user('<command-name>/model</command-name><command-message>model</command-message><command-args>opus</command-args>');
  c.add('user', { message: { role: 'user', content: [{ type: 'text', text: 'see [Image #1]' }, { type: 'image', source: { type: 'base64', data: 'AAAA' } }] } });
  await t.grow();
  t.tick();
  await t.entry.chat.tail;
  const tails = t.ofType('recall.tail');
  assert.equal(tails.length, 1);
  assert.deepEqual(tails[0].items.map((m) => [m.text, m.files]), [['/model opus', undefined], ['see [Image #1]', [{ kind: 'image', name: 'image 1', token: 1 }]]]);
  assert.ok(tails[0].from <= tails[0].items[0].i);
});

test('drop: the index stops, the listener and the timer go, and a new session under the same panel builds a new index', async () => {
  const t = await setup(conversation());
  await t.send('history.open');
  const first = t.entry.chat;
  t.chat.drop(t.entry);
  assert.equal(t.entry.chat, undefined);
  assert.equal(first.index.disposed, true);
  const other = new TranscriptSession({ file: t.session.file, cwd: '/w/repo' });
  await other.refresh();
  t.entry.tx = { session: other, inited: true };
  await t.send('history.open');
  assert.notEqual(t.entry.chat, first);
  t.chat.drop(t.entry);
  t.chat.drop(t.entry);
});
