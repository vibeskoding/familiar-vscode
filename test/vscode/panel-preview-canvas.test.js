'use strict';
// Referenced draw.io and Excalidraw files in the preview tab: what opens with which source, and that no link into a share is followed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { setup } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { cleanup, tempDir } = require('../core/helpers');
const drawio = require('../webview/renderers/drawio/sample');
const { SCENE } = require('../webview/renderers/excalidraw/sample');

const VIEW_TYPE = 'familiar.preview';
test.after(cleanup);

const write = (name, data) => {
  const file = path.join(tempDir('test-canvas-file-'), name);
  fs.writeFileSync(file, data);
  return fs.realpathSync(file);
};
const attribute = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const svgExport = (file) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" content="${attribute(file)}"></svg>`;
const chunk = (type, data) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, data, Buffer.alloc(4)]);
};
const pngExport = (file) => Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('zTXt', Buffer.concat([Buffer.from('mxfile\0\0'), zlib.deflateSync(Buffer.from(encodeURIComponent(file)))])),
  chunk('IEND', Buffer.alloc(0)),
]);

const tabs = (t) => t.all.filter((p) => p.viewType === VIEW_TYPE && !p.disposed);

/** Open `file` in the preview tab and give back what the page was told. */
async function shown(t, file) {
  const [tab] = tabs(t);
  const count = tab ? tab.webview.posted.length : 0;
  assert.equal(await t.panels.preview.openFile(file), true, file);
  const [panel] = tabs(t);
  if (!tab) panel.send({ type: 'ready' });
  const content = () => panel.webview.posted.slice(count).find((m) => m.type === 'show');
  await waitFor(content, 'the content');
  return content();
}

test('.drawio and .excalidraw files are shown with their text', async () => {
  const t = setup();
  try {
    await t.open(1);
    const diagram = await shown(t, write('a.drawio', drawio.PAGES));
    assert.deepEqual([diagram.source, diagram.name], [drawio.PAGES, 'a.drawio']);
    const scene = await shown(t, write('b.excalidraw', SCENE));
    assert.equal(scene.source, SCENE);
  } finally {
    t.cleanup();
  }
});

test('an export is drawn as draw.io when it has several pages or nothing else shows it', async () => {
  const t = setup();
  try {
    await t.open(1);
    const svg = svgExport(drawio.PAGES);
    const many = await shown(t, write('m.drawio.svg', svg));
    assert.deepEqual([many.lang, many.source], ['drawio', svg]);
    const png = await shown(t, write('m.drawio.png', pngExport(drawio.PAGES)));
    assert.equal(png.lang, 'drawio');
    assert.match(png.source, /^data:image\/png;base64,/);
    // A one-page SVG is a picture already: the picture format draws draw.io's own rendering.
    const one = await shown(t, write('o.drawio.svg', svgExport(drawio.PLAIN)));
    assert.equal(one.lang, '');
    // A one-page PNG is a picture already: it is shown as one.
    const flat = await shown(t, write('o.drawio.png', pngExport(drawio.PLAIN)));
    assert.deepEqual([flat.lang, flat.url.slice(0, 22)], ['', 'data:image/png;base64,']);
    assert.equal(await t.panels.preview.openFile(write('plain.drawio.png', 'not\0a png')), false);
  } finally {
    t.cleanup();
  }
});

test('a link that leads to a network share is never followed: not on open, restore or reload', { skip: process.platform === 'win32' }, async () => {
  const t = setup();
  try {
    await t.open(1);
    const link = path.join(tempDir('test-canvas-link-'), 'a.drawio');
    fs.symlinkSync('//host.invalid/share/a.drawio', link);
    assert.equal(await t.panels.preview.openFile(link), false);
    const panel = t.fake.vscode.window.createWebviewPanel(VIEW_TYPE, 'x', {}, {});
    await t.fake.state.serializers.get(VIEW_TYPE).deserializeWebviewPanel(panel, { file: link });
    assert.equal(panel.disposed, true);

    const file = write('live.drawio', drawio.PLAIN);
    await shown(t, file);
    const [tab] = tabs(t);
    fs.unlinkSync(file);
    fs.symlinkSync('//host.invalid/share/a.drawio', file);
    await waitFor(() => tab.webview.posted.at(-1).type === 'gone', 'the file is said to be gone');
  } finally {
    t.cleanup();
  }
});
