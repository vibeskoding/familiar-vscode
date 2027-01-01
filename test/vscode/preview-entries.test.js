'use strict';
// What the viewer of a chat lists (vscode/preview-entries.js): the entries of each kind of fact, one identity at its newest place, and the
// facts themselves as the transcript gives them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('../core/helpers');
const { Transcript } = require('../core/transcript-fixture');
const { entriesOf, EntryList, isViewable } = require('../../src/vscode/preview-entries');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { formatFor } = require('../../src/webview/renderers/registry');
const { isSignInFile } = require('../../src/core/copy-privacy');

test.after(cleanup);

const drawable = (input) => {
  const found = formatFor(input);
  return Boolean(found && found.format.preview && found.format.trust !== 'never');
};
const env = { drawable, resolve: (written) => path.resolve('/work', written) };
/** A path of the session's folder as this system writes it. */
const at = (name) => path.resolve('/work', name);
const keys = (list) => list.entries.map((e) => e.key);

test('the files shown: pictures and what a format of the chat draws, by name; programs and plain text are not', () => {
  for (const name of ['a.png', 'A.JPG', 'b.jpeg', 'c.gif', 'd.webp', 'e.svg', 'f.drawio', 'g.excalidraw', 'h.html', 'i.ipynb', 'j.csv', 'k.mmd']) assert.equal(isViewable(name, drawable), true, name);
  for (const name of ['a.js', 'b.txt', 'c.png.bak', 'd', 'png', '']) assert.equal(isViewable(name, drawable), false, JSON.stringify(name));
});

test('a reply lists its drawable blocks and its linked files in reading order; other code, web links and anchors are not listed', () => {
  const text = [
    'See ![shot](out/shot.png) and [the page](report.html#top) and [site](https://example.test/x.png) and [here](#a) and [code](src/a.js).',
    '```Mermaid\nflowchart LR\n  A --> B\n```',
    '```js\nconst a = 1;\n```',
    '- [escaped](out/My%20file.svg?raw=1)\n- and `report.png` in code',
    '```\nno language\n```',
  ].join('\n\n');
  const found = entriesOf({ i: 4, kind: 'assistant', text }, env);
  assert.deepEqual(found.map((e) => [e.kind, e.file || e.lang]), [['file', at('out/shot.png')], ['file', at('report.html')], ['block', 'mermaid'], ['file', at('out/My file.svg')]]);
  assert.ok(found.every((e) => e.item === 4));
  assert.deepEqual(entriesOf({ i: 0, kind: 'assistant', text: '' }, env), []);
});

test('a tool group lists the files it writes and the pictures its results hold; a picture read from a file is that file', () => {
  const rows = [
    { row: 0, name: 'Write', file: 'a.html', pics: [] },
    { row: 1, name: 'Write', file: 'a.js', pics: [] },
    { row: 2, name: 'Read', file: 'b.png', pics: ['p1'] },
    { row: 3, name: 'Read', file: 'c.html', pics: [] },
    { row: 4, name: 'mcp__browser__shot', pics: ['p2', 'p3'] },
    { row: 5, name: 'Edit', file: undefined, pics: [] },
  ];
  const found = entriesOf({ i: 7, kind: 'tools', rows }, env);
  assert.deepEqual(found.map((e) => [e.kind, e.key]), [['file', `f:${at('a.html')}`], ['tool', `f:${at('b.png')}`], ['tool', 't:7:4:1'], ['tool', 't:7:4:2']]);
  assert.equal(found[1].alias, 't:7:2:1');
});

test('one file is listed once, at its newest place, and a picture that follows itself once; a forgotten entry stays out', () => {
  const list = new EntryList();
  list.add({ key: 'f:/a', print: undefined });
  list.add({ key: 's:1:1', print: 'x' });
  list.add({ key: 'f:/a' });
  assert.deepEqual(keys(list), ['s:1:1', 'f:/a']);
  list.add({ key: 's:3:1', print: 'y' });
  list.add({ key: 's:4:1', print: 'y' });
  assert.deepEqual(keys(list), ['s:1:1', 'f:/a', 's:4:1']);
  assert.equal(list.indexOf('s:3:1'), 2, 'the place of the earlier one leads to the entry');
  list.add({ key: 's:5:1', print: 'x' });
  assert.deepEqual(keys(list), ['s:1:1', 'f:/a', 's:4:1', 's:5:1'], 'the same picture later, not next to it, is its own entry');
  list.add({ key: 'f:/shot', alias: 't:9:0:1' });
  assert.equal(list.indexOf('t:9:0:1'), 4);
  assert.equal(list.indexOf('nothing'), -1);
  list.forget(['f:/a']);
  list.add({ key: 'f:/a' });
  assert.deepEqual(keys(list), ['s:1:1', 's:4:1', 's:5:1', 'f:/shot']);
});

test('an entry read again leaves no loop of places behind, so a forgotten one is simply not found', () => {
  const list = new EntryList();
  const twice = () => {
    list.add({ key: 's:5:1', print: 'p' });
    list.add({ key: 's:5:2', print: 'p' });
  };
  twice();
  twice();
  assert.deepEqual(keys(list), ['s:5:2']);
  assert.equal(list.indexOf('s:5:1'), 0);
  list.forget(['s:5:2']);
  assert.equal(list.indexOf('s:5:1'), -1);
  assert.equal(list.indexOf('s:5:2'), -1);
});

test('the transcript gives the facts of every entry: pictures sent, reply text, files written, and the pictures of results', async () => {
  const data = (text) => Buffer.from(text).toString('base64');
  const picture = (text) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: data(text) } });
  const tr = new Transcript();
  tr.add('user', { message: { role: 'user', content: [{ type: 'text', text: 'look\n@/tmp/x/paste-00000000000000aa.png' }, picture('one')] } });
  tr.text('Done, see [page](out.html).');
  const write = tr.tool('Write', { file_path: '/work/out "q".html', content: '<p>x</p>' });
  tr.result(write.id, 'ok');
  const read = tr.tool('Read', { file_path: '/work/shot.png' });
  tr.result(read.id, [picture('two'), picture('three')]);
  tr.text('end');
  const file = path.join(tempDir('preview-facts-'), 's.jsonl');
  fs.writeFileSync(file, tr.text_());
  const session = new TranscriptSession({ file });
  await session.refresh();
  const { facts, next } = await session.previewBatch(0);
  assert.equal(next, session.index.size);
  assert.deepEqual(facts.map((f) => f.kind), ['user', 'assistant', 'tools', 'assistant']);
  assert.deepEqual(facts[0].pics.map((p) => p.name), [undefined, '/tmp/x/paste-00000000000000aa.png']);
  assert.match(facts[1].text, /out\.html/);
  const [wrote, looked] = facts[2].rows;
  assert.deepEqual([wrote.name, wrote.file, wrote.pics.length], ['Write', '/work/out "q".html', 0]);
  assert.deepEqual([looked.name, looked.file, looked.pics.length], ['Read', '/work/shot.png', 2]);
  assert.ok(facts[0].bytes > 0 && looked.bytes > 0, 'the size of the record that holds a picture');
  assert.notEqual(looked.pics[0], looked.pics[1]);
  assert.equal((await session.resultImageOf(facts[2].i, looked.row, 2)).data, data('three'), 'the row number is the one the chat asks with');
  assert.deepEqual(await session.previewBatch(next), { facts: [], next });
  assert.deepEqual((await session.previewBatch(-5)).facts.length, 4);
});

test('a sign-in file is told by its name and its folder, not by folders above it or by words like it', () => {
  for (const file of ['/w/credentials.json', 'C:\\w\\creds.yml', '/w/key.pem', '/w/server.key', '/h/.aws/credentials', '/h/.kube/config', '/w/.env', '/h/.ssh/id_ed25519']) assert.equal(isSignInFile(file), true, file);
  for (const file of ['/w/credentials-guide.md', '/w/shot.png', '/w/.env.example', '/w/monkey.json', '/h/.aws/notes/config.json', '/w/pem.txt', '']) assert.equal(isSignInFile(file), false, file);
});

test('a file that was gone when it was stepped onto comes back once its record is read again; what only the chat held stays out', () => {
  const list = new EntryList();
  const write = { kind: 'file', key: 'f:/new.html' };
  const picture = { kind: 'sent', key: 's:1:1', print: 'x' };
  list.add(picture);
  list.add(write);
  list.forget(['f:/new.html', 's:1:1']);
  assert.deepEqual(keys(list), []);
  list.add(picture);
  list.add(write);
  assert.deepEqual(keys(list), ['f:/new.html']);
});

test('a result is parsed once, however often its group is read again', async () => {
  const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: Buffer.from('one').toString('base64') } };
  const tr = new Transcript();
  tr.add('user', { message: { role: 'user', content: 'go' } });
  const shot = tr.tool('mcp__browser__shot', {});
  tr.result(shot.id, [picture]);
  const file = path.join(tempDir('preview-cache-'), 's.jsonl');
  fs.writeFileSync(file, tr.text_());
  const session = new TranscriptSession({ file });
  await session.refresh();
  const parsed = [];
  const readDocs = session.readDocs.bind(session);
  session.readDocs = (recs, test) => {
    parsed.push(...recs);
    return readDocs(recs, test);
  };
  const first = await session.previewBatch(1);
  const once = parsed.length;
  assert.deepEqual(await session.previewBatch(1), first);
  assert.equal(parsed.length, once);
  assert.equal(first.facts[0].rows[0].pics.length, 1);
});

test('a transcript that was rewritten in place shows its own pictures, not those read before', async () => {
  const written = (content) => {
    const tr = new Transcript();
    tr.add('user', { message: { role: 'user', content: 'go' } });
    tr.result(tr.tool('mcp__browser__shot', {}).id, content);
    return tr.text_();
  };
  const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: Buffer.from('one').toString('base64') } };
  const file = path.join(tempDir('preview-rewrite-'), 's.jsonl');
  fs.writeFileSync(file, written('no picture, and a text that is a good deal longer than the picture of the transcript written after it'.repeat(3)));
  const session = new TranscriptSession({ file });
  const pictures = async () => {
    await session.refresh();
    return (await session.previewBatch(1)).facts[0].rows[0].pics.length;
  };
  assert.equal(await pictures(), 0);
  fs.writeFileSync(file, written([picture]));
  assert.equal(await pictures(), 1);
});
