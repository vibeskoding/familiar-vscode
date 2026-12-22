'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { naturalSize, clampZoom, fitZoom, scrollAfterZoom, MIN_ZOOM, MAX_ZOOM, FIT_MARGIN } = require('../../src/webview/diagram-zoom');

test('clampZoom keeps the zoom in its technical range, at and just outside the bounds', () => {
  assert.equal(clampZoom(1), 1);
  assert.equal(clampZoom(MIN_ZOOM), MIN_ZOOM);
  assert.equal(clampZoom(MIN_ZOOM / 2), MIN_ZOOM);
  assert.equal(clampZoom(MAX_ZOOM), MAX_ZOOM);
  assert.equal(clampZoom(MAX_ZOOM * 2), MAX_ZOOM);
});

test('fitZoom: fills the stage minus the margin on the tighter side; a drawing larger than the stage shrinks, a small one grows; a stage of no size stays valid', () => {
  assert.equal(fitZoom({ width: 100, height: 50 }, { width: 100 + 2 * FIT_MARGIN, height: 1000 }), 1);
  assert.equal(fitZoom({ width: 1000, height: 100 }, { width: 500 + 2 * FIT_MARGIN, height: 1000 }), 0.5);
  assert.equal(fitZoom({ width: 100, height: 100 }, { width: 232, height: 232 }), 2);
  assert.ok(fitZoom({ width: 100, height: 100 }, { width: 0, height: 0 }) >= MIN_ZOOM);
  assert.equal(fitZoom({ width: 1e9, height: 1 }, { width: 100, height: 100 }), MIN_ZOOM);
});

test('scrollAfterZoom keeps the point under the pointer still; never negative', () => {
  assert.equal(scrollAfterZoom(0, 100, 1, 2), 100);
  assert.equal(scrollAfterZoom(50, 100, 1, 2), 200);
  assert.equal(scrollAfterZoom(300, 100, 2, 1), 100);
  assert.equal(scrollAfterZoom(0, 100, 2, 1), 0);
  assert.equal(scrollAfterZoom(10, 0, 1, 1), 10);
});

test('naturalSize is the one the chat page uses', () => {
  assert.deepEqual(naturalSize(`data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg viewBox="0 0 12 34">')}`), { width: 12, height: 34 });
});
