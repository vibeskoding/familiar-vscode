'use strict';
// The preview panel on the host: the chat page's `preview.open` and `preview.update`, a file link that a format draws, the watch of a file
// on show, the restored tab, and what never opens (source-only, binary, unclaimed).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { cleanup, tempDir } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');

const VIEW_TYPE = 'familiar.preview';
test.after(cleanup);

const send = (chat, type, body) => chat.send({ v: protocol.PROTOCOL_VERSION, type, ...body });
const previews = (t) => t.all.filter((p) => p.viewType === VIEW_TYPE);
const pause = () => new Promise((r) => setTimeout(r, 150));
const FLOW = 'flowchart TD\nA-->B';
const block = (source = FLOW, over = {}) => ({ key: 'diagram:3:0', lang: 'mermaid', source, ...over });

async function opened(t, chat, body = block()) {
  send(chat, 'preview.open', body);
  await waitFor(() => previews(t).length === 1, 'the preview panel');
  const panel = previews(t)[0];
  panel.send({ type: 'ready' });
  await waitFor(() => panel.webview.posted.length === 1, 'the content');
  return panel;
}

const write = (name, text) => {
  const file = path.join(tempDir('test-preview-'), name);
  fs.writeFileSync(file, text);
  return fs.realpathSync(file);
};

test('a block opens one tab beside the chat with the chat page\'s policy, nonce scripts and the content once the page is ready', async () => {
  const t = setup();
  try {
    const chat = await t.open(1);
    const panel = await opened(t, chat);
    assert.equal(panel.title, 'Flowchart');
    assert.deepEqual(panel.showOptions, { viewColumn: -2, preserveFocus: false });
    assert.equal(panel.creationOptions.localResourceRoots.length, 2);
    const html = panel.webview.html;
    assert.match(html, /default-src 'none'; style-src [^;]+; script-src 'nonce-[0-9a-f]+'; base-uri 'none'; form-action 'none'; img-src data:"/);
    assert.match(html, /preview\.js/);
    assert.match(html, /renderers\.css/);
    const { type, lang, source, file } = panel.webview.posted[0];
    assert.deepEqual({ type, lang, source, file }, { type: 'show', lang: 'mermaid', source: FLOW, file: undefined });
  } finally {
    t.cleanup();
  }
});

test('the same tab is reused; a changed source follows only the block on show', async () => {
  const t = setup();
  try {
    const chat = await t.open(1);
    const panel = await opened(t, chat);
    send(chat, 'preview.update', { key: 'diagram:9:0', source: 'graph TD; X' });
    send(chat, 'preview.update', { key: 'diagram:3:0', source: 'graph TD; Y' });
    await waitFor(() => panel.webview.posted.length === 2, 'the update');
    assert.equal(panel.webview.posted[1].source, 'graph TD; Y');
    send(chat, 'preview.open', block('sequenceDiagram\nA->>B: x', { key: 'diagram:4:0' }));
    await waitFor(() => panel.webview.posted.length === 3, 'the second block');
    assert.equal(previews(t).length, 1);
    assert.equal(panel.title, 'Sequence diagram');
  } finally {
    t.cleanup();
  }
});

test('source-only and unknown languages open nothing', async () => {
  const t = setup();
  try {
    const chat = await t.open(1);
    for (const lang of ['js', 'python', 'bash', 'go', 'text', '', 'nothing']) send(chat, 'preview.open', block('<svg><script>x()</script></svg>', { lang }));
    await pause();
    assert.equal(previews(t).length, 0);
  } finally {
    t.cleanup();
  }
});

test('an HTML block and an .html file open in the preview tab, whose policy is not widened for them', async () => {
  const t = setup();
  try {
    const chat = await t.open(1);
    send(chat, 'preview.open', block('<p style="color: red">x</p>', { lang: 'html' }));
    await waitFor(() => previews(t).length === 1, 'the tab');
    const [panel] = previews(t);
    assert.match(panel.webview.html, /default-src 'none'; style-src [^;]+; script-src 'nonce-[0-9a-f]+'; base-uri 'none'; form-action 'none'; img-src data:"/);
    assert.doesNotMatch(panel.webview.html, /unsafe-inline|frame-src/);
    const file = write('page.html', '<!doctype html><p>x</p>');
    assert.equal(await t.panels.preview.openFile(file), true);
    panel.send({ type: 'ready' });
    await waitFor(() => panel.webview.posted.length > 0, 'the file');
    assert.deepEqual([panel.title, panel.webview.posted.at(-1).source], ['page.html', '<!doctype html><p>x</p>']);
  } finally {
    t.cleanup();
  }
});

test('Open in editor on a code block of a drawn notebook opens its text with the editor language; anything that is not a text is dropped', async () => {
  const opened = [];
  const t = setup();
  try {
    await t.open(1);
    t.panels.preview.openCode = async (text, language) => { opened.push([text, language]); };
    assert.equal(await t.panels.preview.openFile(write('a.mmd', FLOW)), true);
    const panel = previews(t)[0];
    for (const msg of [{ type: 'code.open', text: 7 }, { type: 'code.open' }, { type: 'code.open', text: 'const a = 1;', language: 'js' }, { type: 'code.open', text: 'plain' }]) panel.send(msg);
    await waitFor(() => opened.length === 2, 'the two documents');
    assert.deepEqual(opened, [['const a = 1;', 'javascript'], ['plain', '']]);
  } finally {
    t.cleanup();
  }
});

test('Copy and Open in editor use what the host holds; other messages are dropped', async () => {
  const copied = [];
  const edited = [];
  const t = setup();
  try {
    await t.open(1);
    t.panels.preview.copy = (text) => { copied.push(text); };
    t.panels.preview.openEditor = (file) => { edited.push(file); };
    const file = write('a.mmd', FLOW);
    assert.equal(await t.panels.preview.openFile(file), true);
    const panel = previews(t)[0];
    for (const msg of [null, 'copy', { type: 'nope' }, { type: 'copy', text: 'other' }, { type: 'edit', file: '/etc/passwd' }]) panel.send(msg);
    await waitFor(() => copied.length === 1 && edited.length === 1, 'copy and edit');
    assert.deepEqual(copied, [FLOW]);
    assert.deepEqual(edited, [file]);
    panel.send({ type: 'ready' });
    t.panels.preview.copy = () => { throw new Error('refused'); };
    panel.send({ type: 'copy' });
    await waitFor(() => panel.webview.posted.some((m) => m.type === 'clipped' && !m.ok), 'the failure answer');
    // A Copy button inside a drawn notebook sends its own text; anything that is not a text is dropped.
    t.panels.preview.copy = (text) => { copied.push(text); };
    for (const msg of [{ type: 'clip', text: 7 }, { type: 'clip' }, { type: 'clip', text: 'from a cell' }]) panel.send(msg);
    await waitFor(() => copied.includes('from a cell'), 'the text of the cell');
    assert.deepEqual(copied, [FLOW, 'from a cell']);
    assert.match(panel.webview.html, /media\/panel\/transcript\.css/, 'the cells of a notebook are styled as in the chat');
  } finally {
    t.cleanup();
  }
});

test('a file a format draws opens in the tab; source-only, binary, unclaimed, missing and folders do not', async () => {
  const t = setup();
  try {
    await t.open(1);
    const { preview } = t.panels;
    const no = [write('a.py', 'graph TD'), write('a.txt', FLOW), write('a.mmd', 'graph TD\u0000'), write('a.md', '# x'), path.join(tempDir('test-preview-'), 'gone.mmd'), tempDir('test-preview-')];
    for (const file of no) assert.equal(await preview.openFile(file), false, file);
    assert.equal(previews(t).length, 0);
    const file = write('图 é.mmd', `﻿${FLOW}`);
    assert.equal(await preview.openFile(file), true);
    const panel = previews(t)[0];
    panel.send({ type: 'ready' });
    await waitFor(() => panel.webview.posted.length === 1, 'the file');
    assert.equal(panel.title, '图 é.mmd');
    assert.equal(panel.webview.posted[0].source, FLOW, 'without the byte order mark');
    assert.equal(panel.webview.posted[0].file, file);
  } finally {
    t.cleanup();
  }
});

test('a click on a path opens every file in the editor, drawn types too: the preview tab opens only from a block or the editor title', async () => {
  const edited = [];
  const t = setup();
  try {
    const chat = await t.open(1);
    t.panels.transcripts.open.file = async (file, line) => { edited.push([path.basename(file), line]); };
    const diagram = write('d.mmd', FLOW);
    send(chat, 'file.open', { path: diagram });
    send(chat, 'file.open', { path: diagram, line: 2 });
    for (const [name, text] of [['e.drawio', '<mxfile/>'], ['t.csv', 'a,b'], ['j.json', '{}'], ['i.svg', '<svg/>'], ['s.py', 'x = 1']]) send(chat, 'file.open', { path: write(name, text) });
    await waitFor(() => edited.length === 7, 'the editor');
    assert.deepEqual(edited.map(([name]) => name).sort(), ['d.mmd', 'd.mmd', 'e.drawio', 'i.svg', 'j.json', 's.py', 't.csv']);
    assert.equal(previews(t).length, 0, 'no preview tab from a click');
    await t.panels.openDrawingPreview({ scheme: 'file', fsPath: write('o.drawio', '<mxfile/>') });
    assert.equal(previews(t).length, 1, 'the editor title opens it');
  } finally {
    t.cleanup();
  }
});

test('the preview follows its file through a write and an atomic replace, says when it is gone, and stops watching when closed', async () => {
  const t = setup();
  try {
    await t.open(1);
    const file = write('live.mmd', FLOW);
    await t.panels.preview.openFile(file);
    const panel = previews(t)[0];
    panel.send({ type: 'ready' });
    await waitFor(() => panel.webview.posted.length === 1, 'the first content');
    fs.writeFileSync(file, 'graph TD; B');
    await waitFor(() => panel.webview.posted.at(-1).source === 'graph TD; B', 'the write');
    fs.writeFileSync(`${file}.tmp`, 'graph TD; C');
    fs.renameSync(`${file}.tmp`, file);
    await waitFor(() => panel.webview.posted.at(-1).source === 'graph TD; C', 'the replace');
    fs.unlinkSync(file);
    await waitFor(() => panel.webview.posted.at(-1).type === 'gone', 'the removal');
    panel.dispose();
    assert.equal(t.panels.preview.watcher, undefined);
    assert.equal(t.panels.preview.panel, undefined);
  } finally {
    t.cleanup();
  }
});

test('a restored tab reads its file again or keeps its block; bad state closes it', async () => {
  const t = setup();
  try {
    await t.open(1);
    const serializer = t.fake.state.serializers.get(VIEW_TYPE);
    const tab = () => t.fake.vscode.window.createWebviewPanel(VIEW_TYPE, 'x', {}, {});
    for (const bad of [undefined, { file: 'relative.mmd' }, { file: write('a.py', 'x = 1') }, { lang: 'python', source: 'x = 1', title: 't' }]) {
      const panel = tab();
      await serializer.deserializeWebviewPanel(panel, bad);
      assert.equal(panel.disposed, true, JSON.stringify(bad));
    }
    const panel = tab();
    await serializer.deserializeWebviewPanel(panel, { file: write('r.mmd', FLOW) });
    assert.equal(panel.disposed, false);
    assert.match(panel.webview.html, /preview\.js/);
    panel.send({ type: 'ready' });
    await waitFor(() => panel.webview.posted.length === 1, 'the restored content');
    assert.equal(panel.webview.posted[0].source, FLOW);
  } finally {
    t.cleanup();
  }
});

test('disposing the container closes the tab; a huge block is passed on whole', async () => {
  const t = setup();
  let panel;
  try {
    const chat = await t.open(1);
    const big = `flowchart TD\n${'%% x\n'.repeat(2e6)}A-->B`;
    panel = await opened(t, chat, block(big));
    assert.equal(panel.webview.posted[0].source.length, big.length);
  } finally {
    t.cleanup();
  }
  assert.equal(panel.disposed, true);
});
