'use strict';
// Fences and the "Decided for you" list of one assistant message (spec 6.1, 6.5, 9): frozen cases shared with the mobile app
// (test/fixtures/digest/parse.json), then hostile text and the cost of a long one. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseMessage } = require('../../src/core/digest-parse');

const cases = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'digest', 'parse.json'), 'utf8'));
const BLOCK = '{"v":1,"items":[{"kind":"question","id":"O-4","text":"Allow?","options":[{"label":"yes"}]}]}';

test('the shared cases give the frozen result', () => {
  assert.ok(cases.length >= 40);
  for (const c of cases) assert.deepEqual(parseMessage(c.text), c.expect, c.name);
});

test('the heuristic yields decided items only, tagged, never a question', () => {
  const r = parseMessage('Decided for you\n1. Should we? yes or no\n2. Use A');
  assert.equal(r.source, 'text');
  assert.ok(r.items.every((i) => i.kind === 'decision' && i.source === 'text' && i.undoable === true));
  assert.deepEqual(r.items.map((i) => i.n), [1, 2]);
});

test('a list item holds its whole line as text, markup and all, and builds a key from digits only', () => {
  const r = parseMessage('**Decided for you**\n1. <b>x</b> [l](javascript:alert(1)) `c`');
  assert.equal(r.items[0].text, '<b>x</b> [l](javascript:alert(1)) `c`');
  assert.equal(r.items[0].key, 'd:1');
});

test('a message that is not a string is empty', () => {
  for (const v of [undefined, null, 4, {}, []]) assert.deepEqual(parseMessage(v), { items: [], invalid: [], skipped: 0, notes: [], source: 'none' });
});

function time(fn) {
  const start = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - start) / 1e6;
}

test('hostile long text costs linear time', () => {
  const n = 1000000;
  const shapes = {
    spaces: ' '.repeat(n) + 'Decided for you',
    heading: 'Decided for you' + ' '.repeat(n) + 'x',
    hashes: '#'.repeat(n) + ' Decided for you',
    fences: '```\n'.repeat(n / 4),
    ticks: '`'.repeat(n),
    list: 'Decided for you\n' + '1.' + ' '.repeat(n) + '\n',
    numbers: 'Decided for you\n' + '1. a\n'.repeat(n / 5),
    tagOnly: 'familiar-digest '.repeat(n / 16),
    lines: '\n'.repeat(n),
  };
  for (const [name, text] of Object.entries(shapes)) {
    const ms = time(() => parseMessage(text));
    assert.ok(ms < 1500, `${name}: ${ms} ms for ${text.length} characters`);
  }
});

test('a block of 5 MB inside a long reply parses once', () => {
  const items = Array.from({ length: 50000 }, (_, i) => ({ kind: 'decision', n: i + 1, text: 'x'.repeat(80) }));
  const text = `${'Some prose.\n'.repeat(1000)}\n\`\`\`familiar-digest\n${JSON.stringify({ v: 1, items })}\n\`\`\`\n`;
  const r = parseMessage(text);
  assert.equal(r.items.length, 50000);
  assert.ok(text.length > 4 * 1024 * 1024);
});

test('fuzz: mixed fragments never throw and never give a question from the list', () => {
  let s = 99;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const parts = ['```', '~~~', '```familiar-digest', BLOCK, '\n', '\r\n', 'Decided for you', '## Decided for you', '1. a', '#2 b', '3) c', '  ', '`', 'text ', '\u202e'];
  for (let round = 0; round < 3000; round += 1) {
    const text = Array.from({ length: 1 + Math.floor(rand() * 14) }, () => parts[Math.floor(rand() * parts.length)]).join(rand() < 0.5 ? '\n' : '');
    const r = parseMessage(text);
    if (r.source === 'text') assert.ok(r.items.every((i) => i.kind === 'decision'));
    assert.equal(new Set(r.items.map((i) => i.key)).size, r.items.length);
  }
});

// ---------- crafted lines: every shape that made an earlier regular expression quadratic ----------

const BIG = 1000000;
const ms = (fn) => {
  const start = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - start) / 1e6;
};
const BOUND_MS = 200;
const HEAD = 'Decided for you\n';

test('a numbered line of a million spaces then U+2028 or U+2029 costs linear time (was O(n^2): 80,000 spaces took 6.7 s)', () => {
  for (const end of ['\u2028', '\u2029', '\u2028x', '\u2029 ']) {
    const text = `${HEAD}1.${' '.repeat(BIG)}${end}`;
    const took = ms(() => parseMessage(text));
    assert.ok(took < BOUND_MS, `${JSON.stringify(end)}: ${took} ms`);
  }
  const text = `${HEAD}1.${'\t'.repeat(BIG)}\u2029`;
  assert.ok(ms(() => parseMessage(text)) < BOUND_MS);
});

test('runs of digits, dots, markers, hashes, backticks, tildes and white space before a failing character are linear', () => {
  const shapes = {
    digits: `${HEAD}${'1'.repeat(BIG)}x`,
    digitsThenSpace: `${HEAD}${'1'.repeat(BIG)}. x`,
    dots: `${HEAD}1${'.'.repeat(BIG)}\u2028`,
    markers: `${HEAD}${'1.'.repeat(BIG / 2)}\u2028`,
    hashes: `${HEAD}${'#'.repeat(BIG)}\u2028`,
    hashDigits: `${HEAD}#${'9'.repeat(BIG)}\u2028`,
    nbsp: `${HEAD}1.${'\u00a0'.repeat(BIG)}\u2028`,
    ideographic: `${HEAD}${'\u3000'.repeat(BIG)}1.`,
    headingSpaces: `${' '.repeat(BIG)}Decided for you${' '.repeat(BIG)}\u2028x`,
    headingStars: `${'*'.repeat(BIG)}Decided for you`,
    backticksThenSeparator: `${'`'.repeat(BIG)}\u2028x\n`,
    backticksThenText: `\`\`\`familiar-digest${'`'.repeat(BIG)}\u2028`,
    tildes: `${'~'.repeat(BIG)}\u2029familiar-digest`,
    closeFence: `\`\`\`familiar-digest\n{}\n${'`'.repeat(BIG)}${' '.repeat(BIG)}x\n`,
    infoSpaces: `\`\`\`familiar-digest${' '.repeat(BIG)}\u2028\n{}\n\`\`\``,
    mixed: `${HEAD}${'1. \u2028'.repeat(BIG / 4)}${'#9 '.repeat(BIG / 6)}`,
  };
  for (const [name, text] of Object.entries(shapes)) {
    const took = ms(() => parseMessage(text));
    assert.ok(took < 500, `${name}: ${took} ms for ${text.length} characters`);
  }
});

test('a huge reply of many hostile numbered lines is read in linear total time', () => {
  const line = `3.${' '.repeat(2000)}\u2028`;
  const text = HEAD + line.repeat(1000);
  // The fastest of five: one collection pause inside a 2 ms measurement is not the parser's cost (a Windows runner read 39 ms once against 1.8 ms).
  const fastest = (input) => Math.min(...Array.from({ length: 5 }, () => ms(() => parseMessage(input))));
  const small = fastest(HEAD + line.repeat(250));
  const big = fastest(text);
  assert.ok(big < 1000, `${big} ms for ${text.length} characters`);
  assert.ok(big < Math.max(small, 1) * 12, `4 times the lines took ${big} ms against ${small} ms`);
});

test('lines end at LF, CR and CR LF only: U+2028 and U+2029 are ordinary characters (CommonMark, the shared corpus)', () => {
  // A numbered line whose text holds U+2028 or U+2029 is not an item; they may be part of the white space before the text.
  assert.deepEqual(parseMessage('Decided for you\n1. one\u2028continues\n2. two').items, [], 'the first line is not a numbered line, so the list ends at once');
  assert.deepEqual(parseMessage('Decided for you\n1.\u2028 one\n2.\u2029two').items.map((i) => [i.n, i.text]), [[1, 'one'], [2, 'two']]);
  assert.deepEqual(parseMessage('Decided for you\r\n1. \u3000 one \r\n2. ').items.map((i) => [i.n, i.text]), [[1, 'one']], 'a number with no text ends the list');
  assert.deepEqual(parseMessage('Decided for you\r1. a\r2. b').items.map((i) => i.n), [1, 2]);
  assert.equal(parseMessage('Decided for you\n1. a').items[0].text, 'a');
  // "1. " has no text; "1.  " has a blank one and the list goes on.
  assert.deepEqual(parseMessage('Decided for you\n1.  \n2. b').items.map((i) => i.n), [2]);
  assert.deepEqual(parseMessage('Decided for you\n1. \n2. b').items, []);
  // A fence opening line that holds U+2028 is not a fence; the same line without it is.
  const block = '{"v":1,"items":[{"kind":"question","id":"A","text":"t"}]}';
  assert.equal(parseMessage(`\`\`\`familiar-digest\u2028\n${block}\n\`\`\``).source, 'none');
  assert.equal(parseMessage(`\`\`\`familiar-digest\n${block}\n\`\`\``).items.length, 1);
  // The heading words fold ASCII case only.
  assert.equal(parseMessage('DECIDED FOR YOU\n1. a').items.length, 1);
  assert.equal(parseMessage('Dec\u0130ded for you\n1. a').items.length, 0);
});

test('a fence body keeps its own characters: U+2028 inside a JSON string is not a break', () => {
  const block = '{"v":1,"items":[{"kind":"question","id":"A","text":"line\u2028two","options":[{"label":"ok"}]}]}';
  const r = parseMessage(`\`\`\`familiar-digest\n${block}\n\`\`\``);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].text, 'line\u2028two');
});

test('the request to explain: the number, a short title without marks, and nothing the transcript reads as an answer or an undo', () => {
  const digestText = require('../../src/core/digest-text');
  const { DigestIndex } = require('../../src/core/digest-index');
  const decision = { kind: 'decision', key: 'd:92', n: 92, text: '**Footer shows "v1" only.** The version moves to the tooltip.' };
  const sent = digestText.explainText(decision);
  assert.equal(sent, "Explain decision #92 (\"Footer shows 'v1' only\") in plain, simple language before I decide: what changes for me, why, and what Undo would do. Do not change anything yet. Answer in the language I have been writing in.");
  assert.match(digestText.explainText({ ...decision, undoable: false }), /what changes for me and why\./);
  assert.match(digestText.explainText({ kind: 'question', id: 'O-4', text: 'Allow writing a hook?' }), /^Explain question O-4 \("Allow writing a hook"\).*what each option would do\./);
  for (const risky of ['@/etc/passwd now', '/compact this', '']) assert.match(digestText.explainText({ ...decision, text: risky }), /^Explain decision #92 in plain/, JSON.stringify(risky));
  assert.ok(digestText.explainText({ ...decision, text: 'x'.repeat(5000) }).length < 400, 'the title is short');
  assert.equal(digestText.explainText({ kind: 'decision', n: 0, text: 'x' }), undefined);
  assert.equal(digestText.explainText({ kind: 'question', id: 'a b', text: 'x' }), undefined);
  const index = new DigestIndex();
  index.addAssistant({ id: 'm', at: 1, text: '```familiar-digest\n{"v":1,"questions":[{"id":"O-4","q":"Allow?","options":[{"label":"yes"}]}],"decided":[{"n":92,"what":"Footer"}]}\n```\n' });
  assert.equal(index.addUser({ id: 'u', at: 2, text: sent }), undefined);
});
