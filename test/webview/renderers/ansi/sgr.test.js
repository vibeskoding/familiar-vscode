'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runs, hasSgr } = require('../../../../src/webview/renderers/ansi/sgr');
const { visibleText } = require('../../../../src/core/visible-text');

const styled = (text) => runs(text).map((run) => [run.text, run.style]);

test('ansi: named, bright, background and flags, reset and partial reset', () => {
  assert.deepEqual(styled('a\x1b[31mb\x1b[1;4;92;44mc\x1b[22;24;39md\x1b[0me\x1b[31m\x1b[mf'), [
    ['a', {}], ['b', { fg: 'red' }], ['c', { fg: 'bright-green', bold: true, underline: true, bg: 'blue' }], ['d', { bg: 'blue' }], ['e', {}], ['f', {}],
  ]);
});

test('ansi: the token the host writes for the escape is read like the escape', () => {
  assert.deepEqual(styled(visibleText('\x1b[32mok\x1b[0m done')), [['ok', { fg: 'green' }], [' done', {}]]);
});

test('ansi: 256 and true colours, semicolon and colon forms, with bad values ignored', () => {
  assert.deepEqual(runs('\x1b[38;5;9mx')[0].style, { fg: 'bright-red' });
  assert.deepEqual(runs('\x1b[38;5;196mx')[0].style, { fg: [255, 0, 0] });
  assert.deepEqual(runs('\x1b[48;5;232mx')[0].style, { bg: [8, 8, 8] });
  assert.deepEqual(runs('\x1b[38;2;1;2;3;1mx')[0].style, { fg: [1, 2, 3], bold: true });
  assert.deepEqual(runs('\x1b[38:2::1:2:3mx')[0].style, { fg: [1, 2, 3] });
  for (const bad of ['38;2;256;0;0', '38;2;1;2', '38;5;300', '38', '38;9;1', '999']) assert.deepEqual(runs(`\x1b[${bad}mx`)[0].style, {}, bad);
});

test('ansi: other sequences and conceal never hide text', () => {
  const other = '\x1b[2J\x1b[K\x1b]0;title\x07';
  assert.equal(hasSgr(other), false);
  assert.equal(runs(other)[0].text, other);
  assert.deepEqual(styled('\x1b[8msecret'), [['secret', {}]]);
  assert.equal(hasSgr('[31m is not one'), false);
  assert.deepEqual(runs(''), []);
});

test('ansi: many sequences, Unicode kept', () => {
  const out = runs('\x1b[31mé😀\x1b[0m'.repeat(20000));
  assert.equal(out.length, 20000);
  assert.equal(out[0].text, 'é😀');
});
