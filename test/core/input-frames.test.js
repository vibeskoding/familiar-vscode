'use strict';
// The byte frames Familiar writes to a session terminal: one bracketed paste and CR, fixed keys, and nothing that detaches or ends a session.
const test = require('node:test');
const assert = require('node:assert/strict');
const frames = require('../../src/core/input-frames');

test('pasteFrame is one bracketed paste, the sanitised text, and CR', () => {
  assert.equal(frames.pasteFrame('hello\nworld'), '\u001b[200~hello\nworld\u001b[201~\r');
});

test('pasteFrame drops controls, so no ESC, Ctrl+C, Ctrl+D or Ctrl+Z can ride inside a paste', () => {
  const frame = frames.pasteFrame('a\u0003b\u0004c\u001ad\u001b[201~\u001b[Z');
  assert.equal(frame, '\u001b[200~abcd[201~[Z\u001b[201~\r');
  assert.equal(frame.slice(frames.PASTE_START.length, -(frames.PASTE_END.length + 1)).includes('\u001b'), false);
});

test('pasteFrame refuses only what is empty (nothing, controls, blanks); there is no size limit', () => {
  for (const text of ['', '\u0001\u0002', '   \n\t', undefined]) assert.equal(frames.pasteFrame(text), undefined);
  assert.ok(frames.pasteFrame('a'.repeat(102401)));
  assert.ok(frames.pasteFrame('a'.repeat(5 * 1024 * 1024)));
});

test('a long paste is written in pieces inside the one bracketed paste: start marker first, end marker and CR last, nothing lost, no surrogate pair split', () => {
  const text = 'x'.repeat(frames.CHUNK_CHARS - 1) + '\ud83d\ude00' + 'y'.repeat(70000);
  const parts = frames.pasteParts(text);
  assert.ok(parts.length > 2);
  assert.equal(parts.join(''), frames.pasteFrame(text));
  assert.ok(parts[0].startsWith(frames.PASTE_START));
  assert.ok(parts.at(-1).endsWith(`${frames.PASTE_END}${frames.CR}`));
  assert.equal(parts.filter((p) => p.includes(frames.PASTE_START)).length, 1);
  assert.ok(parts.every((p) => frames.isKnownFrame(p)));
  assert.ok(parts.every((p) => !/[\ud800-\udbff]$/.test(p.replace(frames.PASTE_END + frames.CR, ''))), 'no piece ends inside a pair');
  assert.deepEqual(frames.pasteParts('short'), [frames.pasteFrame('short')]);
  assert.equal(frames.pasteParts('   '), undefined);
});

test('the fixed keys are exactly Esc, Ctrl+U, Enter, Shift+Tab, Up (the rewind list) and Ctrl+X Ctrl+A (the plugin panel); there is no Ctrl+C, Ctrl+D, Ctrl+Z, Left, Down or Backspace', () => {
  assert.deepEqual(Object.values(frames.KEYS).sort(), ['\u0015', '\r', '\u001b', '\u001b[Z', '\u001b[A', '\u0018\u0001'].sort());
  for (const forbidden of ['\u0003', '\u0004', '\u001a', '\u001b[D', '\u001b[B', '\u0018', '\u0001', '\u0018\u0013', '\u0018\u000b', '\u0018\u0001\u0018\u0001']) assert.equal(frames.isKnownFrame(forbidden), false);
});

test('a click is one press and release of the left button on one cell, nothing else of the mouse', () => {
  assert.equal(frames.clickAt({ col: 12, row: 3 }), '\u001b[<0;12;3M\u001b[<0;12;3m');
  assert.equal(frames.isKnownFrame(frames.clickAt({ col: 1, row: 1 })), true);
  for (const bad of ['\u001b[<0;12;3M', '\u001b[<0;12;3M\u001b[<0;12;4m', '\u001b[<2;12;3M\u001b[<2;12;3m', '\u001b[<0;0;3M\u001b[<0;0;3m', '\u001b[<0;12;3M\u001b[<0;12;3m\r', '\u001b[<64;1;1M\u001b[<64;1;1m']) assert.equal(frames.isKnownFrame(bad), false, JSON.stringify(bad));
});

test('isKnownFrame accepts the keys and well-formed paste frames only', () => {
  for (const key of Object.values(frames.KEYS)) assert.equal(frames.isKnownFrame(key), true);
  assert.equal(frames.isKnownFrame(frames.pasteFrame('/context')), true);
  assert.equal(frames.isKnownFrame('/exit\r'), false);
  assert.equal(frames.isKnownFrame('/exit'), true, 'text without a marker is a piece of a chunked paste; a CR or any control never is');
  assert.equal(frames.isKnownFrame('\u001b[200~x\u001b[201~\u001b[201~\r'), false);
  assert.equal(frames.isKnownFrame('\u001b[200~x\u0003\u001b[201~\r'), false);
  assert.equal(frames.isKnownFrame(''), false);
});

test('a text that ends in an @ mention gets a space, so Enter submits instead of picking a file completion', () => {
  for (const text of ['@/tmp/a.png', 'look\n@/tmp/a.png', 'look\n@"/tmp/with space.png"', 'see @src']) {
    assert.equal(frames.pasteFrame(text), `${frames.PASTE_START}${text} ${frames.PASTE_END}${frames.CR}`, text);
  }
  for (const text of ['hello', '@/tmp/a.png\nlook', 'mail a@b.example', 'at @ the end @']) {
    assert.equal(frames.pasteFrame(text), `${frames.PASTE_START}${text}${frames.PASTE_END}${frames.CR}`, text);
  }
});

test('a text that ends in a backslash gets a space after it: the CLI reads a backslash before Enter as a new line (CLI 2.1.357)', () => {
  const body = (text) => frames.pasteFrame(text).slice(frames.PASTE_START.length, -(frames.PASTE_END.length + frames.CR.length));
  assert.equal(body('look in C:\\Users\\'), 'look in C:\\Users\\ ');
  assert.equal(body('/rename C:\\'), '/rename C:\\ ');
  assert.equal(body('see @C:\\Users\\'), 'see @C:\\Users\\ ', 'one space, also for a mention');
  assert.equal(body('a \\ b'), 'a \\ b', 'only at the end');
  assert.equal(body('done\\ '), 'done\\ ', 'it has its space already');
  assert.ok(frames.pasteParts(`${'x'.repeat(frames.CHUNK_CHARS)}\\`).at(-1).endsWith(`\\ ${frames.PASTE_END}${frames.CR}`), 'and at the end of a long one');
});

test('clearFrame is Ctrl+U once for a short line, and enough of them for several lines, a wrapped one, a wide one and a long text', () => {
  const presses = (text) => frames.clearFrame(text).length;
  for (const text of [undefined, '', 'hello', 'x'.repeat(20)]) assert.equal(frames.clearFrame(text), frames.KEYS.clearLine);
  // Seen on CLI 2.1.357: a line, its line break, the next line, each one press; a wrapped line one press for each row.
  assert.equal(presses('one\ntwo\nthree'), 5);
  assert.equal(presses('one\n\nfour'), 5);
  assert.ok(presses('word '.repeat(80)) >= Math.ceil(400 / 40) + 1, 'a box of 40 columns');
  assert.ok(presses('\u6587'.repeat(80)) >= 160 / 40 + 1, 'wide characters take two columns');
  assert.equal(presses('a\n'.repeat(900)), 1801);
  assert.equal(presses('a\n'.repeat(300000)), 2000, 'a long paste stands in the box as one placeholder');
  assert.ok(frames.isKnownFrame(frames.clearFrame('one\ntwo')) && frames.isClear(frames.clearFrame('one\ntwo')));
  assert.equal(frames.isKnownFrame('\u0015\u0004'), false);
  assert.equal(frames.isClear(frames.pasteFrame('x')) || frames.isClear(''), false);
});
