'use strict';
// The viewer tab on the host, end to end through the chat panel: what a click in a chat opens, the list it steps through (the whole chat,
// a folder, the pictures of the message being written), files outside the session's folders, files that are gone, live growth and read-ahead.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, sid } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const { FolderWalk } = require('../../src/vscode/preview-walk');

test.after(cleanup);

const VIEW_TYPE = 'familiar.preview';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const bytes = (mark) => Buffer.concat([PNG, Buffer.from(mark)]);
const urlOf = (buffer) => `data:image/png;base64,${buffer.toString('base64')}`;
const block = (mark) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: bytes(mark).toString('base64') } });
const viewers = (t) => t.all.filter((p) => p.viewType === VIEW_TYPE);

const fileOf = (t) => path.join(t.configDir, 'projects', '-work-docs', `${sid(1)}.jsonl`);
function writeSession(t, tr) {
  fs.mkdirSync(path.dirname(fileOf(t)), { recursive: true });
  fs.writeFileSync(fileOf(t), tr.text_());
}

async function openChat(t, tr, cwd) {
  writeSession(t, tr);
  const chat = await t.open(1, cwd ? { cwd } : {});
  await waitFor(() => chat.got('transcript.init').some((m) => m.status !== 'loading'), 'transcript.init');
  return { chat, epoch: chat.got('transcript.init').find((m) => m.status !== 'loading').epoch };
}

/** The viewer tab once it is there and was told the page is ready. */
async function viewerOf(t) {
  await waitFor(() => viewers(t).length === 1, 'the viewer tab');
  const panel = viewers(t)[0];
  const shows = () => panel.webview.posted.filter((m) => m.type === 'show');
  const nav = () => [...panel.webview.posted].reverse().find((m) => m.type === 'nav' || m.type === 'show').nav;
  panel.send({ type: 'ready' });
  await waitFor(() => shows().length > 0, 'the content');
  const shown = () => shows().at(-1);
  /** Step and resolve what is then on show. */
  const step = async (by) => {
    const before = shows().length;
    panel.send({ type: 'step', by });
    await waitFor(() => shows().length > before, `a step ${by}`);
    return shown();
  };
  return { panel, shows, shown, nav, step };
}

const ahead = (t) => [...t.panels.preview.ahead.keys()];

/** A chat with every kind of entry, its files in `dir` (the session's folder) and one picture outside it. */
function wholeChat() {
  const dir = tempDir('walk-cwd-');
  const outside = path.join(tempDir('walk-out-'), 'far.png');
  fs.writeFileSync(path.join(dir, 'page.html'), '<p>page</p>');
  fs.writeFileSync(path.join(dir, 'shot.png'), bytes('file'));
  fs.writeFileSync(outside, bytes('far'));
  const tr = new Transcript();
  tr.add('user', { message: { role: 'user', content: [{ type: 'text', text: 'two' }, block('one'), block('two')] } });
  tr.text(`A drawing:\n\n\`\`\`mermaid\nflowchart LR\n  A --> B\n\`\`\`\n\nand [far](${outside})`);
  const write = tr.tool('Write', { file_path: path.join(dir, 'page.html'), content: '<p>page</p>' });
  tr.result(write.id, 'ok');
  const read = tr.tool('Read', { file_path: path.join(dir, 'shot.png') });
  tr.result(read.id, [block('copy')]);
  tr.text('done');
  return { dir, outside, tr };
}

test('a sent picture opens in the viewer tab and steps through the whole chat; outside files ask first; Show in chat and Escape go back', async () => {
  const t = setup();
  try {
    const { dir, tr } = wholeChat();
    const { chat, epoch } = await openChat(t, tr, dir);
    chat.send({ v: 1, type: 'transcript.view', epoch, item: 0, n: 2 });
    const view = await viewerOf(t);
    await waitFor(() => view.nav(), 'the list');
    assert.equal(view.shown().url, urlOf(bytes('two')));
    assert.deepEqual(view.nav(), { at: 2, count: 6, message: true });
    await waitFor(() => ahead(t).length === 2, 'both neighbours read ahead');
    assert.deepEqual((await view.step(-1)).url, urlOf(bytes('one')));
    // The first entry: a step back changes nothing.
    view.panel.send({ type: 'step', by: -1 });
    await view.step(1);
    const drawing = await view.step(1);
    assert.deepEqual([drawing.lang, drawing.source, drawing.url], ['mermaid', 'flowchart LR\n  A --> B', undefined]);
    await waitFor(() => ahead(t).length === 1 && ahead(t)[0].startsWith('s:'), 'the picture before it read ahead');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(ahead(t).length, 1, 'the file outside the session is not read ahead');
    const far = await view.step(1);
    assert.deepEqual([far.state, far.name, far.url], ['ask', 'far.png', undefined]);
    const before = view.shows().length;
    view.panel.send({ type: 'allow' });
    await waitFor(() => view.shows().length > before, 'the file after Show');
    assert.equal(view.shown().url, urlOf(bytes('far')));
    const page = await view.step(1);
    assert.deepEqual([page.name, page.source, page.nav.at], ['page.html', '<p>page</p>', 5]);
    const shot = await view.step(1);
    assert.deepEqual([shot.url, shot.nav.at, shot.nav.count], [urlOf(bytes('file')), 6, 6]);
    view.panel.send({ type: 'message' });
    await waitFor(() => chat.got('transcript.reveal').length === 1, 'the chat scrolls to the entry');
    assert.equal(chat.got('transcript.reveal')[0].epoch, epoch);
    for (const bad of [0, 2, '1', null]) view.panel.send({ type: 'step', by: bad });
    view.panel.send(null);
    view.panel.send({ type: 'close' });
    await waitFor(() => view.panel.disposed, 'the tab to close');
    assert.deepEqual(ahead(t), []);
  } finally {
    t.cleanup();
  }
});

test('an entry whose file is gone is passed with a quiet note and leaves the count; a picture read by a tool keeps the chat\'s copy', async () => {
  const t = setup();
  try {
    const { dir, tr } = wholeChat();
    const { chat, epoch } = await openChat(t, tr, dir);
    chat.send({ v: 1, type: 'transcript.view', epoch, item: 0, n: 1 });
    const view = await viewerOf(t);
    await waitFor(() => view.nav(), 'the list');
    await view.step(1);
    await view.step(1);
    await view.step(1);
    fs.rmSync(path.join(dir, 'page.html'));
    fs.rmSync(path.join(dir, 'shot.png'));
    const shot = await view.step(1);
    assert.equal(shot.note, 'page.html: not found');
    assert.deepEqual([shot.url, shot.nav.at, shot.nav.count], [urlOf(bytes('copy')), 5, 5]);
  } finally {
    t.cleanup();
  }
});

test('records added while the tab is open raise the count, and the entry on show stays', async () => {
  const t = setup();
  try {
    const tr = new Transcript();
    tr.add('user', { message: { role: 'user', content: [block('one')] } });
    tr.text('ok');
    const { chat, epoch } = await openChat(t, tr);
    chat.send({ v: 1, type: 'transcript.view', epoch, item: 0, n: 1 });
    const view = await viewerOf(t);
    await waitFor(() => view.nav(), 'the list');
    assert.equal(view.nav().count, 1);
    tr.text('more:\n\n```mermaid\nflowchart LR\n  C --> D\n```');
    writeSession(t, tr);
    await waitFor(() => view.nav().count === 2, 'the new drawing in the list');
    assert.equal(view.nav().at, 1);
    assert.equal(view.shows().length, 1, 'what is on show is not sent again');
    await waitFor(() => ahead(t).length === 1, 'the new neighbour read ahead');
    assert.equal((await view.step(1)).lang, 'mermaid');
  } finally {
    t.cleanup();
  }
});

test('a picture of a reply or a wrong position opens nothing; a picture that is nowhere says so', async () => {
  const t = setup();
  try {
    const tr = new Transcript();
    tr.add('user', { message: { role: 'user', content: [block('one')] } });
    tr.user('hello\n@/gone/paste-00000000000000aa.png');
    tr.text('ok');
    const { chat, epoch } = await openChat(t, tr);
    for (const msg of [{ epoch: epoch + 9, item: 0, n: 1 }, { epoch, item: 2, n: 1 }, { epoch, item: 0, n: 2 }, { epoch, item: 0, n: 0 }, { epoch, item: 99, n: 1 }]) chat.send({ v: 1, type: 'transcript.view', ...msg });
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(viewers(t).length, 0);
    chat.send({ v: 1, type: 'transcript.view', epoch, item: 1, n: 1 });
    const view = await viewerOf(t);
    assert.deepEqual([view.shown().state, view.shown().url], ['gone', undefined]);
  } finally {
    t.cleanup();
  }
});

test('a file opened from a folder steps through that folder by name; a file that appears raises the count', async () => {
  const t = setup();
  try {
    const dir = tempDir('walk-folder-');
    for (const [name, content] of [['page-2.png', bytes('two')], ['page-10.png', bytes('ten')], ['notes.txt', 'text'], ['app.js', 'x'], ['.hidden.png', bytes('h')], ['b.html', '<p>b</p>']]) fs.writeFileSync(path.join(dir, name), content);
    fs.mkdirSync(path.join(dir, 'sub.png'));
    assert.equal(await t.panels.preview.openFile(path.join(dir, 'page-2.png'), [dir]), true);
    const view = await viewerOf(t);
    await waitFor(() => view.nav(), 'the folder list');
    assert.deepEqual(view.nav(), { at: 2, count: 3, message: false });
    assert.equal(view.shown().url, urlOf(bytes('two')));
    assert.equal((await view.step(1)).name, 'page-10.png');
    await view.step(-1);
    assert.equal((await view.step(-1)).source, '<p>b</p>');
    fs.writeFileSync(path.join(dir, 'a.png'), bytes('a'));
    await waitFor(() => view.nav().count === 4, 'the new file in the count');
    assert.equal(view.nav().at, 2);
  } finally {
    t.cleanup();
  }
});

test('in a folder, a link to a network share is never asked for, and a file that cannot be drawn says so', { skip: process.platform === 'win32' && 'a link needs rights there' }, async (t) => {
  const dir = tempDir('walk-share-');
  fs.symlinkSync('//server.invalid/share/a.png', path.join(dir, 'share.png'));
  fs.writeFileSync(path.join(dir, 'broken.png'), 'no picture');
  const walk = new FolderWalk({ folder: dir, drawable: () => false, read: async () => undefined });
  await walk.refresh();
  assert.deepEqual(walk.entries.map((e) => e.label), ['broken.png', 'share.png']);
  const asked = [];
  const { stat } = fs.promises;
  t.mock.method(fs.promises, 'stat', (file, ...rest) => { asked.push(String(file)); return stat(file, ...rest); });
  assert.deepEqual(await walk.load(walk.entries[0]), { unreadable: 'broken.png' });
  assert.equal(await walk.load(walk.entries[1]), undefined, 'the link counts as gone');
  assert.deepEqual(asked, [fs.realpathSync(path.join(dir, 'broken.png'))], 'nothing goes to the link or where it leads');
});

test('an attached picture opens with the other pictures of the message; one whose file was removed is passed over', async () => {
  const t = setup();
  try {
    const { chat } = await openChat(t, new Transcript());
    const big = Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)]);
    for (const data of [PNG, big]) chat.send({ v: 1, type: 'composer.pasteImage', mime: 'image/png', data: data.toString('base64') });
    chat.send({ v: 1, type: 'composer.dropFile', name: 'a.txt', data: Buffer.from('x').toString('base64') });
    await waitFor(() => chat.got('composer.attached').length === 3, 'three chips');
    const attached = chat.got('composer.attached');
    const file = attached.find((m) => m.kind === 'file');
    const entry = t.panels.entries.get(sid(1));
    const sizeOf = (id) => fs.statSync(entry.composer.attachments.paths([id])[0]).size;
    const [one, two] = attached.filter((m) => m.kind === 'image').sort((a, b) => sizeOf(a.id) - sizeOf(b.id));
    chat.send({ v: 1, type: 'composer.view', id: file.id, ids: [] });
    chat.send({ v: 1, type: 'composer.view', id: 'nope', ids: [] });
    chat.send({ v: 1, type: 'composer.view', id: two.id, ids: [one.id, two.id, file.id, 'nope'] });
    const view = await viewerOf(t);
    await waitFor(() => view.nav(), 'the attachments');
    assert.deepEqual(view.nav(), { at: 2, count: 2, message: false }, 'the text file and the unknown id are not pictures');
    assert.equal(view.shown().url, urlOf(big), 'a picture of 3 MiB goes whole');
    assert.equal((await view.step(-1)).url, urlOf(PNG));
    chat.send({ v: 1, type: 'composer.unattach', id: two.id });
    await waitFor(() => entry.composer.attachments.paths([two.id]).length === 0, 'the chip removed');
    t.panels.preview.ahead.clear();
    view.panel.send({ type: 'step', by: 1 });
    await waitFor(() => view.panel.webview.posted.some((m) => m.type === 'note'), 'the note');
    assert.equal(view.nav().count, 1);
  } finally {
    t.cleanup();
  }
});
