'use strict';
// The code in a person's own message (src/core/own-code.js) and the parts of a long one (text-parts.js): fences on their own lines and one-line
// backtick spans are code, everything else and every unmatched mark stays the text that was typed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { codeParts, codeSpans, outsideCode, cutParts } = require('../../src/core/own-code');
const { splitOwn, isOwnLong, withoutCuts, CUT, LONG_CHARS, PART_CODES } = require('../../src/core/text-parts');

const F = '```';
const joined = (parts) => parts.map((part) => part.text).join('');
const codeOf = (parts) => parts.filter((part) => part.code !== undefined).map((part) => part.code);
/** All code of `text`, blocks and spans, in order; the parts must always add up to the text. */
function codeIn(text) {
  const parts = codeParts(text);
  assert.equal(joined(parts), text, 'the blocks and the text between them are the message');
  return parts.flatMap((part) => {
    if (part.code !== undefined) return [{ block: part.code }];
    const spans = codeSpans(part.text);
    assert.equal(joined(spans), part.text, 'the spans and the text between them are the text');
    return codeOf(spans).map((span) => ({ span }));
  });
}
const quick = (what, run) => {
  const from = process.hrtime.bigint();
  const result = run();
  const ms = Number(process.hrtime.bigint() - from) / 1e6;
  assert.ok(ms < 2000, `${what}: ${Math.round(ms)} ms`);
  return result;
};

test('code: spans of one to three backticks and closed fences', () => {
  const cases = [
    [`${F} tidak terender ${F}`, [{ span: 'tidak terender' }]],
    ['run `npm test` now', [{ span: 'npm test' }]],
    ['``a ` b`` and `c`', [{ span: 'a ` b' }, { span: 'c' }]],
    ['`` `a` ``', [{ span: '`a`' }]],
    ['`  two  `', [{ span: ' two ' }]],
    ['`C:\\dir\\`', [{ span: 'C:\\dir\\' }]],
    ['`日本語 🙂` é', [{ span: '日本語 🙂' }]],
    ['`a`\r\n`b`\r\n', [{ span: 'a' }, { span: 'b' }]],
    [`${F}\nx = 1\n${F}`, [{ block: 'x = 1' }]],
    [`look:\n${F}js\nconst a = \`t\`;\n\n> no quote\n${F}\nthen \`b\``, [{ block: 'const a = `t`;\n\n> no quote' }, { span: 'b' }]],
    ['~~~\n```\ninner\n```\n~~~', [{ block: '```\ninner\n```' }]],
    [`\`\`\`\`md\n${F}js\nx\n${F}\n\`\`\`\`\``, [{ block: `${F}js\nx\n${F}` }]],
    [`  ${F}sh\nls\n   ${F}  \t`, [{ block: 'ls' }]],
    [`${F}\r\na\r\nb\r\n${F}\r\nend`, [{ block: 'a\nb' }]],
    [`${F}\n${F}`, [{ block: '' }]],
    [`${F}\n\n${F}`, [{ block: '\n' }]],
    [`${F}\nx\n\n${F}`, [{ block: 'x\n\n' }]],
    [`${F}\none\n${F}\n${F}\ntwo\n${F}`, [{ block: 'one' }, { block: 'two' }]],
    [`${F}\n名前 = "🙂"\n${F}`, [{ block: '名前 = "🙂"' }]],
  ];
  for (const [text, expected] of cases) assert.deepEqual(codeIn(text), expected, JSON.stringify(text));
});

test('no code: unmatched, empty, escaped and split marks stay text', () => {
  const texts = ['', 'plain', "it`s", '``', '````', '` `', '`` ``', '`a``', '``a`', '`a\nb`', '\\`a\\`', '````a````', '**b** # h [l](u) <b>', `${F}\nopen`, `${F}js`,
    `${F}\nx\n~~~`, `\`\`\`\`\nx\n${F}`, `    ${F}\nx\n    ${F}`, `text ${F}\nx\n`, `${F}\nx\n${F} no end`, '~~~ a ~~~', '> ```\n> x\n> ```'];
  for (const text of texts) assert.deepEqual(codeIn(text), [], JSON.stringify(text));
});

test('an unclosed fence hides no code after it, and its marks are kept for Copy', () => {
  assert.deepEqual(codeIn(`${F}js\nopen \`a\``), [{ span: 'a' }]);
  assert.deepEqual(codeIn(`~~~\nnever\n${F}\nx\n${F}`), [{ block: 'x' }]);
  const [span] = codeSpans(`${F} tidak terender ${F}`);
  assert.deepEqual([span.open, span.close], [`${F} `, ` ${F}`]);
  const [block] = codeParts(`${F}js title="a.js"\nx\n${F}\n`);
  assert.deepEqual([block.info, block.open, block.close], ['js title="a.js"', `${F}js title="a.js"\n`, `${F}\n`]);
});

test('outsideCode and cutParts', () => {
  assert.doesNotMatch(outsideCode(`a \`[Image #1]\`\n${F}\n[Image #2]\n${F}\n[Image #3]`), /#1|#2/);
  assert.match(outsideCode('`x` [Image #3]'), /#3/);
  assert.deepEqual(cutParts([{ text: 'abc' }, { text: 'def' }], 6).map((p) => p.text), ['abc', 'def']);
  assert.deepEqual(cutParts([{ text: 'abc' }, { text: 'def' }, { text: 'g' }], 5).map((p) => p.text), ['abc', 'de\u2026']);
  assert.equal(cutParts(codeParts(`${F}\n${'x'.repeat(50)}\n${F}`), 10)[0].code, `${'x'.repeat(10)}\u2026`);
});

test('hostile text of a megabyte is read in linear time', () => {
  const n = 1 << 20;
  const texts = {
    'one run': '`'.repeat(n), 'lone ticks on one line': '` '.repeat(n / 2), 'pairs of different length': '`a``'.repeat(n / 4), 'escapes': '\\`'.repeat(n / 2),
    'fences that never close': '````x\n'.repeat(n / 6), 'two fence characters': '~~~~a\n```b\n'.repeat(n / 11), 'spaces': ' '.repeat(n), 'fence and spaces': `${F}${' '.repeat(n)}x`,
    'one long line of lengths': Array.from({ length: 1400 }, (_, i) => '`'.repeat(i)).join(' '),
  };
  for (const [name, text] of Object.entries(texts)) quick(name, () => codeIn(text));
});

test('a long message of a person is never cut inside a fenced block or a backtick span', () => {
  const words = 'some words to fill the line with. '.repeat(6);
  const prose = Array.from({ length: 60 }, (_, i) => `${i} ${words}\n\n`).join('');
  const block = `${F}js\n${Array.from({ length: 900 }, (_, i) => `line(${i});\n\n`).join('')}${F}\n`;
  const text = `${prose}${block}\n${prose}${F}\n${prose}`;
  assert.ok(text.length > LONG_CHARS);
  const parts = splitOwn(text);
  assert.equal(parts.map((part) => part.source).join(''), text);
  assert.ok(parts.length > 4);
  assert.equal(parts.filter((part) => part.source.includes(block)).length, 1, 'the block is in one part');
  assert.deepEqual(parts.flatMap((part) => codeIn(part.draw)), codeIn(text), 'the parts hold the code of the whole');
  assert.ok(parts.filter((part) => !part.source.includes(block)).every((part) => part.source.length < 20000), 'a fence that never closes does not make one huge part');

  const line = 'word `a span of code` '.repeat(3000);
  const cut = splitOwn(line);
  assert.equal(cut.map((part) => part.source).join(''), line);
  assert.ok(cut.length > 2);
  assert.equal(cut.flatMap((part) => codeIn(part.draw)).length, 3000);
  for (const many of ['`a` '.repeat(3000), 'a `b` c\n'.repeat(3000), `${F}\nx\n${F}\n`.repeat(3000)]) {
    assert.ok(isOwnLong(many), 'much code is drawn in parts, however short the text');
    const pieces = splitOwn(many);
    assert.equal(pieces.map((part) => part.source).join(''), many);
    assert.ok(pieces.every((part) => codeIn(part.draw).length <= PART_CODES));
    assert.equal(pieces.flatMap((part) => codeIn(part.draw)).length, 3000);
  }
  assert.ok(!isOwnLong('`a` '.repeat(PART_CODES)) && isOwnLong('`a` '.repeat(PART_CODES + 1)) && !isOwnLong('a '.repeat(LONG_CHARS / 2)));
  const wide = `x \`${'long code '.repeat(3000)}\` y`;
  assert.deepEqual(splitOwn(wide).flatMap((part) => codeIn(part.draw)), codeIn(wide), 'a span longer than a part stays whole');
});

test('a line cut between two parts says so, and what stands at the cut for Copy goes again', () => {
  const parts = splitOwn(`one\n>> ${'`a` '.repeat(PART_CODES * 2 + 50)}\nend`);
  assert.deepEqual(parts.map((part) => [Boolean(part.cut), part.continues]), [[true, undefined], [true, '>> `a` `a`'], [false, '>> `a` `a`']]);
  assert.ok(splitOwn('a `b` c\n'.repeat(3000)).every((part) => !part.cut && part.continues === undefined && part.source.endsWith('\n')), 'a cut at a line end is none');
  assert.equal(withoutCuts(`a${CUT}\nb\n${CUT}\nc\n\nd`), 'abc\n\nd');
});
