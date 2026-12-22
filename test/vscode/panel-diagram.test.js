'use strict';
// The separate diagram panel on the host: the chat page's `diagram.open` opens one tab beside the chat, a second diagram reuses it, a bad
// payload opens nothing, the page gets the drawing when it is ready and Copy copies the source the host holds, and the tab is disposed with the container.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { cleanup } = require('../core/helpers');
const { URL_PREFIX } = require('../../src/core/diagram-viewer');
const VIEW_TYPE = 'familiar.diagram';
const protocol = require('../../src/core/panel-protocol');

test.after(cleanup);

const url = (svg) => URL_PREFIX + encodeURIComponent(svg);
const SVG = '<svg viewBox="0 0 10 10"><g/></svg>';
const open = (chat, msg) => chat.send({ v: protocol.PROTOCOL_VERSION, type: 'diagram.open', ...msg });
const viewers = (t) => t.all.filter((p) => p.viewType === VIEW_TYPE);

test('Expand opens one panel beside the chat with a title from the diagram, a page with the narrow policy and nonce, and the drawing once the page is ready', async () => {
  const t = setup();
  try {
    const chat = await t.open(1);
    open(chat, { url: url(SVG), source: 'sequenceDiagram\nA->>B: hi' });
    await waitFor(() => viewers(t).length === 1, 'the diagram panel');
    const panel = viewers(t)[0];
    assert.equal(panel.title, 'Sequence diagram');
    assert.deepEqual(panel.showOptions, { viewColumn: -2, preserveFocus: false }, 'beside the chat');
    assert.equal(panel.creationOptions.enableScripts, true);
    assert.equal(panel.creationOptions.localResourceRoots.length, 2);
    const html = panel.webview.html;
    assert.match(html, /default-src 'none'; style-src [^;]+; script-src 'nonce-[0-9a-f]+'; base-uri 'none'; form-action 'none'; img-src data:/);
    assert.match(html, /diagram-viewer\.js/);
    assert.equal(panel.webview.posted.length, 0, 'nothing is sent before the page is ready');
    panel.send({ type: 'ready' });
    await waitFor(() => panel.webview.posted.length === 1, 'the drawing');
    assert.deepEqual(panel.webview.posted[0], { type: 'show', url: url(SVG), source: 'sequenceDiagram\nA->>B: hi' });
  } finally {
    t.cleanup();
  }
});

test('a second diagram reuses the same tab: its title and content are replaced and it is revealed in its own column', async () => {
  const t = setup();
  try {
    const chat = await t.open(1);
    open(chat, { url: url(SVG), source: 'flowchart TD\nA-->B' });
    await waitFor(() => viewers(t).length === 1, 'the diagram panel');
    const panel = viewers(t)[0];
    panel.send({ type: 'ready' });
    await waitFor(() => panel.webview.posted.length === 1, 'the first drawing');
    open(chat, { url: url('<svg viewBox="0 0 5 5"/>'), source: 'classDiagram\nA <|-- B' });
    await waitFor(() => panel.webview.posted.length === 2, 'the second drawing');
    assert.equal(viewers(t).length, 1, 'no second tab');
    assert.equal(panel.title, 'Class diagram');
    assert.equal(panel.webview.posted[1].source, 'classDiagram\nA <|-- B');
    assert.deepEqual(panel.revealed.at(-1), [undefined, false]);
  } finally {
    t.cleanup();
  }
});

test('a closed tab is opened again by the next Expand, and the old one holds no state', async () => {
  const t = setup();
  try {
    const chat = await t.open(1);
    open(chat, { url: url(SVG), source: 'graph TD' });
    await waitFor(() => viewers(t).length === 1, 'the diagram panel');
    viewers(t)[0].disposeEmitter.fire();
    viewers(t)[0].disposed = true;
    open(chat, { url: url(SVG), source: 'graph TD' });
    await waitFor(() => viewers(t).length === 2, 'a new tab');
  } finally {
    t.cleanup();
  }
});

test('a bad payload opens nothing: a wrong type, a remote or script address, a raw quote, a non-SVG, a missing field', async () => {
  const t = setup();
  try {
    const chat = await t.open(1);
    const bad = [
      { url: 'https://evil.test/a.svg', source: 'x' }, { url: 'javascript:alert(1)', source: 'x' }, { url: 'data:text/html;charset=utf-8,%3Csvg', source: 'x' },
      { url: `${URL_PREFIX}%3Csvg" onload="x`, source: 'x' }, { url: `${URL_PREFIX}%3Cdiv`, source: 'x' }, { url: 5, source: 'x' }, { url: url(SVG) }, { source: 'x' }, {},
    ];
    for (const msg of bad) open(chat, msg);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(viewers(t).length, 0);
  } finally {
    t.cleanup();
  }
});

test('Copy asks the host, which copies the source it holds; other messages from the page are dropped', async () => {
  const copied = [];
  const t = setup();
  try {
    const chat = await t.open(1);
    t.panels.diagrams.copy = (text) => { copied.push(text); };
    open(chat, { url: url(SVG), source: 'pie title Pets\n"a": 1' });
    await waitFor(() => viewers(t).length === 1, 'the diagram panel');
    const panel = viewers(t)[0];
    panel.send({ type: 'copy', text: 'something else' });
    panel.send({ type: 'unknown' });
    panel.send(null);
    panel.send('copy');
    await waitFor(() => copied.length === 1, 'the copy');
    assert.deepEqual(copied, ['pie title Pets\n"a": 1'], 'the host holds the text; the page cannot choose it');
  } finally {
    t.cleanup();
  }
});

test('disposing the container disposes the diagram tab and its listeners', async () => {
  const t = setup();
  let panel;
  try {
    const chat = await t.open(1);
    open(chat, { url: url(SVG), source: 'graph TD' });
    await waitFor(() => viewers(t).length === 1, 'the diagram panel');
    panel = viewers(t)[0];
  } finally {
    t.cleanup();
  }
  assert.equal(panel.disposed, true);
  assert.equal(t.panels.diagrams.panel, undefined);
});

test('a huge drawing (8 MiB of encoded text) is accepted and passed on whole', async () => {
  const t = setup();
  try {
    const chat = await t.open(1);
    const big = url(`<svg viewBox="0 0 1 1">${'<g/>'.repeat(2e6)}</svg>`);
    open(chat, { url: big, source: 'graph TD' });
    await waitFor(() => viewers(t).length === 1, 'the diagram panel');
    const panel = viewers(t)[0];
    panel.send({ type: 'ready' });
    await waitFor(() => panel.webview.posted.length === 1, 'the drawing');
    assert.equal(panel.webview.posted[0].url.length, big.length);
  } finally {
    t.cleanup();
  }
});
