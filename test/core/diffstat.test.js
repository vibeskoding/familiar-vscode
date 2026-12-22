'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { formatCount, pillView, MINUS } = require('../../src/core/diffstat');

test('formatCount: exact below 1,000 and k with one decimal in the thousands (FC-HDR-03 observed values)', () => {
  const cases = { 0: '0', 1: '1', 77: '77', 357: '357', 925: '925', 999: '999', 1000: '1.0k', 5512: '5.5k', 6700: '6.7k' };
  for (const [n, expected] of Object.entries(cases)) assert.equal(formatCount(Number(n)), expected, n);
});

test('formatCount: rounds half up at the tenth; from 9,950 whole thousands (limit -1, limit, limit +1 around each edge)', () => {
  const cases = [
    [1049, '1.0k'], [1050, '1.1k'], [1051, '1.1k'],
    [9948, '9.9k'], [9949, '9.9k'], [9950, '10k'], [9951, '10k'],
    [9999, '10k'], [10000, '10k'], [10499, '10k'], [10500, '11k'], [10501, '11k'],
    [123456, '123k'], [999499, '999k'],
  ];
  for (const [n, expected] of cases) assert.equal(formatCount(n), expected, String(n));
});

test('formatCount: from 999,500 millions with one decimal and no trailing zero (FC-TRN-23), rounded half up', () => {
  const cases = [
    [999499, '999k'], [999500, '1M'], [999501, '1M'], [1000000, '1M'], [1049999, '1M'], [1050000, '1.1M'], [1200000, '1.2M'], [1249999, '1.2M'],
    [1250000, '1.3M'], [9999999, '10M'], [12400000, '12.4M'], [123456789, '123.5M'],
  ];
  for (const [n, expected] of cases) assert.equal(formatCount(n), expected, String(n));
});

test('formatCount: refuses what is not a count', () => {
  for (const bad of [-1, 1.5, NaN, Infinity, '5', null, undefined]) assert.throws(() => formatCount(bad), RangeError, String(bad));
});

test('pillView: HDR-A and HDR-B, the figures abbreviate on their own and the minus is the true minus sign', () => {
  const a = pillView({ files: 4, added: 357, removed: 77 }, '/work/Docs sweep');
  assert.equal(a.added, '+357');
  assert.equal(a.removed, `${MINUS}77`);
  assert.equal(MINUS, '\u2212');
  const b = pillView({ files: 9, added: 925, removed: 5512 }, '/work/parser');
  assert.deepEqual([b.added, b.removed], ['+925', `${MINUS}5.5k`]);
  assert.equal(pillView({ files: 9, added: 12345, removed: 9949 }, '/w').added, '+12k');
});

test('pillView: nothing removed shows only the added figure; nothing added but some removed shows both (FC-HDR-04)', () => {
  assert.equal(pillView({ files: 1, added: 4, removed: 0 }, '/w').removed, null);
  const both = pillView({ files: 1, added: 0, removed: 5 }, '/w');
  assert.deepEqual([both.added, both.removed], ['+0', `${MINUS}5`]);
});

test('pillView: no changed file gives no pill; a file that counts no lines still shows "+0"', () => {
  for (const none of [null, undefined, { files: 0, added: 0, removed: 0 }]) assert.equal(pillView(none, '/w'), null);
  const binaryOnly = pillView({ files: 1, added: 0, removed: 0 }, '/w');
  assert.deepEqual([binaryOnly.added, binaryOnly.removed], ['+0', null]);
});

test('pillView: the tooltip names files, added, removed and the folder (HDR-D); one file uses the singular string; the aria label is exact', () => {
  const two = pillView({ files: 2, added: 12, removed: 3 }, '/home/me/Docs sweep');
  assert.equal(two.tip, '2 files changed in Docs sweep: 12 added, 3 removed. Click to review');
  assert.equal(two.aria, '12 lines added, 3 lines removed in this session');
  assert.equal(pillView({ files: 1, added: 1, removed: 0 }, '/w/x').tip, '1 file changed in x: 1 added, 0 removed. Click to review');
  assert.match(pillView({ files: 3, added: 12000, removed: 1 }, '/w/x').tip, /12000 added/, 'the tooltip keeps exact figures');
  assert.equal(pillView({ files: 2, added: 1, removed: 1 }, '/').tip.includes(' in /:'), true, 'a root folder has no base name: its path is shown');
});
