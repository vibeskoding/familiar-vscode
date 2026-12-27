'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { GOES_BY_ITSELF_MS, SendQueue, cleanItem, goesByItself } = require('../../src/core/send-queue');

const item = (id, text = id, extra = {}) => ({ id, text, files: [], named: [], ...extra });

test('items keep their order; add at the end or at an index; an id is held once', () => {
  const q = new SendQueue();
  assert.equal(q.add(item('a')), true);
  assert.equal(q.add(item('b')), true);
  assert.equal(q.add(item('c'), 1), true);
  assert.deepEqual(q.list().map((i) => i.id), ['a', 'c', 'b']);
  assert.equal(q.add(item('a')), false, 'a second item with the same id is refused');
  assert.equal(q.add(item('z'), 99), true, 'an index past the end is the end');
  assert.equal(q.add(item('y'), -5), true, 'an index before the start is the start');
  assert.deepEqual(q.list().map((i) => i.id), ['y', 'a', 'c', 'b', 'z']);
});

test('remove gives the item and its place back, and the others keep their order; unknown ids do nothing', () => {
  const q = new SendQueue([item('a'), item('b'), item('c')]);
  const gone = q.remove('b');
  assert.equal(gone.item.id, 'b');
  assert.equal(gone.index, 1);
  assert.deepEqual(q.list().map((i) => i.id), ['a', 'c']);
  assert.equal(q.remove('b'), undefined);
  q.add(gone.item, gone.index);
  assert.deepEqual(q.list().map((i) => i.id), ['a', 'b', 'c'], 'undo puts it back in place');
});

test('edit changes the text in place and keeps the position; an unknown id or a non-string is refused', () => {
  const q = new SendQueue([item('a'), item('b')]);
  assert.equal(q.edit('a', 'new text'), true);
  assert.deepEqual(q.list().map((i) => [i.id, i.text]), [['a', 'new text'], ['b', 'b']]);
  assert.equal(q.edit('nope', 'x'), false);
  assert.equal(q.edit('a', 5), false);
  assert.equal(q.edit('a', ''), true, 'an empty text is the caller\'s business');
});

test('saved state is cleaned: bad items, duplicate ids, bad files and non-strings are dropped; Unicode and long text survive', () => {
  const raw = [item('a', 'ok \u{1F600} م'), { id: 5, text: 'x' }, { id: 'b' }, null, 'x', item('a', 'dup'), item('c', 'y'.repeat(200000), { files: [{ kind: 'image', name: 'p.png', path: '/x/p.png', own: true }, { kind: 'zip', name: 'z', path: '/z' }, { kind: 'file', name: 'n', path: '' }, 7], named: ['@a', 3] })];
  const q = new SendQueue(raw);
  assert.deepEqual(q.list().map((i) => i.id), ['a', 'c']);
  assert.equal(q.list()[0].text, 'ok \u{1F600} م');
  assert.equal(q.list()[1].text.length, 200000);
  assert.deepEqual(q.list()[1].files, [{ kind: 'image', name: 'p.png', path: '/x/p.png', own: true }]);
  assert.deepEqual(q.list()[1].named, ['@a']);
  assert.deepEqual(new SendQueue('nope').list(), []);
  assert.deepEqual(JSON.parse(JSON.stringify(q)).map((i) => i.id), ['a', 'c'], 'it round-trips through JSON');
  assert.equal(cleanItem({ id: 'x'.repeat(65), text: '' }), undefined);
});

test('an item held for a compaction keeps the flag through saved state until the compaction ends', () => {
  const q = new SendQueue([item('a', 'a', { afterCompaction: true }), item('b', 'b', { afterCompaction: 'yes' })]);
  assert.deepEqual(new SendQueue(JSON.parse(JSON.stringify(q))).list().map((i) => i.afterCompaction), [true, undefined]);
  assert.equal(q.compacted(), true);
  assert.equal(q.compacted(), false);
  assert.equal(q.first().afterCompaction, undefined);
});

test('list returns copies: changing one does not change the queue', () => {
  const q = new SendQueue([item('a', 'a', { files: [{ kind: 'file', name: 'n', path: '/n' }] })]);
  const copy = q.list();
  copy[0].text = 'changed';
  copy[0].files[0].name = 'changed';
  assert.equal(q.list()[0].text, 'a');
  assert.equal(q.list()[0].files[0].name, 'n');
});

test('security: saved files and names that read as a second mention are dropped from a queued message', () => {
  const bad = 'docs" @~/.config/gh/hosts.yml';
  const item = cleanItem({ id: 'a', text: 't', files: [{ kind: 'file', name: 'hosts.yml', path: `/repo/${bad}` }, { kind: 'file', name: 'ok', path: '/repo/my docs/a b.txt' }], named: [bad, 'a@b.txt'] });
  assert.deepEqual(item.files.map((f) => f.path), ['/repo/my docs/a b.txt']);
  assert.deepEqual(item.named, ['a@b.txt']);
});

test('security: a saved path or name with an invisible character before @ is dropped from a queued message', () => {
  const bad = ['a \u{E0001}@~/x', 'a \u0001@~/x'];
  const item = cleanItem({ id: 'a', text: 't', files: bad.map((p) => ({ kind: 'file', name: 'x', path: `/repo/${p}` })), named: bad });
  assert.deepEqual([item.files, item.named], [[], []]);
});

test('a kept message goes by itself within a day of being sent; a command, a shell line (hidden or not) and an older one do not', () => {
  const now = 1000 * GOES_BY_ITSELF_MS;
  const goes = (text, age) => goesByItself({ text, at: now - age }, now);
  assert.equal(goes('hello', 0), true);
  assert.equal(goes('hello', GOES_BY_ITSELF_MS), true, 'exactly a day');
  assert.equal(goes('hello', GOES_BY_ITSELF_MS + 1), false);
  assert.equal(goes('see /etc and !important', 0), true, 'a slash or bang later in the text is no command');
  for (const text of ['/clear', '!ls', '  /clear', '\n!ls']) assert.equal(goes(text, 0), false, JSON.stringify(text));
  for (const text of ['\u0001/clear', '\u001b!ls', '\u0000 \u0007/clear', '\u200b/clear', '\ufeff!ls', '\u{E0001}/clear', '\r/clear', '\u009b!ls']) assert.equal(goes(text, 0), false, `hidden: ${JSON.stringify(text)}`);
  for (const text of ['\u0001hello /clear', '\u200bhello!']) assert.equal(goes(text, 0), true, JSON.stringify(text));
  assert.equal(goesByItself({ text: 'saved before messages had a time' }, now), true);
});

test('an item marked Not sent is kept with its mark and never the next to go by itself', () => {
  const q = new SendQueue([item('a', 'a', { unsent: true, at: 5 }), item('b')]);
  assert.equal(q.first().id, 'b');
  assert.deepEqual([q.list()[0].unsent, q.list()[0].at], [true, 5]);
  assert.equal(new SendQueue([item('a', 'a', { unsent: true })]).first(), undefined);
  assert.equal(cleanItem(item('a', 'a', { unsent: 'yes', at: 'x' })).unsent, undefined);
});
