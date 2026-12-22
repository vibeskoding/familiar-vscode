'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { play, CHEV_OPEN, CHEV_CLOSE, EXPAND } = require('../../src/webview/motion');

const node = () => {
  const classes = new Set();
  return { classes, classList: { add: (c) => classes.add(c) }, querySelector: () => null, nextElementSibling: null };
};

function group({ chev = node(), body = node() } = {}) {
  const el = node();
  el.querySelector = (sel) => (sel === '.group-head .group-chev' ? chev : sel === '.group-rows' ? body : null);
  return { el, chev, body };
}

function row({ chev = node(), body = node() } = {}) {
  const line = node();
  line.querySelector = (sel) => (sel === '.chev .glyph' ? chev : null);
  line.nextElementSibling = body;
  const el = node();
  el.querySelector = (sel) => (sel === '.row-line[data-row="3"]' ? line : null);
  return { el, chev, body };
}

test('opening a group turns the chevron open and marks the rows', () => {
  const g = group();
  assert.equal(play(g.el, { kind: 'group', open: true }), 2);
  assert.deepEqual([...g.chev.classes], [CHEV_OPEN]);
  assert.deepEqual([...g.body.classes], [EXPAND]);
});

test('closing a group turns the chevron closed and marks no body', () => {
  const g = group({ body: null });
  assert.equal(play(g.el, { kind: 'group', open: false }), 1);
  assert.deepEqual([...g.chev.classes], [CHEV_CLOSE]);
});

test('a row toggle finds its own line by index (string or number) and its body', () => {
  for (const index of [3, '3']) {
    const r = row();
    assert.equal(play(r.el, { kind: 'row', row: index, open: true }), 2);
    assert.deepEqual([...r.body.classes], [EXPAND]);
  }
});

test('a row that is not in the drawn item marks nothing; a closed row marks only the chevron', () => {
  const r = row();
  assert.equal(play(r.el, { kind: 'row', row: 4, open: true }), 0);
  assert.equal(play(r.el, { kind: 'row', row: 3, open: false }), 1);
  assert.equal(r.body.classes.size, 0);
});

test('bad input marks nothing and does not throw', () => {
  assert.equal(play(undefined, { kind: 'group', open: true }), 0);
  assert.equal(play(node(), undefined), 0);
  assert.equal(play(node(), { kind: 'other', open: true }), 0);
  assert.equal(play(node(), { kind: 'group', open: true }), 0);
});
