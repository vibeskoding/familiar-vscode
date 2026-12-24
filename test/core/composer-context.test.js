'use strict';
// The editor context chips (FC-CMP-05): what the page may know of the editor, which mention the kept chips produce, and the schema of the
// new composer messages. Pure functions; no editor, no page.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const context = require('../../src/core/composer-context');
const panelProtocol = require('../../src/core/panel-protocol');

const CWD = path.resolve('work-docs');
const at = (...parts) => path.join(CWD, ...parts);
const ALL = { file: true, selection: true };

test('describe: a file gives its base name, a selection its line count, and a key that changes with the file and the range', () => {
  const a = context.describe({ path: at('src', 'a.js'), start: 3, end: 7 });
  assert.deepEqual([a.file, a.selection], [{ name: 'a.js' }, { lines: 5 }]);
  assert.match(a.key, /^[0-9a-f]{16}$/);
  assert.equal(JSON.stringify(a).includes('src'), false, 'no path in what the page gets');
  const same = context.describe({ path: at('src', 'a.js'), start: 3, end: 7 });
  const moved = context.describe({ path: at('src', 'a.js'), start: 3, end: 8 });
  const other = context.describe({ path: at('src', 'b.js'), start: 3, end: 7 });
  const none = context.describe({ path: at('src', 'a.js') });
  assert.equal(same.key, a.key);
  assert.equal(new Set([a.key, moved.key, other.key, none.key]).size, 4);
  assert.deepEqual([none.file, none.selection], [{ name: 'a.js' }, null]);
});

test('describe: one line is one line (start equals end); an inverted or partial range is no selection; the settings remove a part; nothing left is null', () => {
  assert.equal(context.describe({ path: at('a.js'), start: 4, end: 4 }).selection.lines, 1);
  for (const range of [{ start: 5, end: 4 }, { start: 0, end: 3 }, { start: 2 }, { start: 1.5, end: 2 }, { start: '2', end: '3' }]) {
    assert.equal(context.describe({ path: at('a.js'), ...range }).selection, null, JSON.stringify(range));
  }
  assert.deepEqual(context.describe({ path: at('a.js'), start: 1, end: 2 }, { file: false, selection: true }).file, null);
  assert.equal(context.describe({ path: at('a.js'), start: 1, end: 2 }, { file: true, selection: false }).selection, null);
  assert.equal(context.describe({ path: at('a.js'), start: 1, end: 2 }, { file: false, selection: false }), null);
  assert.equal(context.describe({ path: at('a.js') }, { file: false, selection: true }), null, 'a selection chip needs a selection');
});

test('describe: no editor, a relative path, a control character in the path or a non-string path give nothing', () => {
  for (const editor of [undefined, null, {}, { path: 'a.js' }, { path: `${at('a')}\n.js` }, { path: `${at('a')}\u0085.js` }, { path: 7 }]) {
    assert.equal(context.describe(editor), null, JSON.stringify(editor));
  }
});

test('describe: a name of any length stays whole; Unicode names too', () => {
  assert.equal(context.describe({ path: at(`${'x'.repeat(300)}.js`) }).file.name.length, 303);
  assert.equal(context.describe({ path: at('résumé 日本語.md') }).file.name, 'résumé 日本語.md');
});

test('mentionsFor: the selection wins as a line range, the file stands alone, one line has no dash; relative inside the session folder, absolute outside', () => {
  const editor = { path: at('src', 'a.js'), start: 3, end: 7 };
  const key = context.describe(editor).key;
  assert.deepEqual(context.mentionsFor(editor, CWD, { key, file: true, selection: true }), ['src/a.js#L3-7']);
  assert.deepEqual(context.mentionsFor(editor, CWD, { key, file: false, selection: true }), ['src/a.js#L3-7']);
  assert.deepEqual(context.mentionsFor(editor, CWD, { key, file: true, selection: false }), ['src/a.js']);
  assert.deepEqual(context.mentionsFor(editor, CWD, { key, file: false, selection: false }), []);
  const line = { path: at('a.js'), start: 9, end: 9 };
  assert.deepEqual(context.mentionsFor(line, CWD, { key: context.describe(line).key, file: false, selection: true }), ['a.js#L9']);
  const outside = { path: path.resolve('elsewhere', 'a.js') };
  assert.deepEqual(context.mentionsFor(outside, CWD, { key: context.describe(outside).key, file: true, selection: false }), [outside.path]);
});

test('mentionsFor: a stale or missing key, a missing keep, settings that are off and a missing editor name nothing', () => {
  const editor = { path: at('a.js'), start: 1, end: 2 };
  const key = context.describe(editor).key;
  assert.deepEqual(context.mentionsFor(editor, CWD, { key: 'stale', file: true, selection: true }), []);
  assert.deepEqual(context.mentionsFor(editor, CWD, { file: true, selection: true }), []);
  assert.deepEqual(context.mentionsFor(editor, CWD, undefined), []);
  assert.deepEqual(context.mentionsFor(undefined, CWD, { key, file: true, selection: true }), []);
  // The selection setting is off: the key is computed from the same editor, the selection part is not allowed, the file still is.
  assert.deepEqual(context.mentionsFor(editor, CWD, { key, file: true, selection: true }, { file: true, selection: false }), ['a.js']);
  assert.deepEqual(context.mentionsFor(editor, CWD, { key, file: true, selection: true }, { file: false, selection: false }), []);
  assert.deepEqual(context.mentionsFor(editor, CWD, { key, file: true, selection: true }, { file: false, selection: true }), ['a.js#L1-2']);
});

const inbound = (type, payload) => panelProtocol.parseInbound({ v: 1, type, ...payload });

test('schema: send may carry the kept chips, drops carry URIs or bytes, and nothing else gets through', () => {
  assert.equal(inbound('composer.send', { text: 'x', clientId: 'c', attachments: [], context: { key: 'abc', file: true, selection: false, path: '/etc/passwd' } }).msg.context.path, undefined);
  assert.equal(inbound('composer.send', { text: 'x', clientId: 'c', attachments: [], context: { key: 'abc', file: 'yes', selection: false } }).ok, false);
  assert.equal(inbound('composer.send', { text: 'x', clientId: 'c', attachments: [] }).ok, true, 'the field is optional');
  assert.equal(inbound('composer.dropUris', { uris: ['file:///a', 'file:///b'] }).ok, true);
  assert.equal(inbound('composer.dropUris', { uris: Array(5000).fill('file:///a') }).ok, true, 'no limit on how many');
  assert.equal(inbound('composer.dropUris', { uris: [7] }).ok, false);
  assert.equal(inbound('composer.dropFile', { name: 'a.txt', data: 'QUJD' }).ok, true);
  assert.equal(inbound('composer.dropFile', { name: 'a'.repeat(300), data: 'QUJD' }).ok, true, 'a long file name is not refused');
  assert.equal(inbound('composer.dropFile', { name: 'a.txt' }).ok, false);
});

test('schema: the host messages carry names, counts, a key and a picture, never a path; a malformed one is a programming error', () => {
  const ctx = { file: { name: 'a.js' }, selection: { lines: 3 }, key: 'abc' };
  assert.deepEqual(panelProtocol.message('composer.context', { context: ctx, path: '/x' }).context, ctx);
  assert.equal(panelProtocol.message('composer.context', { context: null }).context, null);
  assert.deepEqual(panelProtocol.message('composer.context', { context: { file: null, selection: { lines: 2 }, key: 'k' } }).context.file, null);
  assert.throws(() => panelProtocol.message('composer.context', { context: { file: { name: 'a' }, selection: { lines: 0 }, key: 'k' } }), /does not fit/);
  assert.equal(panelProtocol.message('composer.thumb', { id: 'a1', mime: 'image/png', data: 'QUJD' }).mime, 'image/png');
  assert.throws(() => panelProtocol.message('composer.thumb', { id: 'a1', mime: 'image/svg+xml', data: 'QUJD' }), /does not fit/);
});
