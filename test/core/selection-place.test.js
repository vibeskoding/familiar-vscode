'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { place, clamp } = require('../../src/core/selection-place');

const bar = { width: 200, height: 28 };
const bounds = { left: 0, top: 0, right: 600, bottom: 500 };
const base = { bar, bounds, gap: 8, margin: 8, inset: 16 };
const line = (top, left = 100, right = 300) => ({ top, bottom: top + 20, left, right });

test('clamp: inside, below, above and an empty range', () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-5, 0, 10), 0);
  assert.equal(clamp(50, 0, 10), 10);
  assert.equal(clamp(5, 8, 3), 8);
});

test('above the first line, centred on the pointer, with the gap: it covers neither the selection nor the next line', () => {
  const spot = place({ ...base, first: line(100), last: line(120), x: 250 });
  assert.deepEqual(spot, { left: 150, top: 100 - 8 - 28, side: 'above', caret: 100 });
});

test('boundary: exactly enough room above stays above; one pixel less goes below the last line', () => {
  const room = 8 + 28 + 8;
  assert.equal(place({ ...base, first: line(room), last: line(room), x: 200 }).side, 'above');
  const spot = place({ ...base, first: line(room - 1), last: line(room + 20), x: 200 });
  assert.deepEqual([spot.side, spot.top], ['below', room + 20 + 20 + 8]);
});

test('a backward or a forward selection both go above when it fits (the side no longer depends on the direction)', () => {
  assert.equal(place({ ...base, first: line(100), last: line(160), x: 120 }).side, 'above');
  assert.equal(place({ ...base, first: line(100), last: line(160), x: 290 }).side, 'above');
});

test('the bar is centred on the line it points at: above, the pointer is held to the first line; below, to the last', () => {
  const first = line(100, 250, 500);
  const last = line(140, 20, 120);
  const up = place({ ...base, first, last, x: 60 });
  assert.equal(up.side, 'above');
  assert.equal(up.left + up.caret, 250, 'the caret points at the start of the first line');
  const down = place({ ...base, first: line(10, 250, 500), last, x: 400 });
  assert.equal(down.side, 'below');
  assert.equal(down.left + down.caret, 120, 'the caret points at the end of the last line');
});

test('clamped to the bounds on both sides; the caret still points at the text and keeps clear of the corners', () => {
  const leftEdge = place({ ...base, first: line(100, 5, 40), last: line(120, 5, 40), x: 0 });
  assert.equal(leftEdge.left, 8);
  assert.equal(leftEdge.caret, 16, 'held at the inset, not over the rounded corner');
  const rightEdge = place({ ...base, first: line(100, 560, 598), last: line(120, 560, 598), x: 599 });
  assert.equal(rightEdge.left, 600 - 200 - 8);
  assert.equal(rightEdge.caret, 200 - 16);
  const inside = place({ ...base, first: line(100, 300, 320), last: line(120, 300, 320), x: 10 });
  assert.deepEqual([inside.left, inside.caret], [200, 100], 'x is held to the line then centred');
});

test('a selection that fills the view puts the bar at the bottom edge of the area, never past it', () => {
  const spot = place({ ...base, first: line(0), last: line(480), x: 250 });
  assert.equal(spot.side, 'inside');
  assert.equal(spot.top, 500 - 8 - 28);
});

test('a bar wider than the area is pinned to the left margin', () => {
  const spot = place({ ...base, bar: { width: 700, height: 28 }, first: line(100), last: line(120), x: 250 });
  assert.equal(spot.left, 8);
  assert.ok(spot.caret >= 16 && spot.caret <= 700 - 16);
});

test('no inset given: the caret may reach the ends', () => {
  const spot = place({ bar, bounds, gap: 8, margin: 8, first: line(100, 0, 10), last: line(100, 0, 10), x: 0 });
  assert.equal(spot.caret, 0);
});
