'use strict';
// The composer's pure rules (media/panel/composer-logic.js through src/core/composer-logic.js): sanitising, the 102,400-byte limit
// (FC-CMP-15, examples CMP-A and CMP-B), the send, stop and queue buttons, the border rule, the ring, the footer overflow and the menu filter.
const test = require('node:test');
const assert = require('node:assert/strict');
const logic = require('../../src/core/composer-logic');


test('sanitize keeps LF and TAB and unicode, drops every other C0, DEL and C1 control', () => {
  assert.equal(logic.sanitize('a\tb\nc'), 'a\tb\nc');
  assert.equal(logic.sanitize('\u0000a\u0001\u0008b\u000b\u000c\u001b[201~c\u007f\u0080d\u009fe'), 'ab[201~cde');
  assert.equal(logic.sanitize('\u65e5\u672c \ud83d\ude00 \u05e9\u05dc\u05d5\u05dd e\u0301'), '\u65e5\u672c \ud83d\ude00 \u05e9\u05dc\u05d5\u05dd e\u0301');
  assert.equal(logic.sanitize('one\r\ntwo\rthree'), 'one\ntwo\nthree');
  assert.equal(logic.sanitize(undefined), '');
  assert.equal(logic.sanitize(null), '');
});

test('sanitize removes an embedded paste terminator so a message cannot close its own paste', () => {
  const clean = logic.sanitize('x\u001b[201~/exit\r');
  assert.ok(!clean.includes('\u001b'));
});

test('mentionToken quotes a path with a space, an @ or a quote the way the CLI reads it (checked on the real CLI); a path with a double quote is sent as plain text; nothing is refused', () => {
  assert.equal(logic.mentionToken('src/a.js'), '@src/a.js');
  assert.equal(logic.mentionToken('my docs/a b.txt'), '@"my docs/a b.txt"');
  assert.equal(logic.mentionToken('/home/u/dl/invoice @/x .pdf'), '@"/home/u/dl/invoice @/x .pdf"');
  assert.equal(logic.mentionToken('x@y.txt'), '@"x@y.txt"');
  assert.equal(logic.mentionToken('/tmp/we"ird name.txt'), '/tmp/we"ird name.txt');
});

test('no size limit: a message of any length is sanitised and kept whole', () => {
  const big = 'a'.repeat(5 * 1024 * 1024);
  assert.equal(logic.sanitize(big).length, big.length);
});

test('buttons: send, stop and queue by state (FC-SND-02, 03, 07, 08)', () => {
  const base = { hasText: false, working: false, sendable: true };
  assert.deepEqual(logic.buttons(base), { send: 'disabled', stop: 'off', queue: 'off' });
  assert.deepEqual(logic.buttons({ ...base, hasText: true }), { send: 'enabled', stop: 'off', queue: 'off' });
  assert.deepEqual(logic.buttons({ ...base, working: true }), { send: 'off', stop: 'enabled', queue: 'off' });
  assert.deepEqual(logic.buttons({ ...base, working: true, hasText: true }), { send: 'off', stop: 'enabled', queue: 'enabled' });
  assert.deepEqual(logic.buttons({ ...base, hasText: true, sendable: false }), { send: 'disabled', stop: 'off', queue: 'off' });
  assert.deepEqual(logic.buttons({ ...base, working: true, hasText: true, sendable: false }), { send: 'off', stop: 'disabled', queue: 'disabled' });
});

test('border: danger in bypass and accent in auto only while the box has focus, otherwise neutral (FC-CMP-10, LC-217)', () => {
  assert.equal(logic.borderOf('bypassPermissions', true), 'danger');
  assert.equal(logic.borderOf('bypassPermissions', false), 'neutral');
  assert.equal(logic.borderOf('auto', true), 'accent');
  assert.equal(logic.borderOf('auto', false), 'neutral');
  for (const mode of ['default', 'acceptEdits', 'plan', undefined, 'constructor']) assert.equal(logic.borderOf(mode, true), 'neutral');
});

test('ring: tone at 79, 80, 94 and 95 percent; visible from the threshold; unknown figures give no percent', () => {
  assert.equal(logic.ringTone(79), 'neutral');
  assert.equal(logic.ringTone(80), 'warning');
  assert.equal(logic.ringTone(94), 'warning');
  assert.equal(logic.ringTone(95), 'danger');
  assert.equal(logic.percentUsed(50, 200), 25);
  assert.equal(logic.percentUsed(199999, 200000), 99);
  assert.equal(logic.percentUsed(300000, 200000), 100);
  for (const bad of [[undefined, 10], [10, 0], [-1, 10], [NaN, 10], [10, Infinity]]) assert.equal(logic.percentUsed(...bad), undefined);
  assert.equal(logic.ringVisible(49), false);
  assert.equal(logic.ringVisible(50), true);
  assert.equal(logic.ringVisible(undefined), false);
  assert.equal(logic.ringVisible(30, 25), true);
});

test('compact is blocked while working and for an ended or read-only session (FC-CMP-14)', () => {
  assert.equal(logic.compactBlocked({ working: false, live: true, readOnly: false }), undefined);
  assert.equal(logic.compactBlocked({ working: true, live: true, readOnly: false }), 'busy');
  assert.equal(logic.compactBlocked({ working: false, live: false, readOnly: false }), 'off');
  assert.equal(logic.compactBlocked({ working: true, live: true, readOnly: true }), 'off');
});

test('footer overflow moves clock text, model text, ring and commands, in that order, and never the others (FC-CMP-11)', () => {
  const widths = { add: 26, commands: 26, agents: 60, ring: 18, model: 90, clock: 40, mode: 80, send: 26 };
  const total = Object.values(widths).reduce((a, b) => a + b, 0) + 7 * 8;
  assert.deepEqual(logic.overflow({ available: total, widths }), []);
  assert.deepEqual(logic.overflow({ available: total - 1, widths }), ['clock']);
  assert.deepEqual(logic.overflow({ available: total - 40 - 8 + 26 + 8 - 1, widths }).slice(0, 2), ['clock', 'model']);
  const tiny = logic.overflow({ available: 10, widths });
  assert.deepEqual(tiny, ['clock', 'model', 'ring', 'commands']);
  assert.ok(!tiny.includes('add') && !tiny.includes('mode') && !tiny.includes('send') && !tiny.includes('agents'));
});

test('footer overflow ignores items that are not drawn (width 0)', () => {
  const widths = { add: 26, commands: 26, agents: 0, ring: 0, model: 90, clock: 0, mode: 80, send: 26 };
  assert.deepEqual(logic.overflow({ available: 1000, widths }), []);
  assert.deepEqual(logic.overflow({ available: 230, widths }), ['model']);
});

test('matches: words anywhere, separators and case ignored (FC-MNU-06)', () => {
  assert.equal(logic.matches('', 'Compact conversation'), true);
  assert.equal(logic.matches('conv comp', 'Compact conversation'), true);
  assert.equal(logic.matches('output style', 'output-style Reply format'), true);
  assert.equal(logic.matches('OUTPUTSTYLE', 'output-style'), true);
  assert.equal(logic.matches('xyz', 'Compact conversation'), false);
  assert.equal(logic.matches('  ', 'anything'), true);
  assert.equal(logic.matches('caf\u00e9', 'Caf\u00e9 menu'), true);
});

test('mentionAt finds the @ word before the caret only at a word start', () => {
  assert.deepEqual(logic.mentionAt('see @src/ma', 11), { start: 4, query: 'src/ma' });
  assert.deepEqual(logic.mentionAt('@', 1), { start: 0, query: '' });
  assert.equal(logic.mentionAt('mail me@example.com', 19), undefined);
  assert.equal(logic.mentionAt('see @src and more', 17), undefined);
  assert.deepEqual(logic.mentionAt('a\n@b', 4), { start: 2, query: 'b' });
});

test('slash helpers: the menu opens for a slash word without a space; parts split name and rest', () => {
  assert.equal(logic.isSlashStart('/'), true);
  assert.equal(logic.isSlashStart('/comp'), true);
  assert.equal(logic.isSlashStart('/compact now'), false);
  assert.equal(logic.isSlashStart('a/b'), false);
  assert.equal(logic.isSlashStart('//x'), false);
  assert.deepEqual(logic.slashParts('/add-dir /tmp/x y'), { name: 'add-dir', rest: '/tmp/x y' });
  assert.deepEqual(logic.slashParts('/context'), { name: 'context', rest: '' });
  assert.equal(logic.slashParts('hello /x'), undefined);
});

test('sanitize removes the invisible Unicode tag characters (text a model reads and a person cannot) and keeps bidi and zero-width characters, which hiddenChars reports', () => {
  assert.equal(logic.sanitize('a\u{E0041}\u{E0042}\u{E007F}b'), 'ab');
  assert.equal(logic.sanitize('x\u202Ey\u200Bz'), 'x\u202Ey\u200Bz');
  assert.deepEqual(logic.hiddenChars('x\u202Ey\u200Bz\u202E'), ['U+202E', 'U+200B']);
  assert.deepEqual(logic.hiddenChars('plain text \u00e9\u65e5'), []);
  assert.equal(logic.hiddenChars('\u200B\u200C\u200D\u2060\uFEFF\u202A\u202B').length, 5, 'at most five');
});

test('formatCount follows the figure rules: exact below 1,000, one decimal to 9,949, whole thousands, then millions', () => {
  const cases = [[0, '0'], [999, '999'], [1000, '1k'], [1234, '1.2k'], [6650, '6.7k'], [9949, '9.9k'], [9950, '10k'], [26000, '26k'], [168000, '168k'], [999499, '999k'], [999500, '1M'], [1000000, '1M'], [1234000, '1.2M'], [-5, '0'], [NaN, '0'], [undefined, '0']];
  for (const [n, text] of cases) assert.equal(logic.formatCount(n), text, String(n));
});

test('picture tokens: the CLI form, the numbers in order, and insertion with a space only where a word touches the token', () => {
  assert.equal(logic.imageToken(3), '[Image #3]');
  assert.deepEqual(logic.tokenNumbers('a [Image #2] b [Image #1] [Image #2] [Image #x] [image #4]'), [2, 1, 2]);
  assert.deepEqual(logic.tokenNumbers(''), []);
  assert.deepEqual(logic.insertToken('', 0, 0, 1), { text: '[Image #1]', caret: 10 });
  assert.deepEqual(logic.insertToken('ab', 2, 2, 1), { text: 'ab [Image #1]', caret: 13 });
  assert.deepEqual(logic.insertToken('ab cd', 3, 3, 2), { text: 'ab [Image #2] cd', caret: 14 });
  assert.deepEqual(logic.insertToken('ab cd', 2, 2, 2), { text: 'ab [Image #2] cd', caret: 13 }, 'a space before is kept, none doubled');
  assert.deepEqual(logic.insertToken('ab\ncd', 3, 3, 2), { text: 'ab\n[Image #2] cd', caret: 14 });
  assert.deepEqual(logic.insertToken('abcd', 1, 3, 1), { text: 'a [Image #1] d', caret: 13 }, 'a selection is replaced');
});

test('escapeAction: a popover closes first, then a running turn stops; a held key, composing, another overlay and a handled key do nothing', () => {
  const base = { popOpen: false, working: true, canStop: true, repeat: false, composing: false, overlay: false, handled: false };
  assert.equal(logic.escapeAction(base), 'stop');
  assert.equal(logic.escapeAction({ ...base, popOpen: true }), 'close');
  assert.equal(logic.escapeAction({ ...base, popOpen: true, working: false }), 'close');
  assert.equal(logic.escapeAction({ ...base, working: false }), '');
  assert.equal(logic.escapeAction({ ...base, canStop: false }), '');
  for (const stop of ['repeat', 'composing', 'overlay', 'handled']) {
    assert.equal(logic.escapeAction({ ...base, [stop]: true }), '', stop);
    assert.equal(logic.escapeAction({ ...base, popOpen: true, [stop]: true }), '', `${stop} with a popover`);
  }
});

test('isCommandChord: Ctrl+K or Cmd+K only, either case, no other modifier', () => {
  assert.equal(logic.isCommandChord({ key: 'k', ctrlKey: true }), true);
  assert.equal(logic.isCommandChord({ key: 'K', metaKey: true }), true);
  for (const init of [{ key: 'k' }, { key: 'k', ctrlKey: true, metaKey: true }, { key: 'k', ctrlKey: true, shiftKey: true }, { key: 'k', metaKey: true, altKey: true }, { key: 'l', ctrlKey: true }]) {
    assert.equal(logic.isCommandChord(init), false, JSON.stringify(init));
  }
});
