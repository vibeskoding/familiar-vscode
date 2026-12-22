'use strict';
// The matching helpers of the chat history search: folding (case, accents, Unicode), query words, snippets with marks, first lines.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('../../src/core/chat-fold');

test('fold: lower case and accents go, Indonesian and European text match plain ASCII, the length is kept', () => {
  for (const [text, folded] of [['Café Über Ñandú', 'cafe uber nandu'], ['Saya mau MEMBELI nasi goreng', 'saya mau membeli nasi goreng'], ['ÀÉÎÕÜ', 'aeiou'], ['straße', 'straße']]) {
    assert.equal(f.fold(text), folded);
    assert.equal(f.fold(text).length, f.canonical(text).length, 'one folded unit for each unit of the text');
  }
  assert.equal(f.fold('é'), 'e', 'a decomposed accent is composed first, then folded');
  assert.equal(f.fold('Ａ１'), 'a1', 'full-width forms fold by NFKD');
  assert.equal(f.fold(undefined), '');
  assert.equal(f.fold(null), '');
});

test('fold: emoji, surrogate pairs, CJK, right-to-left text and lone surrogates stay safe and keep their length', () => {
  for (const text of ['👍🏽 ok', '你好，世界', 'مرحبا بالعالم', 'a\ud800b', '\u{1F600}'.repeat(50), 'İstanbul', 'ﬁne']) {
    const folded = f.fold(text);
    assert.equal(folded.length, f.canonical(text).length, text);
  }
  assert.equal(f.fold('İstanbul'), 'istanbul');
});

test('words: folded, split on white space, without blanks or repeats; a blank query has none', () => {
  assert.deepEqual(f.words('  Café  cafe\tNasi\n'), ['cafe', 'nasi']);
  assert.deepEqual(f.words(''), []);
  assert.deepEqual(f.words(' \n '), []);
  assert.deepEqual(f.words('a.*+?[b'), ['a.*+?[b'], 'a regular expression is plain text');
});

test('hasAll and firstHit: every word must be there; the first hit is the earliest word', () => {
  const folded = f.fold('Saya makan nasi di Jakarta');
  assert.equal(f.hasAll(folded, ['nasi', 'jakarta']), true);
  assert.equal(f.hasAll(folded, ['nasi', 'bandung']), false);
  assert.equal(f.firstHit(folded, ['jakarta', 'nasi']), folded.indexOf('nasi'));
  assert.equal(f.firstHit(folded, ['x']), -1);
});

test('ranges: every occurrence of every word, sorted and merged when they touch or overlap', () => {
  assert.deepEqual(f.ranges('aa bb aa', ['aa']), [[0, 2], [6, 8]]);
  assert.deepEqual(f.ranges('abcd', ['ab', 'bc', 'cd']), [[0, 4]]);
  assert.deepEqual(f.ranges('abcd', ['zz']), []);
});

test('snippet: a window that starts before the first hit, marks in the window, white space as single spaces, an ellipsis flag on each side', () => {
  const text = `${'lorem ipsum '.repeat(20)}Café au lait\n\n  et du pain ${'dolor '.repeat(40)}`;
  const folded = f.fold(text);
  const s = f.snippet(text, folded, ['cafe']);
  assert.equal(s.before, true);
  assert.equal(s.after, true);
  assert.ok(s.text.length <= f.SNIPPET_CHARS);
  assert.deepEqual(s.marks.map(([a, b]) => s.text.slice(a, b)), ['Café'], 'the mark shows the text as written, accent and case kept');
  assert.equal(s.text.includes('\n'), false);
  const short = f.snippet('Halo dunia', f.fold('Halo dunia'), ['dunia']);
  assert.deepEqual(short, { text: 'Halo dunia', marks: [[5, 10]], before: false, after: false });
});

test('snippet: a hit at the very start, in a text with controls and bidi marks, and next to a surrogate pair', () => {
  assert.deepEqual(f.snippet('abc def', 'abc def', ['abc']).marks, [[0, 3]]);
  const odd = f.snippet('a‮b\u0007cde', f.fold('a‮b\u0007cde'), ['cde']);
  assert.equal(odd.text.includes('‮'), false);
  assert.deepEqual(odd.marks.map(([a, b]) => odd.text.slice(a, b)), ['cde']);
  const text = `${'😀'.repeat(30)}hit`;
  const s = f.snippet(text, f.fold(text), ['hit']);
  assert.equal(/^[\udc00-\udfff]/.test(s.text), false, 'the window never starts inside a pair');
  assert.deepEqual(s.marks.map(([a, b]) => s.text.slice(a, b)), ['hit']);
});

test('firstLine: the first line with something on it, white space collapsed, controls dropped', () => {
  assert.equal(f.firstLine('\n\n  hello \t world \nsecond'), 'hello world');
  assert.equal(f.firstLine('a‮b'), 'ab');
  assert.equal(f.firstLine(''), '');
  assert.equal(f.firstLine(' \n '), '');
});

test('foldLoose folds text that is not composed, code point by code point', () => {
  assert.equal(f.foldLoose('Café X'), 'café x');
  assert.equal(f.foldLoose('Café'), 'cafe');
});

// A generous bound: the linear code takes milliseconds, the quadratic one took seconds.
const FAST_MS = 1000;
const timed = (fn) => {
  const start = process.hrtime.bigint();
  const value = fn();
  return { value, ms: Number(process.hrtime.bigint() - start) / 1e6 };
};

test('canonical: a flood of stacked combining marks is not composed (NFC is quadratic on it), and stays fast', () => {
  const flood = `a${'̖́'.repeat(80000)}`;
  const { value, ms } = timed(() => f.fold(flood));
  assert.ok(ms < FAST_MS, `took ${ms} ms`);
  assert.equal(value[0], 'a');
});

test('canonical: up to 255 marks are composed, 256 are left as typed', () => {
  assert.equal(f.canonical(`e${'́'.repeat(255)}`)[0], 'é');
  assert.equal(f.canonical(`e${'́'.repeat(256)}`)[0], 'e');
});
