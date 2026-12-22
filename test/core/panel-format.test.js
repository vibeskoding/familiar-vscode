'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { figure, duration, size, WHOLE_THOUSANDS_FROM, MILLIONS_FROM } = require('../../src/core/panel-format');
const { formatCount } = require('../../src/core/diffstat');
const { copy } = require('../../src/core/panel-copy');

const t = (key, vars) => copy(key, vars);

test('figure: the same figures as the header pill for every boundary of FC-HDR-03 and FC-TRN-23', () => {
  const edges = [0, 1, 357, 999, 1000, 1049, 1050, 6749, 6750, 9949, WHOLE_THOUSANDS_FROM - 1, WHOLE_THOUSANDS_FROM, 10000, 26000, 99999, 999499, MILLIONS_FROM, 1000000, 1049999, 1050000, 1200000, 12345678];
  for (const n of edges) assert.equal(figure(n, t), formatCount(n), String(n));
  assert.equal(figure(6749, t), '6.7k');
  assert.equal(figure(168000, t), '168k');
  assert.equal(figure(1200000, t), '1.2M');
  assert.equal(figure(1000000, t), '1M');
});

test('figure: only non-negative integers', () => {
  for (const bad of [-1, 1.5, NaN, '5', null, undefined]) assert.throws(() => figure(bad, t), RangeError);
});

test('duration: seconds, minutes with seconds, hours with minutes; fractions dropped, bad input is zero', () => {
  assert.equal(duration(0, t), '0s');
  assert.equal(duration(999, t), '0s');
  assert.equal(duration(59999, t), '59s');
  assert.equal(duration(60000, t), '1m 0s');
  assert.equal(duration(3599000, t), '59m 59s');
  assert.equal(duration(3600000, t), '1h 0m');
  assert.equal(duration(7380000, t), '2h 3m');
  assert.equal(duration(-5, t), '0s');
  assert.equal(duration(NaN, t), '0s');
});

test('size: KiB below 1 MiB, MiB from it, one decimal', () => {
  assert.equal(size(1048577, t), '1.0 MiB');
  assert.equal(size(1048575, t), '1024.0 KiB');
  assert.equal(size(1536 * 1024, t), '1.5 MiB');
  assert.equal(size(0, t), '0.0 KiB');
  assert.equal(size(-1, t), '0.0 KiB');
});

test('tokens: the agent tally writes thousands with one decimal even above 10k (FC-TRN-07: 221.7k), exact below 1,000', () => {
  const { tokens } = require('../../src/core/panel-format');
  assert.equal(tokens(221700, t), '221.7k');
  assert.equal(tokens(999, t), '999');
  assert.equal(tokens(1000, t), '1.0k');
  assert.equal(tokens(1049, t), '1.0k');
  assert.equal(tokens(1050, t), '1.1k');
  assert.equal(tokens(12000, t), '12.0k');
  assert.equal(tokens(0, t), '0');
  assert.throws(() => tokens(-1, t), RangeError);
  assert.throws(() => tokens(1.5, t), RangeError);
});
