'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { place, clamp } = require('../../src/core/selection-place');

const bar = { width: 200, height: 28 };
const bounds = { left: 0, top: 0, right: 600, bottom: 500 };
const base = { bar, bounds, gap: 6, margin: 8 };
const line = (top, left = 100, right = 300) => ({ top, bottom: top + 20, left, right });

test('clamp: inside, below, above and an empty range', () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-5, 0, 10), 0);
  assert.equal(clamp(50, 0, 10), 10);
  assert.equal(clamp(5, 8, 3), 8);
});

test('below the last line, centred on the pointer, with the gap', () => {
  const spot = place({ ...base, first: line(100), last: line(120), x: 250 });
  assert.deepEqual(spot, { left: 150, top: 146, side: 'below' });
});

test('flips above the first line when there is no room below', () => {
  const spot = place({ ...base, first: line(440), last: line(460), x: 250 });
  assert.equal(spot.side, 'above');
  assert.equal(spot.top, 440 - 6 - 28);
});

test('a pointer that ended at the start of a backward selection puts the bar above when it fits', () => {
  assert.equal(place({ ...base, first: line(100), last: line(120), x: 120, towardStart: true }).side, 'above');
  assert.equal(place({ ...base, first: line(10), last: line(30), x: 120, towardStart: true }).side, 'below', 'no room above: below');
});

test('clamped to the bounds on both sides, and the pointer is held inside the selection span', () => {
  assert.equal(place({ ...base, first: line(100, 5, 40), last: line(120, 5, 40), x: 0 }).left, 8);
  assert.equal(place({ ...base, first: line(100, 560, 598), last: line(120, 560, 598), x: 599 }).left, 600 - 200 - 8);
  assert.equal(place({ ...base, first: line(100, 300, 320), last: line(120, 300, 320), x: 10 }).left, 200, 'x is held to the span then centred');
});

test('a selection that fills the view puts the bar at the bottom edge of the area, never past it', () => {
  const spot = place({ ...base, first: line(0), last: line(480), x: 250 });
  assert.equal(spot.side, 'inside');
  assert.equal(spot.top, 500 - 8 - 28);
});

test('a bar wider than the area is pinned to the left margin', () => {
  const spot = place({ ...base, bar: { width: 700, height: 28 }, first: line(100), last: line(120), x: 250 });
  assert.equal(spot.left, 8);
});
