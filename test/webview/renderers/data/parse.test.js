'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDelimited, parseTable } = require('../../../../src/webview/renderers/data/parse');
const { windowOf, MAX_PIXELS } = require('../../../../src/webview/renderers/data/virtual');

test('CSV: quotes, doubled quotes, separators and line breaks inside quotes, CRLF, BOM, Unicode', () => {
  assert.deepEqual(parseDelimited('\uFEFFa,b\r\n"x,y","he said ""hi"""\r\n"two\nlines",é😀\n', ',', true), [['a', 'b'], ['x,y', 'he said "hi"'], ['two\nlines', 'é😀']]);
});

test('CSV: empty fields, a trailing separator, a blank line, a stray quote, text after a closing quote', () => {
  assert.deepEqual(parseDelimited(',,\n', ',', true), [['', '', '']]);
  assert.deepEqual(parseDelimited('a,', ',', true), [['a', '']]);
  assert.deepEqual(parseDelimited('a\n\nb', ',', true), [['a'], [''], ['b']]);
  assert.deepEqual(parseDelimited('a"b,"c"d', ',', true), [['a"b', 'cd']]);
  assert.deepEqual(parseDelimited('', ',', true), []);
});

test('TSV: tabs separate, quotes are plain text', () => {
  assert.deepEqual(parseDelimited('"a"\tb,c\n', '\t', false), [['"a"', 'b,c']]);
});

test('errors: an unclosed quote and a text with no row', () => {
  assert.throws(() => parseTable('a,"b', 'csv'), /not closed/);
  assert.throws(() => parseTable('', 'csv'), /no row/);
});

test('parseTable: header, ragged rows and the widest row give the column count; a large text is parsed whole', () => {
  assert.equal(parseTable('a,b\n1,2,3\n4', 'csv').columns, 3);
  const big = `h1,h2\n${Array.from({ length: 200000 }, (_, i) => `${i},x`).join('\n')}`;
  assert.equal(parseTable(big, 'csv').rows.length, 200000);
});

test('windowOf: only the rows on screen and a margin; the ends are exact; a list taller than a browser lays out still reaches its last row', () => {
  const base = { view: 220, rowHeight: 22, count: 1000 };
  assert.deepEqual(windowOf({ ...base, scrollTop: 0 }), { first: 0, last: 27, top: 0, bottom: (1000 - 27) * 22 });
  const end = windowOf({ ...base, scrollTop: 22 * 1000 - 220 });
  assert.equal(end.last, 1000);
  assert.equal(end.bottom, 0);
  assert.deepEqual(windowOf({ ...base, count: 0, scrollTop: 0 }), { first: 0, last: 0, top: 0, bottom: 0 });
  const huge = windowOf({ view: 220, rowHeight: 22, count: 5e6, scrollTop: MAX_PIXELS - 220 });
  assert.equal(huge.last, 5e6);
  assert.ok(huge.top + (huge.last - huge.first) * 22 + huge.bottom <= MAX_PIXELS);
});
