'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../../../core/transcript-fixture');
const { tempDir, cleanup } = require('../../../core/helpers');
const { TranscriptSession } = require('../../../../src/core/transcript-session');
const { PanelMedia } = require('../../../../src/vscode/panel-media');
const protocol = require('../../../../src/core/panel-protocol');

test.after(() => cleanup());

const image = (data, type = 'image/png') => ({ type: 'image', source: { type: 'base64', media_type: type, data } });
const SMALL = 'QUJD';
/** A picture whose record is over the render cap. */
const LARGE = 'A'.repeat(2 * 1048576);

async function session(build) {
  const t = new Transcript();
  t.user('go');
  build(t);
  const dir = tempDir('tool-pics-');
  const file = path.join(dir, 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const s = new TranscriptSession({ file, cwd: dir });
  await s.refresh();
  return { s, dir };
}

const toolRows = async (s) => (await s.window(0, s.size)).items.filter((i) => i.k === 'tools').flatMap((i) => i.rows.map((r) => ({ ...r, item: i.i })));
const call = (t, content, extra) => {
  const use = t.tool('Read', { file_path: '/x/shot.png' });
  t.result(use.id, content, extra ? { extra } : {});
};

test('a tool result with pictures: the row counts them, never carries bytes, and each is read on demand', async () => {
  const { s } = await session((t) => call(t, [{ type: 'text', text: 'shot' }, image(SMALL), image('REVG', 'image/jpeg'), image('R0hJ', 'image/svg+xml')]));
  const [row] = await toolRows(s);
  assert.equal(row.pics, 2, 'only the types the page draws are counted');
  assert.doesNotMatch(JSON.stringify(row), /QUJD|REVG/);
  assert.deepEqual(await s.resultImageOf(row.item, row.ri, 1), { mime: 'image/png', data: SMALL });
  assert.deepEqual(await s.resultImageOf(row.item, row.ri, 2), { mime: 'image/jpeg', data: 'REVG' });
  assert.equal(await s.resultImageOf(row.item, row.ri, 3), undefined);
  assert.equal(await s.resultImageOf(row.item, 99, 1), undefined);
  assert.equal(await s.resultImageOf(0, 0, 1), undefined, 'not a tools entry');
  assert.equal(await s.resultImageCount(row.item, row.ri), 2);
});

test('a result record over the render cap that holds a picture is a row with the picture, not a large item', async () => {
  const { s } = await session((t) => call(t, [image(LARGE)], { toolUseResult: { type: 'image', file: { base64: LARGE, type: 'image/png' } } }));
  const [row] = await toolRows(s);
  assert.equal(row.state, 'done');
  assert.equal(row.big, undefined);
  assert.equal(row.pics, 1);
  assert.equal((await s.resultImageOf(row.item, row.ri, 1)).data.length, LARGE.length);
});

test('broken or unsupported picture blocks are not counted', async () => {
  const { s } = await session((t) => call(t, [{ type: 'image' }, { type: 'image', source: { type: 'url', url: 'https://e.test/a.png' } }, image(undefined)]));
  const [row] = await toolRows(s);
  assert.equal(await s.resultImageOf(row.item, row.ri, 1), undefined);
});

test('panel-media: numbers in, bytes or a verdict out; a reply image outside the folder asks first, remote and unnamed keys give nothing', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpcOwAAAABJRU5ErkJggg==', 'base64');
  const outside = path.join(tempDir('outside-'), 'o.png');
  fs.writeFileSync(outside, png);
  // Forward slashes in the reply: in Markdown a backslash before a dot is an escape, on Windows too.
  const written = outside.split(path.sep).join('/');
  const reply = `![in](in.png) ![out](${written}) ![web](https://e.test/a.png)`;
  const { s, dir } = await session((t) => t.text(reply));
  fs.writeFileSync(path.join(dir, 'in.png'), png);
  const posted = [];
  const handlers = {};
  const router = { on: (type, fn) => { handlers[type] = fn; return router; } };
  new PanelMedia({ current: () => ({ session: s }), post: (_e, m) => posted.push(m), placeOf: () => ({ cwd: dir, home: path.dirname(dir) }) }).register(router);
  const entry = { state: { cwd: dir } };
  const item = s.size - 1;
  const { refKey } = require('../../../../src/core/image-ref');
  const ask = async (href, extra = {}) => {
    posted.length = 0;
    const parsed = protocol.parseInbound({ v: 1, type: 'render.replyImage', epoch: s.epoch, item, key: refKey(href), ...extra });
    assert.ok(parsed.ok);
    await handlers['render.replyImage'](entry, parsed.msg);
    return posted[0];
  };
  assert.equal((await ask('in.png')).state, 'shown');
  // A current folder above the job's (`cd ..`) shows nothing more without a click.
  new PanelMedia({ current: () => ({ session: s }), post: (_e, m) => posted.push(m), placeOf: () => ({ cwd: path.dirname(dir), home: path.dirname(dir) }) }).register(router);
  assert.equal((await ask(written)).state, 'ask');
  assert.equal((await ask('in.png')).state, 'shown');
  new PanelMedia({ current: () => ({ session: s }), post: (_e, m) => posted.push(m), placeOf: () => ({ cwd: dir, home: path.dirname(dir) }) }).register(router);
  const asked = await ask(written);
  assert.equal(asked.state, 'ask');
  assert.equal(asked.data, undefined);
  assert.equal(asked.name, fs.realpathSync(outside));
  assert.equal((await ask(outside, { open: true })).state, 'shown');
  assert.equal((await ask('https://e.test/a.png', { open: true })).state, 'none');
  assert.equal((await ask('/etc/passwd', { open: true })).state, 'none', 'a key that is not in the reply names nothing');
  assert.equal(protocol.parseInbound({ v: 1, type: 'render.replyImage', epoch: 0, item: 0, key: 'x'.repeat(17) }).ok, false);
});
