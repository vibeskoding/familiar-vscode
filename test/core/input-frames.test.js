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

test('the fixed keys are exactly Esc, Ctrl+U, Enter and Shift+Tab; there is no Ctrl+C, Ctrl+D, Ctrl+Z, Left, Up or Backspace', () => {
  assert.deepEqual(Object.values(frames.KEYS).sort(), ['\u0015', '\r', '\u001b', '\u001b[Z'].sort());
  for (const forbidden of ['\u0003', '\u0004', '\u001a', '\u001b[D', '\u001b[A', '\u0018\u0013']) assert.equal(frames.isKnownFrame(forbidden), false);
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

test('rewind is Esc twice as two writes, each a known frame, with a gap inside the double-press window', () => {
  assert.deepEqual([...frames.REWIND], ['\u001b', '\u001b']);
  for (const piece of frames.REWIND) assert.equal(frames.isKnownFrame(piece), true);
  assert.ok(frames.REWIND_GAP_MS > 0 && frames.REWIND_GAP_MS < 500);
});

test('a text that ends in an @ mention gets a space, so Enter submits instead of picking a file completion', () => {
  for (const text of ['@/tmp/a.png', 'look\n@/tmp/a.png', 'look\n@"/tmp/with space.png"', 'see @src']) {
    assert.equal(frames.pasteFrame(text), `${frames.PASTE_START}${text} ${frames.PASTE_END}${frames.CR}`, text);
  }
  for (const text of ['hello', '@/tmp/a.png\nlook', 'mail a@b.example', 'at @ the end @']) {
    assert.equal(frames.pasteFrame(text), `${frames.PASTE_START}${text}${frames.PASTE_END}${frames.CR}`, text);
  }
});
