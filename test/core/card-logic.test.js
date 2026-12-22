'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const logic = require('../../src/core/card-logic');

const join = (parts) => parts.map((p) => (p.chip ? `[${p.chip}]` : p.text)).join('');

test('CRD-F: a right-to-left override becomes a chip and the text around it stays in written order', () => {
  assert.deepEqual(logic.segments('echo a\u202Eb'), [{ text: 'echo a' }, { chip: '202E' }, { text: 'b' }]);
});

test('every character of FC-CRD-10 is a chip with at least four hex digits, upper case', () => {
  const must = [
    ...Array.from({ length: 0x0a }, (_, i) => i), // C0 up to and including tab
    ...Array.from({ length: 0x20 - 0x0b }, (_, i) => 0x0b + i), // C0 after line feed (0x0d is a lone CR here)
    0x7f, ...Array.from({ length: 0x20 }, (_, i) => 0x80 + i), // DEL and C1
    0x61c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
    0x200b, 0x200c, 0x200d, 0x2060, 0xfeff, 0x2028, 0x2029,
  ];
  for (const code of must) {
    const [part, ...rest] = logic.segments(String.fromCodePoint(code));
    assert.deepEqual(part, { chip: code.toString(16).toUpperCase().padStart(4, '0') }, `U+${code.toString(16)}`);
    assert.equal(rest.length, 0);
  }
  assert.deepEqual(logic.segments('\u0000')[0], { chip: '0000' });
  assert.deepEqual(logic.segments('\t')[0], { chip: '0009' });
});

test('a line feed and a CR LF pair are real line breaks; a lone CR is a chip', () => {
  assert.equal(join(logic.segments('a\nb')), 'a\nb');
  assert.equal(join(logic.segments('a\r\nb')), 'a\nb');
  assert.equal(join(logic.segments('a\rb')), 'a[000D]b');
  assert.equal(join(logic.segments('a\r\r\nb')), 'a[000D]\nb');
  assert.equal(join(logic.segments('\r\n\r\n')), '\n\n');
});

test('characters beyond the contract list that also draw nothing are chips too, with five digits for a tag', () => {
  assert.deepEqual(logic.segments('\u{E0041}')[0], { chip: 'E0041' });
  assert.deepEqual(logic.segments('\u00AD')[0], { chip: '00AD' });
  assert.deepEqual(logic.segments('\u2063')[0], { chip: '2063' });
});

test('ordinary text is untouched: Unicode letters, emoji, accents, Arabic and CJK, spaces and quotes', () => {
  for (const text of ['plain text', 'héllo wörld', '日本語のテキスト', 'مرحبا بالعالم', '😀 emoji 👨‍👩‍👧', 'tab-free "quoted" \'text\' `code` $(x)', ' leading and trailing ', '']) {
    const parts = logic.segments(text);
    assert.equal(join(parts), text.replace(/\u200D/g, '[200D]'), text);
  }
});

test('the ZWJ inside an emoji sequence is shown as a chip (a hidden joiner can also hide text), not dropped', () => {
  assert.deepEqual(logic.segments('a\u200Db'), [{ text: 'a' }, { chip: '200D' }, { text: 'b' }]);
});

test('segments: adjacent chips, chips at the start and end, and no empty text parts', () => {
  assert.deepEqual(logic.segments('\u202E\u202Ea\u200B'), [{ chip: '202E' }, { chip: '202E' }, { text: 'a' }, { chip: '200B' }]);
  assert.deepEqual(logic.segments(''), []);
  assert.deepEqual(logic.segments(undefined), []);
  assert.deepEqual(logic.segments(null), []);
  assert.deepEqual(logic.segments(42), [{ text: '42' }]);
});

test('segments: linear on a long input (a 200,000 character command with a chip every 10th character)', () => {
  const text = 'abcdefghi\u202E'.repeat(20000);
  const started = process.hrtime.bigint();
  const parts = logic.segments(text);
  assert.equal(parts.length, 40000);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 1500);
});

test('optionForKey: only 1 to 9 within the count; Esc, letters, zero and multi-digit keys choose nothing', () => {
  assert.equal(logic.optionForKey('1', 4), 0);
  assert.equal(logic.optionForKey('4', 4), 3);
  assert.equal(logic.optionForKey('5', 4), -1);
  assert.equal(logic.optionForKey('9', 9), 8);
  for (const key of ['0', 'a', 'Escape', '10', '', undefined, 3]) assert.equal(logic.optionForKey(key, 4), -1, String(key));
});

test('needsBar: shows only while a pending card is out of view; the waiting count and the oldest target follow the pending cards', () => {
  const card = (pending, inView) => ({ pending, inView });
  assert.deepEqual(logic.needsBar([]), { show: false, waiting: 0, target: -1 });
  assert.deepEqual(logic.needsBar([card(false, false)]), { show: false, waiting: 0, target: -1 }, 'a resolved card out of view needs nobody');
  assert.deepEqual(logic.needsBar([card(true, true)]), { show: false, waiting: 1, target: 0 }, 'pending and in view: no bar');
  assert.deepEqual(logic.needsBar([card(true, false)]), { show: true, waiting: 1, target: 0 });
  assert.deepEqual(logic.needsBar([card(false, true), card(true, true), card(true, false)]), { show: true, waiting: 2, target: 1 });
});

test('maskOf: bit i is option i; an empty or all-set list', () => {
  assert.equal(logic.maskOf([]), 0);
  assert.equal(logic.maskOf([false, false]), 0);
  assert.equal(logic.maskOf([true, false, true]), 5);
  assert.equal(logic.maskOf(Array(12).fill(true)), 4095);
});
