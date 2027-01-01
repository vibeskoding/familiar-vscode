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
const { TranscriptSession } = require('../../src/core/transcript-session');
const { tempDir, cleanup } = require('../core/helpers');
const { AHEAD_BYTES, FolderWalk, SessionWalk } = require('../../src/vscode/preview-walk');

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
  tr.text(`A drawing:\n\n\`\`\`mermaid\nflowchart LR\n  A --> B\n\`\`\`\n\nand [far](${outside.replaceAll('\\', '/')})`);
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
    // The new neighbour is read before the test ends, so nothing of it runs into the next one.
    await waitFor(() => ahead(t).some((key) => key.endsWith('a.png')), 'the new neighbour read ahead');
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
    await waitFor(() => ahead(t).length === 1, 'the neighbour read again');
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

/** A folder opened in the viewer at `first`, once the list is there. */
async function openFolder(t, dir, first) {
  assert.equal(await t.panels.preview.openFile(path.join(dir, first), [dir]), true);
  const view = await viewerOf(t);
  await waitFor(() => view.nav(), 'the folder list');
  return view;
}

const aheadNames = (t) => ahead(t).map((key) => path.basename(key)).sort();

/** The state of the entry a step lands on, then the content after the reader's Show. */
async function heldThenShown(view) {
  const held = await view.step(1);
  const before = view.shows().length;
  view.panel.send({ type: 'allow' });
  await waitFor(() => view.shows().length > before, 'the file after Show');
  return { held, shown: view.shown() };
}

test('in a folder, a link that leads out of it waits for Show and is not read ahead; a link inside it shows at once', { skip: process.platform === 'win32' && 'a link needs rights there' }, async () => {
  const t = setup();
  try {
    const dir = tempDir('walk-link-');
    const far = path.join(tempDir('walk-link-out-'), 'far.png');
    fs.writeFileSync(far, bytes('far'));
    fs.writeFileSync(path.join(dir, 'a.png'), bytes('a'));
    fs.symlinkSync(path.join(dir, 'a.png'), path.join(dir, 'b.png'));
    fs.symlinkSync(far, path.join(dir, 'c.png'));
    const view = await openFolder(t, dir, 'a.png');
    await waitFor(() => ahead(t).length === 1, 'the link inside read ahead');
    assert.equal((await view.step(1)).url, urlOf(bytes('a')));
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(aheadNames(t), ['a.png'], 'the link that leads out is not read ahead');
    const { held, shown } = await heldThenShown(view);
    assert.deepEqual([held.state, held.name, held.url], ['linked', 'c.png', undefined]);
    assert.equal(shown.url, urlOf(bytes('far')));
  } finally {
    t.cleanup();
  }
});

test('in a folder, a file named as a sign-in file waits for Show and is not read ahead', async () => {
  const t = setup();
  try {
    const dir = tempDir('walk-secret-');
    fs.writeFileSync(path.join(dir, 'a.png'), bytes('a'));
    fs.writeFileSync(path.join(dir, 'credentials.json'), '{"user":"synthetic"}');
    const view = await openFolder(t, dir, 'a.png');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(ahead(t), []);
    const { held, shown } = await heldThenShown(view);
    assert.deepEqual([held.state, held.name, held.source], ['secret', 'credentials.json', '']);
    assert.equal(shown.source, '{"user":"synthetic"}');
  } finally {
    t.cleanup();
  }
});

test('a neighbour above the read-ahead limit is read only by the step to it; one at the limit is read ahead', async () => {
  const t = setup();
  try {
    const dir = tempDir('walk-big-');
    for (const [name, size] of [['a.png', AHEAD_BYTES], ['b.png', 0], ['c.png', AHEAD_BYTES + 1]]) {
      fs.writeFileSync(path.join(dir, name), bytes(name));
      if (size) fs.truncateSync(path.join(dir, name), size);
    }
    const view = await openFolder(t, dir, 'b.png');
    await waitFor(() => ahead(t).length === 1, 'the neighbour within the limit');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(aheadNames(t), ['a.png']);
    const big = await view.step(1);
    assert.deepEqual([big.name, big.state, big.url.length > AHEAD_BYTES], ['c.png', undefined, true]);
  } finally {
    t.cleanup();
  }
});

test('a picture the chat holds in a record above the limit is not read ahead', async () => {
  let reads = 0;
  const session = { epoch: 0, imageOf: async () => { reads += 1; }, resultImageOf: async () => { reads += 1; } };
  const walk = new SessionWalk({ session, sentPicture: () => undefined });
  for (const kind of ['sent', 'tool']) assert.equal(await walk.load({ kind, key: kind, bytes: 11, label: '' }, { most: 10 }), undefined);
  assert.equal(reads, 0);
  await walk.load({ kind: 'sent', key: 's', bytes: 10, label: '' }, { most: 10 });
  await walk.load({ kind: 'tool', key: 't', bytes: 11, label: '' });
  assert.equal(reads, 2, 'at the limit, and for a step, it is read');
});

test('a step past many dead links takes them out of the list in one pass', { skip: process.platform === 'win32' && 'a link needs rights there' }, async (ctx) => {
  const t = setup();
  try {
    const dir = tempDir('walk-dead-');
    fs.writeFileSync(path.join(dir, '1.png'), bytes('one'));
    for (const n of [2, 3, 4, 5]) fs.symlinkSync(path.join(dir, 'nowhere'), path.join(dir, `${n}.png`));
    fs.writeFileSync(path.join(dir, '6.png'), bytes('six'));
    const view = await openFolder(t, dir, '1.png');
    const forget = ctx.mock.method(t.panels.preview.walk, 'forget');
    const last = await view.step(1);
    assert.deepEqual([last.name, last.note, last.nav.at, last.nav.count], ['6.png', '5.png: not found', 2, 2]);
    assert.deepEqual(forget.mock.calls.map((call) => call.arguments[0].length), [4]);
  } finally {
    t.cleanup();
  }
});

test('a large chat opened at once, which shows its end first, lists and steps through all of it', async (ctx) => {
  const t = setup();
  try {
    const pad = 'x'.repeat(1500);
    const tr = new Transcript();
    for (let i = 0; i < 1500; i += 1) tr.add('user', { message: { role: 'user', content: [{ type: 'text', text: pad }, block(`n${i}`)] } });
    // The older entries wait until the picture was clicked, as on a slow disk.
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const backfill = TranscriptSession.prototype.backfill;
    ctx.mock.method(TranscriptSession.prototype, 'backfill', async function () {
      await gate;
      return backfill.call(this);
    });
    const { chat } = await openChat(t, tr);
    const first = chat.got('transcript.init').find((m) => m.status !== 'loading');
    assert.ok(first.n < 1500, 'the page has the end of the chat only');
    // The second picture from the end of what the page holds.
    chat.send({ v: 1, type: 'transcript.view', epoch: first.epoch, item: first.n - 2, n: 1 });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(viewers(t).length, 0);
    release();
    const view = await viewerOf(t);
    await waitFor(() => view.nav(), 'the whole list');
    assert.deepEqual([view.nav().at, view.nav().count], [1499, 1500]);
    assert.equal(view.shown().url, urlOf(bytes('n1498')));
    assert.equal((await view.step(-1)).url, urlOf(bytes('n1497')));
  } finally {
    t.cleanup();
  }
});

test('presses made while a step is being read are all answered, and a block clicked meanwhile is not overwritten', async () => {
  const t = setup();
  try {
    const dir = tempDir('walk-fast-');
    for (const n of [1, 2, 3, 4, 5]) fs.writeFileSync(path.join(dir, `${n}.png`), bytes(`p${n}`));
    const view = await openFolder(t, dir, '1.png');
    await waitFor(() => ahead(t).length === 1, 'the neighbour');
    const { preview } = t.panels;
    preview.ahead.clear();
    for (let i = 0; i < 3; i += 1) view.panel.send({ type: 'step', by: 1 });
    await waitFor(() => view.shown().name === '4.png' || view.shown().url === urlOf(bytes('p4')), 'three steps on');
    assert.equal(view.nav().at, 4);

    // A slow step, and a block opened before it is read.
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const { walk } = preview;
    const load = walk.load.bind(walk);
    walk.load = async (...args) => {
      await gate;
      return load(...args);
    };
    preview.ahead.clear();
    view.panel.send({ type: 'step', by: -1 });
    preview.showBlock('b', { lang: 'mermaid', source: 'flowchart LR\n  A --> B' }, 'x', walk);
    release();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(view.shown().lang, 'mermaid');
    assert.equal(view.nav(), null);
  } finally {
    t.cleanup();
  }
});

test('a file that is read slowly does not replace what was opened after it', async () => {
  const t = setup();
  try {
    const dir = tempDir('walk-slow-');
    fs.writeFileSync(path.join(dir, 'slow.png'), bytes('slow'));
    const { preview } = t.panels;
    const opening = preview.openFile(path.join(dir, 'slow.png'), [dir]);
    preview.showBlock('b', { lang: 'mermaid', source: 'flowchart LR\n  A --> B' }, 'x');
    assert.equal(await opening, true);
    const view = await viewerOf(t);
    assert.equal(view.shown().lang, 'mermaid');
  } finally {
    t.cleanup();
  }
});
