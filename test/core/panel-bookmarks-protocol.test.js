'use strict';
// The messages of the Bookmarks pane: what the host accepts from a page, what it sends, and the bounds (FC-BMK-03 to 16, open item O-1).
const test = require('node:test');
const assert = require('node:assert/strict');
const protocol = require('../../src/core/panel-protocol');
const { MAX_TEXT_CHARS, MAX_ROWS, UNDO_MS } = require('../../src/core/panel-bookmarks-protocol');

const parse = (type, payload) => protocol.parseInbound({ v: 1, type, ...payload });
const row = (extra) => ({ ref: 'b1', first: 'Hello', state: 'ok', title: 'Docs sweep', time: '5m ago', ...extra });

test('inbound: a list request names a scope; anything else is refused', () => {
  assert.deepEqual(parse('bookmarks.list', { scope: 'this' }).msg, { v: 1, type: 'bookmarks.list', scope: 'this' });
  assert.equal(parse('bookmarks.list', { scope: 'all' }).ok, true);
  for (const scope of [undefined, null, '', 'ALL', 'every', 1, {}, ['all']]) assert.equal(parse('bookmarks.list', { scope }).ok, false, String(scope));
});

test('inbound: detail, remove and show carry a ref of at most 24 characters and nothing else; unknown keys are dropped', () => {
  for (const type of ['bookmarks.detail', 'bookmarks.remove', 'bookmarks.show']) {
    assert.deepEqual(parse(type, { ref: 'b12', session: 'evil', id: 'evil', path: '/etc/passwd' }).msg, { v: 1, type, ref: 'b12' }, type);
    assert.equal(parse(type, { ref: 'x'.repeat(24) }).ok, true);
    assert.equal(parse(type, { ref: 'x'.repeat(25) }).ok, false);
    for (const ref of [undefined, null, 5, {}, []]) assert.equal(parse(type, { ref }).ok, false, `${type} ${String(ref)}`);
  }
  assert.deepEqual(parse('bookmarks.undo', { token: 'u3' }).msg, { v: 1, type: 'bookmarks.undo', token: 'u3' });
  assert.equal(parse('bookmarks.undo', { token: 3 }).ok, false);
});

test('no inbound schema of the pane holds a nested object or an opaque value (O-1)', () => {
  for (const [type, schema] of Object.entries(protocol.INBOUND)) {
    if (!type.startsWith('bookmarks.')) continue;
    for (const spec of Object.values(schema)) assert.ok(!(spec === 'object' || (spec && (spec.shape || spec.array))), type);
  }
});

test('outbound rows: bounded, a bad state or scope is a programming error, unknown row keys are dropped, a first line of 120 emoji fits', () => {
  const msg = protocol.message('bookmarks.rows', { scope: 'all', rev: 3, total: 2, rows: [row(), row({ ref: 'b2', first: null, state: 'pending', evil: 1 })] });
  assert.equal(msg.rows.length, 2);
  assert.equal('evil' in msg.rows[1], false);
  assert.equal(msg.rows[1].first, null);
  assert.equal(protocol.message('bookmarks.rows', { scope: 'this', rev: 1, total: 1, rows: [row({ first: '\u{1F600}'.repeat(120) })] }).rows[0].first.length, 240);
  assert.throws(() => protocol.message('bookmarks.rows', { scope: 'this', rev: 1, total: 1, rows: [row({ state: 'weird' })] }));
  assert.throws(() => protocol.message('bookmarks.rows', { scope: 'x', rev: 1, total: 1, rows: [] }));
  assert.throws(() => protocol.message('bookmarks.rows', { scope: 'all', rev: 1, total: 1, rows: Array.from({ length: MAX_ROWS + 1 }, () => row()) }));
  assert.equal(protocol.message('bookmarks.rows', { scope: 'all', rev: 1, total: MAX_ROWS, rows: Array.from({ length: MAX_ROWS }, () => row()) }).rows.length, MAX_ROWS);
});

test('outbound first lines, text, removal and reveal fit their schemas and their bounds', () => {
  assert.equal(protocol.message('bookmarks.first', { scope: 'this', rev: 1, items: [{ ref: 'b1', first: 'x', state: 'ok' }] }).items.length, 1);
  assert.equal(protocol.message('bookmarks.text', { ref: 'b1', state: 'ok', md: 'x'.repeat(MAX_TEXT_CHARS), cut: false }).md.length, MAX_TEXT_CHARS);
  assert.throws(() => protocol.message('bookmarks.text', { ref: 'b1', state: 'ok', md: 'x'.repeat(MAX_TEXT_CHARS + 1), cut: true }));
  assert.deepEqual(protocol.message('bookmarks.removed', { token: 'u1', extra: 1 }), { token: 'u1', v: 1, type: 'bookmarks.removed' });
  assert.deepEqual(protocol.message('transcript.reveal', { epoch: 4, item: 12, extra: 1 }), { epoch: 4, item: 12, v: 1, type: 'transcript.reveal' });
  assert.throws(() => protocol.message('transcript.reveal', { epoch: 4, item: -1 }));
  assert.throws(() => protocol.message('transcript.reveal', { epoch: -1, item: 0 }));
});

test('the undo window is 8 seconds', () => {
  assert.equal(UNDO_MS, 8000);
});
