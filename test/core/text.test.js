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
  assert.equal(t.forNotice(undefined), '');
  assert.equal(t.forNotice('x'.repeat(300)).length, 200);
  assert.doesNotMatch(t.forNotice('](]( ]('), /\]\(/);
});
