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

test('border: one edge in every permission mode, a step stronger only while the box has focus (owner, 2026-12-24)', () => {
  assert.equal(logic.borderOf(true), 'focus');
  assert.equal(logic.borderOf(false), 'rest');
  assert.equal(logic.borderOf(undefined), 'rest');
});

test('ring: tone at 79, 80, 94 and 95 percent; visible from the threshold; unknown figures give no percent', () => {
  assert.deepEqual([79, 80, 94, 95, 100].map(logic.contextNote), ['', 'cmp.ctx.filling', 'cmp.ctx.filling', 'cmp.ctx.almostFull', 'cmp.ctx.almostFull']);
  assert.equal(logic.percentUsed(50, 200), 25);
  assert.equal(logic.percentUsed(199999, 200000), 99);
  assert.equal(logic.percentUsed(300000, 200000), 100);
  for (const bad of [[undefined, 10], [10, 0], [-1, 10], [NaN, 10], [10, Infinity]]) assert.equal(logic.percentUsed(...bad), undefined);
  assert.equal(logic.ringVisible(0), true);
  assert.equal(logic.ringVisible(1), true);
  assert.equal(logic.ringVisible(29, 30), false);
  assert.equal(logic.ringVisible(30, 30), true);
  assert.equal(logic.ringVisible(undefined), false);
  assert.equal(logic.ringVisible(30, 25), true);
});

test('compact is blocked only for an ended or read-only session; a running turn queues it instead (FC-CMP-14, owner rule 2026-12-22)', () => {
  assert.equal(logic.compactBlocked({ working: false, live: true, readOnly: false }), undefined);
  assert.equal(logic.compactBlocked({ working: true, live: true, readOnly: false }), undefined);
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

test('picture tokens: the CLI form, the numbers in order, and insertion with a space before it only where a word touches it and always one after', () => {
  assert.equal(logic.imageToken(3), '[Image #3]');
  assert.deepEqual(logic.tokenNumbers('a [Image #2] b [Image #1] [Image #2] [Image #x] [image #4]'), [2, 1, 2]);
  assert.deepEqual(logic.tokenNumbers(''), []);
  assert.deepEqual(logic.insertToken('', 0, 0, 1), { text: '[Image #1] ', caret: 11, replaceEnd: 0 }, 'a space after it always');
  assert.deepEqual(logic.insertToken('ab', 2, 2, 1), { text: 'ab [Image #1] ', caret: 14, replaceEnd: 2 });
  assert.deepEqual(logic.insertToken('ab cd', 3, 3, 2), { text: 'ab [Image #2] cd', caret: 14, replaceEnd: 3 });
  assert.deepEqual(logic.insertToken('ab cd', 2, 2, 2), { text: 'ab [Image #2] cd', caret: 14, replaceEnd: 3 }, 'a space before is added where a word touches it; the plain space after the caret is the one after the token');
  assert.deepEqual(logic.insertToken('ab\ncd', 3, 3, 2), { text: 'ab\n[Image #2] cd', caret: 14, replaceEnd: 3 });
  assert.deepEqual(logic.insertToken('abcd', 1, 3, 1), { text: 'a [Image #1] d', caret: 13, replaceEnd: 3 }, 'a selection is replaced');
});

test('escapeAction: a popover closes first, then a running turn stops; a held key, composing, another overlay and a handled key do nothing', () => {
  const base = { popOpen: false, working: true, canStop: true, repeat: false, composing: false, overlay: false, handled: false };
  assert.equal(logic.escapeAction(base), 'stop');
  assert.equal(logic.escapeAction({ ...base, popOpen: true }), 'close');
  assert.equal(logic.escapeAction({ ...base, popOpen: true, working: false }), 'close');
  assert.equal(logic.escapeAction({ ...base, canStop: false }), 'cannotStop', 'a turn this panel cannot stop is said, never silent');
  assert.equal(logic.escapeAction({ ...base, sinceArmed: 10 }), 'stop', 'while working a quick second press stops again, it never rewinds');
  for (const stop of ['repeat', 'composing', 'overlay', 'handled']) {
    assert.equal(logic.escapeAction({ ...base, [stop]: true }), '', stop);
    assert.equal(logic.escapeAction({ ...base, popOpen: true, [stop]: true }), '', `${stop} with a popover`);
    assert.equal(logic.escapeAction({ ...base, working: false, sinceArmed: 100, [stop]: true }), '', `${stop} on an armed idle press`);
  }
});

test('escapeAction when idle: the first press arms; a second within DOUBLE_ESC_MS opens rewind on an empty box and clears a draft (CLI Esc + Esc)', () => {
  const idle = { popOpen: false, working: false, canStop: true, repeat: false, composing: false, overlay: false, handled: false };
  assert.equal(logic.DOUBLE_ESC_MS, 800);
  assert.equal(logic.escapeAction(idle), 'arm');
  assert.equal(logic.escapeAction({ ...idle, canStop: false }), 'arm', 'a session this panel cannot stop still rewinds');
  for (const [since, want] of [[0, 'rewind'], [1, 'rewind'], [799, 'rewind'], [800, 'rewind'], [801, 'arm'], [5000, 'arm'], [-1, 'arm'], [NaN, 'arm'], [undefined, 'arm'], [Infinity, 'arm'], [null, 'arm']]) {
    assert.equal(logic.escapeAction({ ...idle, sinceArmed: since }), want, `empty box, ${since} ms`);
    assert.equal(logic.escapeAction({ ...idle, hasText: true, sinceArmed: since }), want === 'rewind' ? 'clear' : 'arm', `draft, ${since} ms`);
  }
  assert.equal(logic.escapeAction({ ...idle, popOpen: true, sinceArmed: 100 }), 'close', 'an open popover still goes first');
});

test('isCommandChord: Ctrl+K or Cmd+K only, either case, no other modifier', () => {
  assert.equal(logic.isCommandChord({ key: 'k', ctrlKey: true }), true);
  assert.equal(logic.isCommandChord({ key: 'K', metaKey: true }), true);
  for (const init of [{ key: 'k' }, { key: 'k', ctrlKey: true, metaKey: true }, { key: 'k', ctrlKey: true, shiftKey: true }, { key: 'k', metaKey: true, altKey: true }, { key: 'l', ctrlKey: true }]) {
    assert.equal(logic.isCommandChord(init), false, JSON.stringify(init));
  }
});

test('picture tokens are atomic for the delete keys: a key that reaches into a token takes the whole token; a selection that touches one grows over it; other keys are left to the browser', () => {
  const text = 'see [Image #2] and [Image #10] x';
  // Backspace and Delete, caret at the end, at the start and inside a token.
  assert.deepEqual(logic.atomicRange(text, 14, 14, 'Backspace', false), { start: 4, end: 15 }, 'at the end: the token and the space before and after meet, so one goes');
  assert.deepEqual(logic.atomicRange(text, 4, 4, 'Delete', false), { start: 4, end: 15 });
  assert.deepEqual(logic.atomicRange(text, 9, 9, 'Backspace', false), { start: 4, end: 15 }, 'inside');
  assert.deepEqual(logic.atomicRange(text, 9, 9, 'Delete', true), { start: 4, end: 15 }, 'Ctrl+Delete inside');
  assert.equal(logic.atomicRange(text, 15, 15, 'Backspace', false), null, 'after the space that follows a token: the space goes first, as usual');
  assert.equal(logic.atomicRange(text, 3, 3, 'Backspace', false), null, 'a plain letter');
  assert.equal(logic.atomicRange(text, 0, 0, 'Backspace', false), null);
  assert.equal(logic.atomicRange(text, text.length, text.length, 'Delete', false), null);
  assert.deepEqual(logic.atomicRange('[Image #1]', 10, 10, 'Backspace', false), { start: 0, end: 10 });
  assert.deepEqual(logic.atomicRange('a[Image #1]b', 11, 11, 'Backspace', false), { start: 1, end: 11 }, 'no spaces beside it: nothing extra goes');
  // Ctrl+Backspace: the word before the caret reaches into the token.
  assert.deepEqual(logic.atomicRange('hi [Image #2] ', 14, 14, 'Backspace', true), { start: 3, end: 14 }, 'caret after the space after the token');
  assert.deepEqual(logic.atomicRange('hi there ', 9, 9, 'Backspace', true), null, 'a word with no token');
  assert.deepEqual(logic.atomicRange('[Image #1] [Image #2] ', 22, 22, 'Backspace', true), { start: 11, end: 22 }, 'only the nearest token');
  // A selection: grown over every token it touches, any key.
  assert.deepEqual(logic.atomicRange(text, 6, 12, 'Backspace', false), { start: 4, end: 14 });
  assert.equal(logic.atomicRange(text, 0, 3, 'Delete', false), null, 'a selection with no token');
  assert.deepEqual(logic.growOverTokens(text, 6, 7), { start: 4, end: 14, touched: true });
  assert.deepEqual(logic.growOverTokens(text, 14, 19), { start: 14, end: 19, touched: false }, 'a selection that only meets the edge of a token');
  assert.deepEqual(logic.growOverTokens(text, 10, 22), { start: 4, end: 30, touched: true }, 'from inside one token to inside another');
  assert.deepEqual(logic.tokenSpans('[Image #1] [Image #22]').map((s) => [s.start, s.end, s.n]), [[0, 10, 1], [11, 22, 22]]);
});

test('the context pie ends at the exact share: nothing at 0, a gap at 97 and 99, a closed circle only at 100', () => {
  assert.deepEqual(logic.piePaths(0), { arc: '', wedge: '' });
  assert.equal(logic.piePaths(25).arc, 'M8.5 1A7.5 7.5 0 0 1 16 8.5');
  assert.equal(logic.piePaths(25).wedge, 'M8.5 8.5L8.5 1.5A7 7 0 0 1 15.5 8.5Z');
  assert.equal(logic.piePaths(50).arc, 'M8.5 1A7.5 7.5 0 0 1 8.5 16');
  assert.equal(logic.piePaths(100).arc, 'M8.5 1A7.5 7.5 0 0 1 8.5 16A7.5 7.5 0 0 1 8.5 1');
  assert.equal(logic.piePaths(100).wedge, 'M8.5 1.5A7 7 0 0 1 8.5 15.5A7 7 0 0 1 8.5 1.5Z');
  for (const percent of [1, 87, 97, 99]) {
    const end = logic.piePaths(percent).arc.split(' ').slice(-2).map(Number);
    const turned = ((Math.atan2(end[0] - 8.5, 8.5 - end[1]) / (2 * Math.PI)) * 100 + 100) % 100;
    assert.ok(Math.abs(turned - percent) < 0.05, `${percent} % ends at ${turned}`);
    assert.equal(logic.piePaths(percent).arc.includes(` 0 ${percent > 50 ? 1 : 0} 1 `), true, `${percent} % large-arc flag`);
  }
});
