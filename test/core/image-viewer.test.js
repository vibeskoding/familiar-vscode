'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pictureUrl, isPosition } = require('../../src/core/image-viewer');
const { viewerHtml } = require('../../src/core/diagram-viewer');
const { imageViewerCopy, COPY } = require('../../src/core/panel-copy');
const protocol = require('../../src/core/panel-protocol');

test('pictureUrl: only a data URL of a type the page can draw, from base64 only', () => {
  assert.equal(pictureUrl('image/png', 'QUJD'), 'data:image/png;base64,QUJD');
  for (const mime of ['image/jpeg', 'image/gif', 'image/webp']) assert.equal(pictureUrl(mime, 'QQ=='), `data:${mime};base64,QQ==`);
  for (const [mime, data] of [['image/svg+xml', 'QUJD'], ['text/html', 'QUJD'], ['image/png', ''], ['image/png', 'AB"CD'], ['image/png', 'AB CD'], ['image/png', '<script>'], ['image/png', undefined], [undefined, 'QUJD'], ['image/png', 'QUJD;charset=x,']]) {
    assert.equal(pictureUrl(mime, data), undefined, `${mime} ${data}`);
  }
  assert.equal(pictureUrl('image/png', 'A'.repeat(8 * 1024 * 1024)).length, 'data:image/png;base64,'.length + 8 * 1024 * 1024, 'a picture of 8 MiB is not refused');
});

test('isPosition: a whole number from 1 to the count, nothing else (limit and limit + 1)', () => {
  assert.equal(isPosition(1, 3) && isPosition(3, 3), true);
  for (const bad of [0, 4, -1, 1.5, '2', null, undefined, NaN, Infinity]) assert.equal(isPosition(bad, 3), false, String(bad));
  assert.equal(isPosition(1, 0), false);
});

test('protocol: transcript.view and composer.view take numbers and ids only, with their edges', () => {
  const ok = (type, payload) => protocol.parseInbound({ v: protocol.PROTOCOL_VERSION, type, ...payload }).ok;
  assert.equal(ok('transcript.view', { epoch: 1, item: 0, n: 1 }), true);
  for (const bad of [{ epoch: 1, item: -1, n: 1 }, { epoch: 1, item: 0, n: -1 }, { epoch: 1, item: 0, n: 'x' }, { epoch: 1, item: 0 }, { epoch: 1, item: 0, n: 1.5 }]) assert.equal(ok('transcript.view', bad), false, JSON.stringify(bad));
  assert.equal(ok('composer.view', { id: 'abc', ids: ['abc', 'def'] }), true);
  for (const bad of [{ id: 'abc' }, { id: 'a'.repeat(33), ids: [] }, { id: 'abc', ids: [5] }, { id: 'abc', ids: 'abc' }, { ids: [] }]) assert.equal(ok('composer.view', bad), false, JSON.stringify(bad));
});
