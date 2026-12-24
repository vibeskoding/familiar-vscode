'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { visibleText, visibleLine, visibleInput, visibleInputLine } = require('../../src/core/visible-text');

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

test('characters that draw nothing are visible too: soft hyphen, tag characters, fillers, joiners; emoji, a keycap and braille stay', () => {
  assert.equal(visibleText('r­m \u{E0041}\u{E007F}͏ᅟㅤﾠ᠎⁥⁪￹'),
    'r<U+00AD>m <U+E0041><U+E007F><U+034F><U+115F><U+3164><U+FFA0><U+180E><U+2065><U+206A><U+FFF9>');
  assert.equal(visibleText('a️ b\ud800'), 'a<U+FE0F> b<U+D800>', 'a variation selector after no emoji, and a lone surrogate');
  assert.equal(visibleText('✔️ ⚠️ 1️⃣ ⠀⣿'), '✔️ ⚠️ 1️⃣ ⠀⣿');
});

test('in what a person approves the braille blank is shown too; in output it stays, as program drawings are made of it', () => {
  assert.equal(visibleInput('rm⠀-rf\n\u001b'), 'rm<U+2800>-rf\n<U+001B>');
  assert.equal(visibleInputLine('a⠀\nb'), 'a<U+2800> b');
  assert.equal(visibleText('⠀⣿'), '⠀⣿');
});
