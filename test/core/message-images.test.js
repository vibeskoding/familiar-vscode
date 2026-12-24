'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { splitImageMentions, segments } = require('../../src/core/message-images');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { RENDER_CAP } = require('../../src/core/transcript-index');
const { Transcript, SESSION } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const b64 = PNG.toString('base64');
const block = (data = b64) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } });

async function sessionOf(t) {
  const dir = tempDir('images-');
  const file = path.join(dir, `${SESSION}.jsonl`);
  fs.writeFileSync(file, t.text_());
  const s = new TranscriptSession({ file, cwd: '/w/repo' });
  await s.refresh();
  return s;
}

test('trailing mention lines of attached files are cut from the text and named by kind; a mention in the middle, a relative or selection mention and quoted paths behave', () => {
  assert.deepEqual(splitImageMentions('look\n@/a/paste-0123456789abcdef.png'), { text: 'look', names: ['/a/paste-0123456789abcdef.png'], files: [] });
  assert.deepEqual(splitImageMentions('\n@/a/x.png'), { text: '', names: ['/a/x.png'], files: [] });
  assert.deepEqual(splitImageMentions('hi\n@"/a b/x.JPG"\n@/c/y.webp'), { text: 'hi', names: ['/a b/x.JPG', '/c/y.webp'], files: [] });
  assert.deepEqual(splitImageMentions('see @/a/x.png here'), { text: 'see @/a/x.png here', names: [], files: [] });
  assert.deepEqual(splitImageMentions('a\n@/a/notes.md'), { text: 'a', names: [], files: ['/a/notes.md'] });
  assert.deepEqual(splitImageMentions('a\n@/a/x.png\n@"C:\\d\\r e.pdf"\n@src/a.js'), { text: 'a\n@src/a.js', names: ['/a/x.png'], files: ['C:\\d\\r e.pdf'] });
  assert.deepEqual(splitImageMentions('a\n@/a/x.js#L3-5'), { text: 'a\n@/a/x.js#L3-5', names: [], files: [] });
  assert.deepEqual(splitImageMentions('a\n@reviewer'), { text: 'a\n@reviewer', names: [], files: [] });
  assert.deepEqual(splitImageMentions('a\n@/a/x.png\nafter'), { text: 'a\n@/a/x.png\nafter', names: [], files: [] });
  assert.deepEqual(splitImageMentions(''), { text: '', names: [], files: [] });
});

test('segments: tokens of pictures the message has become image parts in place; others stay text', () => {
  assert.deepEqual(segments('a [Image #1] b [Image #2]', 2), [{ text: 'a ' }, { image: 1 }, { text: ' b ' }, { image: 2 }]);
  assert.deepEqual(segments('[Image #3] x', 2), [{ text: '[Image #3] x' }]);
  assert.deepEqual(segments('[Image #0]', 1), [{ text: '[Image #0]' }]);
  assert.deepEqual(segments('', 1), []);
});

test('the index keeps a count of pictures and never their bytes: the item list holds no base64, whether the record is small or over the render cap', async () => {
  const t = new Transcript();
  t.add('user', { message: { role: 'user', content: [{ type: 'text', text: 'small [Image #1]' }, block()] } });
  t.add('user', { message: { role: 'user', content: [block('A'.repeat(RENDER_CAP + 10))] } });
  t.user('plain');
  const s = await sessionOf(t);
  const items = (await s.window(0, s.size)).items;
  assert.deepEqual(items.map((i) => [i.k, i.images]), [['user', 1], ['user', 1], ['user', 0]]);
  assert.equal(items[0].text, 'small [Image #1]');
  assert.equal(items[1].text, '', 'an image-only prompt has no text');
  assert.ok(!JSON.stringify(items).includes(b64.slice(0, 40)) && !JSON.stringify(items).includes('AAAAAAAA'), 'no bytes in the items');
});

test('a prompt with an @path image line counts it and drops the line from the text', async () => {
  const t = new Transcript();
  t.user('\n@/home/u/attachments/paste-0123456789abcdef.png');
  const s = await sessionOf(t);
  const [u] = (await s.window(0, 1)).items;
  assert.equal(u.text, '');
  assert.equal(u.images, 1);
});

test('imageOf: inline blocks by number, a big record, the attachment record of an @path line, and every miss answers undefined', async () => {
  const t = new Transcript();
  const two = t.add('user', { message: { role: 'user', content: [{ type: 'text', text: 'two' }, block(), block(Buffer.from('second').toString('base64'))] } });
  t.add('user', { message: { role: 'user', content: [block('QQ'.repeat(RENDER_CAP / 2))] } });
  t.user('x\n@/data/paste-aaaaaaaaaaaaaaaa.png');
  t.add('attachment', { attachment: { type: 'file', filename: '/data/paste-aaaaaaaaaaaaaaaa.png', content: { type: 'image', file: { base64: b64, type: 'image/png' } } } });
  t.text('done');
  t.user('last [Image #1]');
  const s = await sessionOf(t);
  assert.ok(two);
  assert.deepEqual(await s.imageOf(0, 1), { mime: 'image/png', data: b64 });
  assert.equal((await s.imageOf(0, 2)).data, Buffer.from('second').toString('base64'));
  assert.equal((await s.imageOf(0, 3)), undefined, 'no third picture');
  assert.equal((await s.imageOf(1, 1)).data.length, RENDER_CAP, 'a record over the render cap still gives its picture');
  assert.deepEqual(await s.imageOf(2, 1), { mime: 'image/png', data: b64 }, 'from the attachment record');
  assert.equal(await s.imageOf(2, 2), undefined);
  assert.equal(await s.imageOf(4, 1), undefined, 'a prompt after the reply does not borrow the attachment');
  assert.equal(await s.imageOf(3, 1), undefined, 'a reply is not a prompt');
  assert.equal(await s.imageOf(-1, 1), undefined);
  assert.equal(await s.imageOf(99, 1), undefined);
  assert.equal(await s.imageOf(0, 0), undefined);
  assert.equal(await s.imageOf(0, 1.5), undefined);
});

test('imageOf refuses a type the page cannot draw (svg, text) and never reads a path the transcript names', async () => {
  const t = new Transcript();
  t.add('user', { message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/svg+xml', data: 'PHN2Zz4=' } }] } });
  t.user('x\n@/etc/hostname.png');
  const s = await sessionOf(t);
  assert.equal(await s.imageOf(0, 1), undefined);
  assert.equal(await s.imageOf(1, 1), undefined);
});

test('the owner\'s record: blank lines, a paste wrapper, four tokens and four @path lines give one clean line and four pictures; the transcript text is untouched', () => {
  const paths = ['a28c4c6dbc8b66a9', '64a0c6b2c25b6af1', 'b9b9bdde303ecea2', '9fa7a6d9914234e9'].map((h) => `/home/u/.vscode-server/data/User/globalStorage/x.familiar/attachments/paste-${h}.png`);
  const record = `\n\n\n<pasted_content id="ac2e">\n[Image #1] [Image #2] [Image #3] [Image #4] ini ui/ux terkait sticky user chat dan tabel\n${paths.map((p) => `@${p}`).join('\n')}\n</pasted_content id="ac2e">`;
  const split = splitImageMentions(record);
  assert.equal(split.text, '[Image #1] [Image #2] [Image #3] [Image #4] ini ui/ux terkait sticky user chat dan tabel');
  assert.deepEqual(split.names, paths);
  assert.equal(splitImageMentions(split.text).text, split.text, 'idempotent');
  assert.ok(record.includes('<pasted_content'), 'the input is a plain string: nothing was changed in it');
  assert.deepEqual(splitImageMentions('\n\n  indented\n\n'), { text: '  indented', names: [], files: [] }, 'blank lines go, indentation stays');
  assert.deepEqual(splitImageMentions('<pasted_content id="x">\nbody\n</pasted_content id="x">'), { text: 'body', names: [], files: [] });
  assert.deepEqual(splitImageMentions('keep <b>this</b>\n<div>'), { text: 'keep <b>this</b>\n<div>', names: [], files: [] }, 'only the paste wrapper is cut');
});
