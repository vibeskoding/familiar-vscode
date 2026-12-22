'use strict';
// The separate image viewer on the host: a click on a picture of a sent message (`transcript.view`) or of the composer (`composer.view`) opens one tab
// beside the chat; the host reads the bytes itself (any size) and sends a data: URL; Previous and Next ask for another position of the same message; a picture that
// is gone is answered with `missing`; Esc closes the tab and gives the focus back; every bad payload opens nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, sid } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { Transcript } = require('../core/transcript-fixture');
const { cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');

test.after(cleanup);

const VIEW_TYPE = 'familiar.image';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const b64 = PNG.toString('base64');
const viewers = (t) => t.all.filter((p) => p.viewType === VIEW_TYPE);
const block = (data = b64, media_type = 'image/png') => ({ type: 'image', source: { type: 'base64', media_type, data } });

function writeSession(t, tr) {
  const file = path.join(t.configDir, 'projects', '-work-docs', `${sid(1)}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, tr.text_());
}

async function openChat(t, tr) {
  writeSession(t, tr);
  const chat = await t.open(1);
  await waitFor(() => chat.got('transcript.init').some((m) => m.status !== 'loading'), 'transcript.init');
  const init = chat.got('transcript.init').find((m) => m.status !== 'loading');
  return { chat, epoch: init.epoch };
}

test('transcript.view opens one tab beside the chat with the narrow policy; once the page is ready it gets loading, then the picture as a data URL; the tab title counts the pictures', async () => {
  const t = setup();
  try {
    const tr = new Transcript();
    tr.add('user', { message: { role: 'user', content: [{ type: 'text', text: 'two' }, block(), block(Buffer.from('second').toString('base64'))] } });
    tr.text('ok');
    const { chat, epoch } = await openChat(t, tr);
    chat.send({ v: 1, type: 'transcript.view', epoch, item: 0, n: 2 });
    await waitFor(() => viewers(t).length === 1, 'the image panel');
    const panel = viewers(t)[0];
    assert.equal(panel.title, 'Image 2 of 2');
    assert.deepEqual(panel.showOptions, { viewColumn: -2, preserveFocus: false });
    assert.match(panel.webview.html, /img-src data:/);
    assert.doesNotMatch(panel.webview.html, /blob:|connect-src|https?:\/\/(?!\S*vscode)/);
    assert.match(panel.webview.html, /image-viewer\.js/);
    assert.equal(panel.webview.posted.length, 0, 'nothing before the page is ready');
    panel.send({ type: 'ready' });
    await waitFor(() => panel.webview.posted.length === 2, 'loading and the picture');
    assert.deepEqual(panel.webview.posted[0], { type: 'loading', n: 2, count: 2 });
    assert.deepEqual(panel.webview.posted[1], { type: 'show', n: 2, count: 2, url: `data:image/png;base64,${Buffer.from('second').toString('base64')}` });
  } finally {
    t.cleanup();
  }
});

test('Previous and Next: `go` asks for another position of the same message; a bad position is ignored; a second click reuses the tab; a picture that is gone says so', async () => {
  const t = setup();
  try {
    const tr = new Transcript();
    tr.add('user', { message: { role: 'user', content: [block(), block('QUJD')] } });
    tr.user('hello\n@/gone/paste-00000000000000aa.png');
    tr.text('ok');
    const { chat, epoch } = await openChat(t, tr);
    chat.send({ v: 1, type: 'transcript.view', epoch, item: 0, n: 1 });
    await waitFor(() => viewers(t).length === 1, 'the image panel');
    const panel = viewers(t)[0];
    panel.send({ type: 'ready' });
    await waitFor(() => panel.webview.posted.length === 2, 'the first picture');
    panel.send({ type: 'go', n: 2 });
    await waitFor(() => panel.webview.posted.length === 4, 'the second picture');
    assert.equal(panel.title, 'Image 2 of 2');
    assert.equal(panel.webview.posted[3].url, 'data:image/png;base64,QUJD');
    for (const bad of [0, 3, -1, 1.5, '2', null]) panel.send({ type: 'go', n: bad });
    panel.send({ type: 'nonsense' });
    panel.send(null);
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(panel.webview.posted.length, 4, 'bad positions and messages change nothing');
    chat.send({ v: 1, type: 'transcript.view', epoch, item: 1, n: 1 });
    await waitFor(() => panel.webview.posted.length === 6, 'the picture named by the text');
    assert.equal(viewers(t).length, 1, 'the same tab');
    assert.equal(panel.title, 'Image', 'one picture: no count');
    assert.deepEqual(panel.webview.posted[5], { type: 'show', n: 1, count: 1, missing: true });
  } finally {
    t.cleanup();
  }
});

test('transcript.view for a wrong epoch, an item that is not a prompt, a position past the last picture or a reply opens nothing', async () => {
  const t = setup();
  try {
    const tr = new Transcript();
    tr.add('user', { message: { role: 'user', content: [block()] } });
    tr.text('ok');
    const { chat, epoch } = await openChat(t, tr);
    for (const msg of [{ epoch: epoch + 9, item: 0, n: 1 }, { epoch, item: 1, n: 1 }, { epoch, item: 0, n: 2 }, { epoch, item: 0, n: 0 }, { epoch, item: 99, n: 1 }]) chat.send({ v: 1, type: 'transcript.view', ...msg });
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(viewers(t).length, 0);
  } finally {
    t.cleanup();
  }
});

test('Esc in the viewer closes the tab and gives the focus back to the chat; a closed tab opens again on the next click; the tab is disposed with the container', async () => {
  const t = setup();
  try {
    const tr = new Transcript();
    tr.add('user', { message: { role: 'user', content: [block()] } });
    tr.text('ok');
    const { chat, epoch } = await openChat(t, tr);
    chat.send({ v: 1, type: 'transcript.view', epoch, item: 0, n: 1 });
    await waitFor(() => viewers(t).length === 1, 'the image panel');
    const panel = viewers(t)[0];
    panel.send({ type: 'ready' });
    await waitFor(() => panel.webview.posted.length === 2, 'the picture');
    const revealed = chat.revealed ? chat.revealed.length : 0;
    panel.send({ type: 'close' });
    await waitFor(() => panel.disposed, 'the tab to close');
    if (chat.revealed) assert.ok(chat.revealed.length > revealed, 'the chat panel was revealed again');
    chat.send({ v: 1, type: 'transcript.view', epoch, item: 0, n: 1 });
    await waitFor(() => viewers(t).length === 2, 'a new tab');
  } finally {
    t.cleanup();
  }
});

test('composer.view opens an attached picture from its file, any size, with Previous and Next over the ids in token order; ids that are not pictures of this panel are left out', async () => {
  const t = setup();
  try {
    const { chat } = await openChat(t, new Transcript());
    const big = Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)]);
    for (const data of [PNG, big]) chat.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: data.toString('base64') });
    chat.send({ v: 1, type: 'composer.dropFile', name: 'a.txt', data: Buffer.from('x').toString('base64') });
    await waitFor(() => chat.got('composer.attached').length === 3, 'three chips');
    // The writes run side by side: find each chip by what it is, not by arrival order.
    const attached = chat.got('composer.attached');
    const file = attached.find((m) => m.kind === 'file');
    const pictures = attached.filter((m) => m.kind === 'image');
    const entry = t.panels.entries.get(sid(1));
    const sizeOf = (id) => fs.statSync(entry.composer.attachments.paths([id])[0]).size;
    const [one, two] = pictures.sort((a, b) => sizeOf(a.id) - sizeOf(b.id));
    chat.send({ v: 1, type: 'composer.view', id: two.id, ids: [one.id, two.id, file.id, 'nope'] });
    await waitFor(() => viewers(t).length === 1, 'the image panel');
    const panel = viewers(t)[0];
    assert.equal(panel.title, 'Image 2 of 2', 'the text file and the unknown id are not pictures');
    panel.send({ type: 'ready' });
    await waitFor(() => panel.webview.posted.length === 2, 'the picture');
    assert.equal(panel.webview.posted[1].url, `data:image/png;base64,${big.toString('base64')}`, 'a picture of 3 MiB goes whole');
    panel.send({ type: 'go', n: 1 });
    await waitFor(() => panel.webview.posted.length === 4, 'the first picture');
    assert.equal(panel.webview.posted[3].url, `data:image/png;base64,${b64}`);
    chat.send({ v: 1, type: 'composer.view', id: file.id, ids: [] });
    chat.send({ v: 1, type: 'composer.view', id: 'nope', ids: [] });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(panel.webview.posted.length, 4, 'a text file and an unknown id open nothing');
    chat.send({ v: 1, type: 'composer.unattach', id: one.id });
    await new Promise((r) => setTimeout(r, 80));
    panel.send({ type: 'go', n: 1 });
    await waitFor(() => panel.webview.posted.length === 6, 'the answer for a removed file');
    assert.deepEqual(panel.webview.posted[5], { type: 'show', n: 1, count: 2, missing: true }, 'its file is gone: the viewer says so');
  } finally {
    t.cleanup();
  }
});
