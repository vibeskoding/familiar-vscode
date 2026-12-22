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

test('pasteFrame refuses empty text, only controls, only blanks, and a text over 102,400 bytes', () => {
  for (const text of ['', '\u0001\u0002', '   \n\t', undefined]) assert.equal(frames.pasteFrame(text), undefined);
  assert.ok(frames.pasteFrame('a'.repeat(102400)));
  assert.equal(frames.pasteFrame('a'.repeat(102401)), undefined);
});

test('the fixed keys are exactly Esc, Ctrl+U, Enter and Shift+Tab; there is no Ctrl+C, Ctrl+D, Ctrl+Z or Left', () => {
  assert.deepEqual(Object.values(frames.KEYS).sort(), ['\u0015', '\r', '\u001b', '\u001b[Z'].sort());
  for (const forbidden of ['\u0003', '\u0004', '\u001a', '\u001b[D']) assert.equal(frames.isKnownFrame(forbidden), false);
});

test('isKnownFrame accepts the keys and well-formed paste frames only', () => {
  for (const key of Object.values(frames.KEYS)) assert.equal(frames.isKnownFrame(key), true);
  assert.equal(frames.isKnownFrame(frames.pasteFrame('/context')), true);
  assert.equal(frames.isKnownFrame('/exit\r'), false);
  assert.equal(frames.isKnownFrame('/exit'), false);
  assert.equal(frames.isKnownFrame('\u001b[200~x\u001b[201~\u001b[201~\r'), false);
  assert.equal(frames.isKnownFrame('\u001b[200~x\u0003\u001b[201~\r'), false);
  assert.equal(frames.isKnownFrame(''), false);
});
