'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const text = require('../../src/core/text');

test('cleanDisplay: one clean line, controls and bidi overrides removed', () => {
  assert.equal(text.cleanDisplay('  a \n\t b  '), 'a b');
  assert.equal(text.cleanDisplay('red\u001b[31m text'), 'red[31m text', 'ESC is removed, the rest is plain text');
  assert.equal(text.cleanDisplay('a\u202eb\u2066c\u2069d'), 'abcd');
  assert.equal(text.cleanDisplay('a\u0000b\u007fc\u009fd'), 'abcd');
  assert.equal(text.cleanDisplay('日本語 \u0007 テスト 😀 ü'), '日本語 テスト 😀 ü');
  for (const empty of [undefined, null, '', '   ', '\n\u0007']) assert.equal(text.cleanDisplay(empty), '');
  assert.equal(text.cleanDisplay(42), '42');
});

test('N-8: invisible format characters are removed (zero width, bidi marks, word joiners, tags, soft hyphen); the joiners of emoji and scripts stay', () => {
  for (const cp of [0x200b, 0x200e, 0x200f, 0x061c, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x00ad, 0xe0000, 0xe0041, 0xe007f]) {
    assert.equal(text.cleanDisplay(`a${String.fromCodePoint(cp)}b`), 'ab', `U+${cp.toString(16).toUpperCase()}`);
  }
  assert.equal(text.cleanDisplay('a\ufeffb'), 'a b', 'a byte order mark is already whitespace: it becomes one space, not an invisible gap');
  assert.equal(text.cleanDisplay('\u200b\u200b'), '', 'a title of invisible characters is empty');
  assert.equal(text.cleanDisplay('ab\u200b' + 'x'.repeat(10), 3), 'abx', 'removal comes before the length cut');
  assert.equal(text.cleanDisplay('a\u200cb'), 'a\u200cb', 'ZWNJ is part of Persian and Indic words');
  assert.equal(text.cleanDisplay('👨\u200d💻'), '👨\u200d💻', 'ZWJ joins an emoji sequence');
  assert.equal(text.cleanDisplay('\u0645\u0631\u062d\u0628\u0627 \u200c\u0646'), '\u0645\u0631\u062d\u0628\u0627 \u200c\u0646');
  assert.equal(text.forNotice('x\u200b](command:y)'), 'x] (command:y)');
});

test('cleanDisplay: limit and limit +- 1, never splits a surrogate pair', () => {
  assert.equal(text.cleanDisplay('x'.repeat(199)).length, 199);
  assert.equal(text.cleanDisplay('x'.repeat(200)).length, 200);
  assert.equal(text.cleanDisplay('x'.repeat(201)).length, 200);
  assert.equal(text.cleanDisplay('ab😀', 3), 'ab', 'the emoji would be cut in half');
  assert.equal(text.cleanDisplay('ab😀', 4), 'ab😀');
  assert.equal(text.cleanDisplay('abc  ', 4), 'abc', 'trailing space after the cut is trimmed');
  assert.equal(text.cleanDisplay('hello', 3), 'hel');
});

test('sanitizeError: first line, redacted tokens, at most 300 characters', () => {
  assert.equal(text.sanitizeError(new Error('boom\nsecond line with detail')), 'boom');
  assert.equal(text.sanitizeError('\n\n  real message \nx'), 'real message');
  assert.equal(text.sanitizeError(undefined), '');
  assert.equal(text.sanitizeError(null), '');
  assert.equal(text.sanitizeError({}), '');
  for (const secret of ['sk-ant-api03-AbC_dEf-123', 'Bearer abc.def-ghi=', 'api_key=hunter2', 'API-KEY: hunter2', 'AKIAABCDEFGHIJKLMNOP', 'ghp_abcDEF123456', 'xoxb-123-abc', 'xoxp-1-2']) {
    const out = text.sanitizeError(new Error(`request failed for ${secret} (status 401)`));
    assert.ok(!out.includes(secret), `${secret} -> ${out}`);
    assert.match(out, /\[redacted\]/);
    assert.match(out, /status 401|request failed/);
  }
  assert.equal(text.sanitizeError(new Error('plain failure, no token')), 'plain failure, no token');
  assert.equal(text.sanitizeError(new Error('x'.repeat(299))).length, 299);
  assert.equal(text.sanitizeError(new Error('x'.repeat(300))).length, 300);
  assert.equal(text.sanitizeError(new Error('x'.repeat(301))).length, 300);
  assert.equal(text.sanitizeError(new Error('bad \u001b[31mred\u202e')), 'bad [31mred');
});

test('the regexes stay linear on adversarial input', () => {
  const nasty = `${'api_key='.repeat(40000)}${'a'.repeat(100000)}${'\n'.repeat(1000)}`;
  const t0 = process.hrtime.bigint();
  text.sanitizeError(nasty);
  text.cleanDisplay(nasty);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 1000, `took ${ms} ms`);
});

test('forNotice: a clean line in which no Markdown link can form', () => {
  const t = require('../../src/core/text');
  assert.equal(t.forNotice('[open](command:workbench.action.reloadWindow)'), '[open] (command:workbench.action.reloadWindow)');
  assert.equal(t.forNotice('a\u202eb\u001b[31m [x](https://e.example)'), 'ab[31m [x] (https://e.example)');
  assert.equal(t.forNotice('plain title'), 'plain title');
  // Whatever sits between the brackets and the parenthesis (a tab, a line break, a no-break space, an invisible character), no link forms.
  for (const gap of ['', '\t', '\n', '\u00a0', '\u200b', '\u2060']) assert.doesNotMatch(t.forNotice(`[x]${gap}(command:y)`), /\]\(/, JSON.stringify(gap));
  assert.equal(t.forNotice(undefined), '');
  assert.equal(t.forNotice('x'.repeat(300)).length, 200);
  assert.doesNotMatch(t.forNotice('](]( ]('), /\]\(/);
});

// ---------- wrapLines: tooltips wrap their own lines (VS Code would not wrap escaped text) ----------

const len = (s) => Array.from(s).length;

test('wrapLines breaks at spaces and keeps every line within its width; the first line can be narrower', () => {
  const lines = text.wrapLines('Please fix the login bug that happens when the user has a long name', { width: 20, firstWidth: 12 });
  assert.ok(len(lines[0]) <= 12, lines[0]);
  assert.ok(lines.slice(1).every((l) => len(l) <= 20), JSON.stringify(lines));
  assert.equal(lines.join(' '), 'Please fix the login bug that happens when the user has a long name', 'no word is lost or split');
});

test('wrapLines: a run without spaces breaks after a path separator or punctuation, else anywhere', () => {
  const path = '/home/someone/Developer/vibeskoding/familiar-vscode/.cache/test-vscode-abcdef/proj-a';
  const lines = text.wrapLines(path, { width: 30 });
  assert.equal(lines.join(''), path, 'nothing is added or lost');
  assert.ok(lines.every((l) => len(l) <= 30));
  assert.ok(lines.slice(0, -1).every((l) => /[/\-_.]$/.test(l)), `breaks after separators: ${JSON.stringify(lines)}`);
  const hex = 'a'.repeat(95);
  assert.deepEqual(text.wrapLines(hex, { width: 30 }).map(len), [30, 30, 30, 5], 'no break point: cut at the width');
});

test('wrapLines: at most maxLines lines; the last one ends in an ellipsis and still fits', () => {
  const lines = text.wrapLines('word '.repeat(100), { width: 20, maxLines: 3 });
  assert.equal(lines.length, 3);
  assert.ok(lines[2].endsWith('…'));
  assert.ok(lines.every((l) => len(l) <= 20));
  const one = text.wrapLines('x'.repeat(100), { width: 10, firstWidth: 6, maxLines: 1 });
  assert.deepEqual(one, ['xxxxx…'], 'a single line keeps the first width');
  assert.deepEqual(text.wrapLines('fits exactly', { width: 12, maxLines: 1 }), ['fits exactly'], 'no ellipsis when nothing is cut (boundary)');
  assert.deepEqual(text.wrapLines('fits exactly!', { width: 12, maxLines: 1 }), ['fits…'], 'one character over (boundary + 1)');
});

test('wrapLines measures cells: a CJK character or an emoji takes two; none is ever split', () => {
  const emoji = text.wrapLines('😀'.repeat(25), { width: 10 });
  assert.deepEqual(emoji.map((l) => Array.from(l).length), [5, 5, 5, 5, 5], 'five two-cell emoji per ten-cell line');
  assert.ok(emoji.every((l) => text.displayWidth(l) <= 10 && !/[\ud800-\udbff]$/.test(l)), 'no lone surrogate');
  const cjk = text.wrapLines('日本語のフォルダ名/プロジェクト', { width: 9 });
  assert.ok(cjk.every((l) => text.displayWidth(l) <= 9), JSON.stringify(cjk));
  assert.equal(cjk.join(''), '日本語のフォルダ名/プロジェクト');
  assert.equal(text.displayWidth('ab日😀'), 6);
});

test('wrapLines keeps user-perceived characters whole: a letter with its combining accent, a flag', () => {
  const accents = text.wrapLines('e\u0301'.repeat(12), { width: 5 });
  assert.ok(accents.every((l) => !l.startsWith('\u0301')), 'no line starts with a bare accent');
  assert.equal(accents.join(''), 'e\u0301'.repeat(12));
  const flags = text.wrapLines('🇮🇩'.repeat(4), { width: 4 });
  assert.deepEqual(flags, ['🇮🇩🇮🇩', '🇮🇩🇮🇩'], 'a flag is two cells and never split');
});

test('wrapLines prefers a path separator to other marks; linear time on a long run', () => {
  const lines = text.wrapLines('/home/someone/Developer/vibeskoding/familiar-vscode/.cache/test', { width: 30 });
  assert.equal(lines[1], 'vibeskoding/familiar-vscode/', 'broken after "/", not after the "." of ".cache"');
  const started = Date.now();
  const long = text.wrapLines('x'.repeat(200000), { width: 60 });
  assert.equal(long.length, Math.ceil(200000 / 60));
  assert.ok(Date.now() - started < 2000, 'no quadratic copying');
});

test('wrapLines cleans first and handles empty, null and tiny widths; a bad width is refused', () => {
  assert.deepEqual(text.wrapLines('', { width: 10 }), []);
  assert.deepEqual(text.wrapLines(undefined, { width: 10 }), []);
  assert.deepEqual(text.wrapLines('a\u202e\u001bb   c\n\td', { width: 10 }), ['ab c d'], 'control and bidi characters go, whitespace collapses');
  assert.deepEqual(text.wrapLines('a b c', { width: 1 }), ['a', 'b', 'c']);
  assert.throws(() => text.wrapLines('x', { width: 0 }), /width/);
  for (const maxLines of [0, NaN, -1]) assert.throws(() => text.wrapLines('x', { width: 10, maxLines }), /line count/, String(maxLines));
});
