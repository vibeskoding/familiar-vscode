'use strict';
// What a message shows: the edge lines and the wrapper lines go in linear time, and a record with nothing that can be read is never an empty bubble.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { splitImageMentions, typedText, viewText } = require('../../src/core/message-images');
const { boxHolds } = require('../../src/core/prompt-box');
const chatText = require('../../src/core/chat-text');
const probe = require('../../src/core/input-probe');
const rewindScreen = require('../../src/core/rewind-screen');
const search = require('../../src/core/search');
const { render } = require('../../src/core/session-export');
const { E } = require('../../src/core/transcript-index');
const { parseNotice } = require('../../src/core/notice');
const reuse = require('../../src/core/reuse-message');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { Transcript, SESSION } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

/** Far above what a linear pass takes on these inputs (milliseconds), far below what a quadratic one does (seconds). */
const LIMIT_MS = 1500;
function quick(label, run) {
  const started = performance.now();
  const value = run();
  const ms = performance.now() - started;
  assert.ok(ms < LIMIT_MS, `${label}: ${Math.round(ms)} ms`);
  return value;
}

test('viewText: blank lines at both ends and paste tag lines go, indentation and inner lines stay', () => {
  const cases = [
    ['', ''], ['a', 'a'], ['  a  ', '  a  '], ['   ', '   '], ['\n\n', ''], ['\n \t\n  a', '  a'], ['a\n\n \n', 'a'], ['a  \n\t', 'a  '], ['a\r\n\r\n', 'a'], ['\r\na\r\n \r\n', 'a'],
    ['a\n\n\nb', 'a\n\n\nb'], ['a\r', 'a\r'], ['a\n\r', 'a\n\r'], ['<pasted_content id="1">\nbody\n</pasted_content id="1">', 'body'], ['é 😀\n', 'é 😀'],
  ];
  for (const [given, shown] of cases) assert.equal(viewText(given), shown, JSON.stringify(given));
});

// A long paste, taken up again with the Up key and sent (seen 2026-12-31, CLI 2.1.357): the CLI wrapped it once more and marked the lines inside.
const TWICE = '\n\n<pasted_content id="6eb3">\n<\\pasted_content id="6eb3">\nstatus?\n- one\n<\\/pasted_content id="6eb3">\n</pasted_content id="6eb3">\n';
const ONCE = '<pasted_content id="6eb3">\nstatus?\n- one\n</pasted_content id="6eb3">';

test('no reader of a sent message gives the wrapper of a long paste, also one the CLI wrote twice', () => {
  const shown = 'status?\n- one';
  for (const raw of [ONCE, TWICE]) {
    const doc = { type: 'user', uuid: 'u', timestamp: '2026-12-31T00:00:00.000Z', message: { role: 'user', content: raw } };
    assert.equal(viewText(raw), shown, 'the bubble, and Copy');
    assert.equal(chatText.messageOf(E.USER, doc).text, shown, 'the Up key and History');
    assert.equal(reuse.parse(raw).text, shown, 'the box after a rewind, and a message with files');
    assert.equal(reuse.parse(`${raw}\nand more`).text.replace(/\n+/g, '\n'), `${shown}\nand more`, 'words typed behind the paste');
    assert.equal(search.messageOf(doc).text, shown, 'the search and the title of a session');
    assert.equal(rewindScreen.firstLine(viewText(raw)), 'status?', 'the /rewind list');
    for (const words of [raw, `look:\n${raw}`]) assert.equal(splitImageMentions(words).text.replace(/\n+/g, '\n'), words === raw ? shown : `look:\n${shown}`, 'the pinned prompt and the rewind question');
    assert.equal(probe.matchKey(raw), 'status? - one', 'the bubble that waits for its record');
  }
  assert.equal(search.messageOf({ type: 'user', message: { content: '<pasted_content id="1">\n</pasted_content id="1">' } }), undefined, 'nothing but the wrapper');
  for (const text of ['write <\\pasted_content id="1"> please', '<\\\\pasted_content id="1">', '<\\pasted_contents id="1">']) assert.equal(viewText(text), text, 'words that only name it stay');
  const log = '<pasted_content id="6eb3">\nfrom a log:\n<\\pasted_content id="abc">\nx\n</pasted_content id="6eb3">';
  assert.equal(viewText(log), 'from a log:\n<\\pasted_content id="abc">\nx', 'a line of another wrapper, pasted as words, stays');
  assert.equal(probe.matchKey(log), probe.matchKey('from a log:\n<pasted_content id="abc">\nx'), 'and the message still finds its record');
  assert.equal(typedText(TWICE), '<\\pasted_content id="6eb3">\nstatus?\n- one\n<\\/pasted_content id="6eb3">');
  assert.equal(boxHolds('[Pasted text #8 +3 lines]', TWICE), 'ours', 'the CLI\'s box holds the lines that were typed');
  assert.equal(boxHolds('[Pasted text #8 +1 lines]', TWICE), 'draft');
});

test('an exported session has no wrapper of a long paste', async () => {
  const lines = [TWICE, 'plain'].map((content) => JSON.stringify({ type: 'user', timestamp: '2026-12-31T00:00:00.000Z', message: { role: 'user', content } }));
  const { text, markdown, count } = await render(lines);
  assert.equal(count, 2);
  for (const out of [text, markdown]) assert.ok(out.includes('status?\n- one') && !out.includes('pasted_content'));
});

test('viewText is linear: many blank lines in the middle of a message', () => {
  for (const gap of ['\n', '\r\n', '\n \t']) {
    const text = `x${gap.repeat(40000)}y`;
    assert.equal(quick(JSON.stringify(gap), () => viewText(text)), text);
  }
});

test('a notice with many different unclosed tags is read in linear time, and its closed tags are still found', () => {
  const name = (i) => [...i.toString(26)].map((d) => String.fromCharCode(97 + parseInt(d, 26))).join('');
  const unclosed = Array.from({ length: 60000 }, (_, i) => `<${name(i)}-x>`).join('');
  const parsed = quick('tags', () => parseNotice(`<task-notification>${unclosed}<status>done</status><summary>ok</summary></task-notification>`, 'task'));
  assert.deepEqual([parsed.status, parsed.summary], ['done', 'ok']);
});

test('a message with many different picture tokens is taken up again in linear time', () => {
  const raw = Array.from({ length: 100000 }, (_, i) => `[Image #${i + 7}]`).join(' ');
  const { text } = quick('tokens', () => reuse.parse(raw));
  assert.ok(text.startsWith('[Image #1] [Image #2] [Image #3]'));
  assert.ok(text.endsWith('[Image #100000]'));
});

async function itemsOf(records) {
  const t = new Transcript();
  t.user('go');
  for (const [type, message] of records) t.add(type, message === undefined ? {} : { message });
  t.user('end');
  const file = path.join(tempDir('view-text-'), `${SESSION}.jsonl`);
  fs.writeFileSync(file, t.text_());
  const s = new TranscriptSession({ file, cwd: '/w/repo' });
  await s.refresh();
  return (await s.window(0, s.size)).items.slice(1, -1);
}

const user = (content) => ['user', { role: 'user', content }];
const assistant = (content) => ['assistant', { role: 'assistant', content }];
const shape = (items) => items.map((i) => (i.k === 'unsupported' ? `unsupported:${i.type}` : i.k));

test('a user record: blank draws nothing, content that cannot be read is an unsupported item, never an empty bubble', async () => {
  const cases = [
    [user(5), 'unsupported:user'],
    [['user', undefined], 'unsupported:user'], [user([null]), 'unsupported:user'], [user([{ type: 'document', source: {} }]), 'unsupported:document'],
  ];
  for (const [record, expected] of cases) assert.deepEqual(shape(await itemsOf([record])), [expected], JSON.stringify(record));
  for (const content of ['', ' \n\n', [], [{ type: 'text', text: '' }], [{ type: 'text', text: '\n' }, { type: 'text', text: '  ' }]]) assert.deepEqual(shape(await itemsOf([user(content)])), [], JSON.stringify(content));
  for (const content of [[{ type: 'image' }], '@/a/notes.pdf', '.']) assert.deepEqual(shape(await itemsOf([user(content)])), ['user'], JSON.stringify(content));
});

test('a block sent with text that cannot be shown is named on the bubble, never dropped in silence', async () => {
  const [item] = await itemsOf([user([{ type: 'document', source: {} }, { type: 'text', text: 'see the file' }])]);
  assert.deepEqual([item.k, item.text, item.unread], ['user', 'see the file', 'document']);
  const [plain] = await itemsOf([user([{ type: 'image' }, { type: 'text', text: 'x' }])]);
  assert.equal(plain.unread, undefined);
});

test('a reply: blank text draws nothing, content that cannot be read is an unsupported item, never an empty reply', async () => {
  for (const content of ['', '\n\n', [], [{ type: 'text', text: '' }], [{ type: 'text', text: ' \n\n ' }]]) assert.deepEqual(shape(await itemsOf([assistant(content)])), [], JSON.stringify(content));
  for (const content of [5, {}, [null], [{}], [{ type: 'text' }], [{ type: 'text', text: 7 }]]) assert.deepEqual(shape(await itemsOf([assistant(content)])), ['unsupported:assistant'], JSON.stringify(content));
  assert.deepEqual(shape(await itemsOf([['assistant', undefined]])), ['unsupported:assistant']);
  assert.deepEqual(shape(await itemsOf([assistant([{ type: 'text', text: '\n\nhi' }])])), ['assistant']);
  // A blank that is not the whole content skips nothing: an empty file written, a blank first block followed by words.
  assert.deepEqual(shape(await itemsOf([assistant([{ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: '/w/repo/a', content: '' } }])])), ['tools']);
  assert.deepEqual(shape(await itemsOf([assistant([{ type: 'text', text: '' }, { type: 'text', text: 'after' }])])), ['assistant']);
});

test('a picture named by path is found when a hidden block follows the message: the thumbnail reads the same text as the bubble', async () => {
  const t = new Transcript();
  t.add('user', { message: { role: 'user', content: [{ type: 'text', text: 'hi\n@/a/x.png' }, { type: 'text', text: '<system-reminder>r</system-reminder>' }] } });
  const file = path.join(tempDir('view-text-'), `${SESSION}.jsonl`);
  fs.writeFileSync(file, t.text_());
  const s = new TranscriptSession({ file, cwd: '/w/repo' });
  await s.refresh();
  assert.equal((await s.window(0, 1)).items[0].images, 1);
  const found = { mime: 'image/png', data: 'AAAA' };
  assert.deepEqual(await s.imageOf(0, 1, async () => found), found);
});
