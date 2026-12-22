'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { visibleText, visibleLine } = require('../../src/core/visible-text');

test('terminal escapes, other controls, DEL and C1 controls become visible tokens; tabs and line feeds stay', () => {
  assert.equal(visibleText('\u001b[31mred\u001b[0m'), '<U+001B>[31mred<U+001B>[0m');
  assert.equal(visibleText('a\tb\nc'), 'a\tb\nc');
  assert.equal(visibleText('\u0000\u0007\u007f\u0085\u009b'), '<U+0000><U+0007><U+007F><U+0085><U+009B>');
});

test('bidirectional formatting, zero-width and separator characters are visible (the right-to-left override of a file name)', () => {
  assert.equal(visibleText('/w/report\u202Efdp.exe'), '/w/report<U+202E>fdp.exe');
  assert.equal(visibleText('a\u2066b\u2069\u200b\u200d\ufeff\u2028\u2029\u061c'), 'a<U+2066>b<U+2069><U+200B><U+200D><U+FEFF><U+2028><U+2029><U+061C>');
});

test('a carriage return and line feed pair is one line break; a lone carriage return is visible; odd input is text', () => {
  assert.equal(visibleText('a\r\nb\rc'), 'a\nb<U+000D>c');
  assert.equal(visibleText(undefined), '');
  assert.equal(visibleText(null), '');
  assert.equal(visibleText(42), '42');
  assert.equal(visibleText('日本語 😀 é'), '日本語 😀 é');
});

test('visibleLine: one line, breaks and tabs become single spaces', () => {
  assert.equal(visibleLine('a\n\tb\u202e'), 'a b<U+202E>');
});
