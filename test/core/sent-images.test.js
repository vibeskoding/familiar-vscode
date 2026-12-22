'use strict';
// Pictures of sent messages whose bytes are not in the transcript (a message taken mid-turn, a prompt the CLI read no file for, joined records).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { splitImageMentions } = require('../../src/core/message-images');
const { TranscriptSession } = require('../../src/core/transcript-session');
const sentImage = require('../../src/core/sent-image');
const refs = require('../../src/core/attachment-refs');
const { Transcript, SESSION } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const b64 = PNG.toString('base64');
const PICTURE = { mime: 'image/png', data: b64 };
const own = (hex) => `/h/x/vibeskoding.familiar/attachments/paste-${hex.repeat(16)}.png`;

test('a joined record: each message keeps its own pictures, its tokens are counted on, and no own mention line stays in the text', () => {
  const joined = ['one [Image #1]', `@${own('a')}`, 'two [Image #1]', `@${own('b')}`, 'three [Image #1] [Image #2]', `@${own('c')}`, `@${own('d')}`].join('\n');
  const split = splitImageMentions(joined);
  assert.deepEqual(split.names, [own('a'), own('b'), own('c'), own('d')]);
  assert.equal(split.text, 'one [Image #1]\ntwo [Image #2]\nthree [Image #3] [Image #4]');
  assert.deepEqual(splitImageMentions(split.text), { text: split.text, names: [], files: [] }, 'splitting the result again changes nothing');
});

test('a joined record: a dropped file and a long paste wrapper; a mention of another file in the middle stays', () => {
  const drop = '/h/attachments/drop-0123456789abcdef/my shot.png';
  const split = splitImageMentions(`a [Image #1]\n@"${drop}"\nsee\n@/w/repo/x.png\nb\n<pasted_content id="1">\nc [Image #1]\n@${own('e')}\n</pasted_content id="1">`);
  assert.deepEqual(split.names, [drop, own('e')]);
  assert.ok(split.text.includes('@/w/repo/x.png'), 'not one of Familiar\'s files: the reader wrote it');
  assert.ok(split.text.includes('c [Image #2]'));
});

async function sessionOf(t) {
  const file = path.join(tempDir('sent-'), `${SESSION}.jsonl`);
  fs.writeFileSync(file, t.text_());
  const s = new TranscriptSession({ file, cwd: '/w/repo' });
  await s.refresh();
  return s;
}

test('imageOf: a mid-turn message and a prompt with no attachment record take the picture from the reader of its @path, only then', async () => {
  const t = new Transcript();
  t.user('go');
  t.midTurn(`look [Image #1]\n@${own('a')}`);
  t.text('ok');
  t.user(`again [Image #1]\n@${own('b')}`);
  t.user([`[Image #1]`, `@${own('c')}`, `[Image #1]`, `@${own('d')}`].join('\n'));
  t.add('user', { message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: b64 } }] } });
  const s = await sessionOf(t);
  const asked = [];
  const reader = async (name) => { asked.push(name); return { mime: 'image/png', data: name }; };
  const items = (await s.window(0, s.size)).items;
  assert.deepEqual(items.filter((i) => i.k === 'user').map((i) => i.images), [0, 1, 1, 2, 1]);
  const at = (images) => items.findIndex((i) => i.k === 'user' && i.text.startsWith(images));
  assert.deepEqual(await s.imageOf(1, 1, reader), { mime: 'image/png', data: own('a') });
  assert.equal((await s.imageOf(at('again'), 1, reader)).data, own('b'));
  assert.equal((await s.imageOf(at('[Image #1]\n[Image #2]'), 2, reader)).data, own('d'), 'the second message of a joined record');
  asked.length = 0;
  assert.deepEqual(await s.imageOf(s.size - 1, 1, reader), PICTURE, 'an image block of the record wins');
  assert.equal(await s.imageOf(1, 2, reader), undefined, 'no second picture');
  assert.deepEqual(asked, []);
  assert.equal(await s.imageOf(1, 1), undefined, 'with no reader the transcript alone is used');
});

function places() {
  const root = fs.realpathSync(tempDir('roots-'));
  const at = (...parts) => path.join(root, ...parts);
  for (const dir of ['home', 'home/storage/attachments', 'home/repo', 'home/other']) fs.mkdirSync(at(dir), { recursive: true });
  const put = (rel, bytes = PNG) => { fs.writeFileSync(at(rel), bytes); return at(rel); };
  const where = { asked: false, own: at('home/storage/attachments'), current: at('home/repo'), job: at('home/repo'), home: at('home'), trusted: [at('home/repo'), at('home')] };
  return { at, put, where };
}
const read = (file, where) => sentImage.read([{ abs: file }], where);

test('reading an @path picture: own folder and session folder without a click; anywhere else only on a click', async () => {
  const { put, where } = places();
  assert.deepEqual(await read(put('home/storage/attachments/paste-aaaaaaaaaaaaaaaa.png'), where), PICTURE);
  assert.deepEqual(await read(put('home/repo/in.png'), where), PICTURE);
  const outside = put('home/other/out.png');
  assert.equal(await read(outside, where), undefined, 'outside: not for a thumbnail');
  assert.deepEqual(await read(outside, { ...where, asked: true }), PICTURE, 'a click reads it, as a clicked path link does');
  assert.equal(await read(put('home/x.png'), { ...where, current: where.home, job: where.home }), undefined, 'the home folder never counts as a session folder');
});

test('reading an @path picture: a link out of the folder, a file that is no picture, a missing file and a refused path give nothing', async () => {
  const { at, put, where } = places();
  const secret = put('home/other/secret.png');
  fs.symlinkSync(secret, at('home/storage/attachments/link.png'));
  assert.equal(await read(at('home/storage/attachments/link.png'), where), undefined, 'the real place decides');
  assert.equal(await read(put('home/storage/attachments/key.png', Buffer.from('PRIVATE KEY material')), { ...where, asked: true }), undefined);
  assert.equal(await read(at('home/storage/attachments/gone.png'), where), undefined);
  assert.equal(await sentImage.read([{ refused: true }], { ...where, asked: true }), undefined);
});

test('referencedBy and sessionFiles: a name is found across a chunk boundary; no projects folder means nothing is known', async () => {
  const dir = tempDir('refs-');
  assert.equal(await refs.sessionFiles(dir), undefined);
  assert.equal(await refs.sessionFiles(undefined), undefined);
  fs.mkdirSync(path.join(dir, 'projects', '-w'), { recursive: true });
  const name = 'paste-0123456789abcdef.png';
  fs.writeFileSync(path.join(dir, 'projects', '-w', 's1.jsonl'), `${'x'.repeat(65536 - 7)}${name}\n`);
  const sessions = await refs.sessionFiles(dir);
  assert.deepEqual([...sessions.keys()], ['s1']);
  assert.deepEqual([...await refs.referencedBy(sessions, [name, 'drop-0123456789abcdef'])], [[name, 's1']]);
});

test('a message taken up again: words without @path lines, pictures with their tokens, other own files, and a paste keeps foreign paths as text', () => {
  const reuse = require('../../src/core/reuse-message');
  const doc = '/h/attachments/drop-0123456789abcdef/a.pdf';
  const raw = `see [Image #1]\n@${own('a')}\n@${doc}`;
  assert.deepEqual(reuse.parse(raw), { text: 'see [Image #1]', files: [{ kind: 'image', path: own('a'), token: 1, name: `paste-${'a'.repeat(16)}.png` }, { kind: 'file', path: doc, name: 'a.pdf' }] });
  assert.equal(reuse.parse(`x [Image #7]\n@${own('a')}`).text, 'x [Image #1]', "a terminal's own number");
  assert.deepEqual(reuse.parse('[Image #1] x', { blocks: 1 }).files, [{ kind: 'image', block: 1, token: 1, name: 'image 1' }]);
  const pasted = reuse.parse(`t [Image #1]\n@${own('a')}\n@/elsewhere/key.png`, { ownOnly: true });
  assert.ok(pasted.text.includes('@/elsewhere/key.png'), 'the user sees what they pasted');
  assert.equal(pasted.files.length, 1);
  assert.deepEqual(reuse.parse('no files at all'), { text: 'no files at all', files: [] });
});

test('a paste takes only a file that really lies in the attachment folder: not across a drive, not through a link, none without a folder', async () => {
  const reuse = require('../../src/core/reuse-message');
  const win = require('path').win32;
  assert.equal(reuse.contains('C:\\u\\attachments', 'C:\\u\\attachments\\a.png', win), true);
  assert.equal(reuse.contains('C:\\u\\attachments', 'D:\\u\\attachments\\a.png', win), false, 'another drive: the relative path is absolute');
  assert.equal(reuse.contains('C:\\u\\attachments', 'C:\\u\\other\\a.png', win), false);
  assert.equal(reuse.contains(undefined, '/a/b'), false);

  const { at, put, where } = places();
  const paste = { place: { cwd: where.job, home: where.home }, trusted: where.trusted, confined: true, own: where.own };
  const inside = put('home/storage/attachments/paste-aaaaaaaaaaaaaaaa.png');
  const secret = put('home/other/secret.png');
  const link = at('home/storage/attachments/paste-bbbbbbbbbbbbbbbb.png');
  fs.symlinkSync(secret, link);
  const gone = async (file, extra = {}) => Boolean((await reuse.locate({ path: file }, { ...paste, ...extra })).gone);
  assert.equal(await gone(inside), false);
  assert.equal(await gone(link), true, 'the real place decides');
  assert.equal(await gone(secret), true);
  assert.equal(await gone(inside, { own: undefined }), true, 'no storage folder: nothing is taken from a paste');
  assert.equal(await gone(inside, { own: at('home/nowhere') }), true);
  assert.equal(await gone(secret, { confined: false }), false, 'a recalled message may name any local file the user sent');
});
