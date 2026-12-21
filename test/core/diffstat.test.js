'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDiff, summarize, formatCount, pillView, offView, MINUS, NOT_COUNTED } = require('../../src/core/diffstat');

const raw = (status, ...paths) => `:100644 100644 1111111 2222222 ${status}\0${paths.join('\0')}\0`;
const num = (added, removed, ...paths) => (paths.length > 1 ? `${added}\t${removed}\t\0${paths.join('\0')}\0` : `${added}\t${removed}\t${paths[0]}\0`);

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

test('parseDiff: modified, added, deleted and binary files, with the raw status and the line counts', () => {
  const out = parseDiff(raw('M', 'a.txt') + raw('A', 'new.txt') + raw('D', 'gone.txt') + raw('M', 'bin.dat')
    + num(2, 1, 'a.txt') + num(3, 0, 'new.txt') + num(0, 4, 'gone.txt') + num('-', '-', 'bin.dat'));
  assert.deepEqual(out, [
    { status: 'M', path: 'a.txt', added: 2, removed: 1, binary: false },
    { status: 'A', path: 'new.txt', added: 3, removed: 0, binary: false },
    { status: 'D', path: 'gone.txt', added: 0, removed: 4, binary: false },
    { status: 'M', path: 'bin.dat', added: 0, removed: 0, binary: true },
  ]);
});

test('parseDiff: a rename carries both paths in the raw and the numstat record, and the next file stays aligned', () => {
  const out = parseDiff(`${raw('R100', 'old.txt', 'new.txt')}${raw('M', 'b.txt')}${num(0, 0, 'old.txt', 'new.txt')}${num(5, 6, 'b.txt')}`);
  assert.deepEqual(out, [
    { status: 'R', oldPath: 'old.txt', path: 'new.txt', added: 0, removed: 0, binary: false },
    { status: 'M', path: 'b.txt', added: 5, removed: 6, binary: false },
  ]);
  const edited = parseDiff(raw('R087', 'a', 'b') + num(3, 1, 'a', 'b'));
  assert.deepEqual([edited[0].added, edited[0].removed, edited[0].oldPath], [3, 1, 'a']);
});

test('parseDiff: Unicode paths, and paths with a tab, a newline, a colon or a leading digit, are read whole', () => {
  const names = ['ü ß.txt', '日本語/テスト 😀.md', 'tab\there.txt', 'new\nline.txt', ':colon.txt', '12\t3\tlooks-like-numstat'];
  const out = parseDiff(names.map((n) => raw('M', n)).join('') + names.map((n, i) => num(i + 1, i, n)).join(''));
  assert.deepEqual(out.map((e) => e.path), names);
  assert.deepEqual(out.map((e) => e.added), [1, 2, 3, 4, 5, 6]);
});

test('parseDiff: empty, whitespace, garbage and a cut record give no crash and no invented file', () => {
  for (const empty of ['', undefined, null, '\0', '\0\0']) assert.deepEqual(parseDiff(empty), [], String(empty));
  assert.deepEqual(parseDiff('not a diff\0more garbage\0'), []);
  assert.deepEqual(parseDiff(':100644 100644 1 2 M'), [], 'a raw record without its path is dropped');
  assert.deepEqual(parseDiff(raw('M', 'a.txt')), [{ status: 'M', path: 'a.txt', added: 0, removed: 0, binary: false }], 'a missing numstat counts no lines');
});

test('parseDiff: 100,000 files parse to 100,000 entries in order (the cost is linear: one pass over the tokens)', () => {
  const n = 100000;
  const parts = [];
  for (let i = 0; i < n; i += 1) parts.push(raw('M', `f${i}.txt`));
  for (let i = 0; i < n; i += 1) parts.push(num(i, 1, `f${i}.txt`));
  const out = parseDiff(parts.join(''));
  assert.equal(out.length, n);
  assert.deepEqual([out[0].path, out[0].added, out[n - 1].path, out[n - 1].added], ['f0.txt', 0, `f${n - 1}.txt`, n - 1]);
});

test('summarize: sums files, added and removed; empty gives zeros', () => {
  assert.deepEqual(summarize([]), { files: 0, added: 0, removed: 0 });
  assert.deepEqual(summarize([{ added: 2, removed: 1 }, { added: 0, removed: 0 }, { added: 5, removed: 9 }]), { files: 3, added: 7, removed: 10 });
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

test('offView: a muted dash with a tooltip that says why the folder is not read, and no removed figure', () => {
  const untrusted = offView('untrusted');
  assert.deepEqual([untrusted.added, untrusted.removed, untrusted.off], [NOT_COUNTED, null, true]);
  assert.match(untrusted.tip, /Restricted Mode/);
  assert.equal(untrusted.aria, untrusted.tip, 'the dash has no figures to read: the explanation is its name');
  assert.match(offView('outside').tip, /not open in this window/);
  assert.notEqual(offView('outside').tip, untrusted.tip);
  assert.throws(() => offView('ok'), /unknown copy key/);
});
