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
