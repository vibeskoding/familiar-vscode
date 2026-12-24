'use strict';
// The decision digest schema (spec section 6.2 and 9): frozen cases shared with the mobile app (test/fixtures/digest/schema.json), then
// hostile input: fuzz-like random documents, regular expression safety, and very large blocks. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { hasDuplicateMember, validateBlock, UNSAFE_RE, ID_RE, hasUnsafe, MAX_JSON_DEPTH, tooDeep } = require('../../src/core/digest-schema');

const cases = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'digest', 'schema.json'), 'utf8'));
const block = (items, v = 1) => JSON.stringify({ v, items });
const question = (o) => ({ kind: 'question', id: 'O-4', text: 'Allow?', ...o });

test('the shared cases give the frozen result', () => {
  assert.ok(cases.length >= 60);
  for (const c of cases) assert.deepEqual(validateBlock(c.block), c.expect, c.name);
});

test('every unsafe class makes an option not clickable and nothing else changes', () => {
  const classes = ['\u0000', '\u0007', '\n', '\r', '\t', '\u001b', '\u007f', '\u0085', '\u009f', '\u061c', '\u200b', '\u200c', '\u200d', '\u200e', '\u200f', '\u2028', '\u2029',
    '\u202a', '\u202b', '\u202c', '\u202d', '\u202e', '\u2060', '\u2061', '\u2064', '\u206a', '\u206f', '\u00ad', '\u2066', '\u2067', '\u2068', '\u2069', '\ufeff', '\u{e0000}', '\u{e0041}', '\u{e007f}', '\ud800', '\udfff'];
  for (const c of classes) {
    for (const label of [`a${c}b`, `${c}a`, `a${c}`]) {
      const r = validateBlock(block([question({ options: [{ label }, { label: 'ok' }] })]));
      assert.equal(r.status, 'ok');
      assert.deepEqual(r.items[0].options.map((o) => o.safe), [false, true], JSON.stringify(label));
      assert.equal(r.items[0].options[0].label, label, 'the label is kept exactly, for display as chips');
    }
  }
});

test('characters next to the unsafe ranges stay safe', () => {
  for (const c of [' ', '~', '\u00a0', '\u2000', '\u200a', '\u2030', '\u205f', '\u2070', '\ufffd', '\u{1f600}', '\u{10ffff}', '\u00e9', 'e\u0301']) {
    assert.equal(hasUnsafe(`a${c}b`), false, JSON.stringify(c));
  }
});

test('every default-ignorable code point and the emoji-selector rule: invisible payload carriers are not clickable, ordinary emoji are', () => {
  const unsafe = ['\u00ad', '\u034f', '\u115f', '\u1160', '\u17b4', '\u180b', '\u180f', '\u2065', '\u2800', '\u3164', '\uffa0', '\ufff0', '\ufff9', '\ufffb', '\u{1d173}', '\u{1d17a}', '\u{e0080}', '\u{e0100}', '\u{e01ef}', '\ufe00', '\ufe0d', '\ufe0e', '\ufe0f'];
  for (const c of unsafe) assert.equal(hasUnsafe(`yes${c}`), true, JSON.stringify(c));
  for (let cp = 0xe0100; cp <= 0xe01ef; cp += 1) assert.equal(hasUnsafe(`a${String.fromCodePoint(cp)}`), true, cp.toString(16));
  for (let cp = 0xfe00; cp <= 0xfe0f; cp += 1) assert.equal(hasUnsafe(`a${String.fromCodePoint(cp)}`), true, cp.toString(16));
  for (const ok of ['\u2764\ufe0f', '\u2714\ufe0f ok', '\u{1f44d}', '\u{1f600}', '\u00e9', 'e\u0301', '\u05e9\u05dc\u05d5\u05dd', '\u306f\u3044']) assert.equal(hasUnsafe(ok), false, JSON.stringify(ok));
  assert.equal(hasUnsafe('\u2764\ufe0f\ufe0f'), true, 'a second selector is a payload');
  assert.equal(hasUnsafe('a\ufe0f'), true, 'a selector after a letter is a payload');
});

test('an id has an identifier format and no size cap', () => {
  for (const id of ['O-4', 'Q.1', 'a:b', '0', 'A', 'a_b', 'x'.repeat(1000)]) assert.ok(ID_RE.test(id), id);
  for (const id of ['', '-x', '.x', ':x', '_x', 'a b', 'a\n', '\u00d6', 'a/b', 'a#b']) assert.ok(!ID_RE.test(id), JSON.stringify(id));
  for (const size of [1023, 1024, 1025, 2001, 70000]) assert.equal(validateBlock(block([question({ id: 'A'.repeat(size) })])).items.length, 1, `an id of ${size} characters`);
});

test('nothing but the nesting depth is limited: ids, labels, texts and counts are kept whole', () => {
  const big = 'x'.repeat(200000);
  const r = validateBlock(block([question({ id: big, text: big, options: [{ label: big }] })]));
  assert.equal(r.items[0].id.length, 200000);
  assert.equal(r.items[0].text.length, 200000);
  assert.equal(r.items[0].options[0].label.length, 200000);
  assert.equal(r.items[0].options[0].safe, true);
});

test('the nesting depth is the one structural safeguard: 256 levels are read, 257 are not a digest, brackets in strings do not count', () => {
  const nested = (k) => `{"v":1,"items":[{"kind":"question","id":"a","text":"t","x":${'['.repeat(k)}${']'.repeat(k)}}]}`;
  assert.equal(MAX_JSON_DEPTH, 256);
  assert.equal(validateBlock(nested(253)).status, 'ok');
  assert.equal(validateBlock(nested(254)).status, 'invalid');
  assert.equal(tooDeep('['.repeat(256) + ']'.repeat(256)), false);
  assert.equal(tooDeep('['.repeat(257)), true);
  assert.equal(tooDeep(JSON.stringify({ text: '['.repeat(5000) + '{'.repeat(5000) + '\\"[[[' })), false);
  assert.equal(tooDeep('{"a":"\\\\"}' + '['.repeat(3)), false, 'an escaped backslash before the closing quote ends the string');
  assert.equal(validateBlock(`{"v":1,"items":[],"x":${'['.repeat(300000)}`).status, 'invalid');
});

test('a key that two items share is ambiguous: none of them is kept, and the rest of the block stays', () => {
  const r = validateBlock(block([question({ text: 'first' }), question({ id: 'O-5' }), question({ text: 'second' }), { kind: 'decision', n: 1, text: 'a' }, { kind: 'decision', n: 1, text: 'b' }]));
  assert.deepEqual(r.items.map((i) => i.key), ['q:O-5']);
  assert.deepEqual(r.invalid.map((i) => [i.index, i.reason]), [[0, 'duplicate'], [2, 'duplicate'], [3, 'duplicate'], [4, 'duplicate']]);
});

test('a block never throws, whatever it holds', () => {
  for (const input of [undefined, null, 5, {}, [], 'x', '{"v":1,"items":[null,1,"x",[],{}]}', '{"v":1,"items":[{"kind":"question","id":null}]}', '{"v":1,"items":[{"kind":"question","id":"a","text":"t","options":[null]}]}', '{"__proto__":{"v":1}}']) {
    const r = validateBlock(input);
    assert.ok(['ok', 'invalid', 'version'].includes(r.status));
  }
});

test('prototype pollution keys are plain data and change nothing', () => {
  const r = validateBlock('{"v":1,"items":[{"kind":"question","id":"a","text":"t","__proto__":{"polluted":true},"constructor":{"prototype":{"x":1}}}]}');
  assert.equal(r.items.length, 1);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.keys(r.items[0]).sort().join(), 'id,key,kind,options,text');
});

// A small seeded generator: the same documents on every run.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function value(rand, depth) {
  const pick = rand();
  if (depth > 3 || pick < 0.3) return [null, true, false, 0, -1, 1.5, 2 ** 53, 7, '', 'O-4', 'yes', 'a\nb', 'a\u202eb', 'a\u200bb', '<script>', '\u00e9'][Math.floor(rand() * 16)];
  if (pick < 0.6) return Array.from({ length: Math.floor(rand() * 4) }, () => value(rand, depth + 1));
  const o = {};
  for (const k of ['kind', 'id', 'text', 'options', 'label', 'recommended', 'n', 'choice', 'evidence', 'undoable', 'multi', 'x']) if (rand() < 0.5) o[k] = value(rand, depth + 1);
  return o;
}

test('fuzz: 3,000 random documents hold the invariants', () => {
  const rand = rng(20261222);
  const kinds = ['question', 'decision', 'note', 5, undefined];
  for (let round = 0; round < 3000; round += 1) {
    const items = Array.from({ length: Math.floor(rand() * 6) }, () => ({ ...value(rand, 1), kind: kinds[Math.floor(rand() * kinds.length)] }));
    const r = validateBlock(JSON.stringify({ v: 1, items }));
    assert.equal(r.status, 'ok');
    const keys = new Set();
    for (const item of r.items) {
      assert.ok(!keys.has(item.key), 'unique keys');
      keys.add(item.key);
      assert.ok(typeof item.text === 'string' && item.text.trim());
      if (item.kind === 'question') {
        assert.ok(ID_RE.test(item.id));
        assert.equal(item.key, `q:${item.id}`);
        assert.ok(item.options.filter((o) => o.recommended).length <= 1);
        for (const o of item.options) {
          assert.equal(o.safe, !UNSAFE_RE.test(o.label));
          assert.ok(!o.recommended || o.safe);
          assert.ok(o.label.trim());
        }
      } else {
        assert.ok(Number.isSafeInteger(item.n) && item.n >= 1);
        assert.equal(item.key, `d:${item.n}`);
        assert.equal(typeof item.undoable, 'boolean');
      }
    }
  }
});

test('fuzz: random text and mutated blocks never throw', () => {
  const rand = rng(7);
  const base = block([question({ options: [{ label: 'yes', recommended: true }] }), { kind: 'decision', n: 3, text: 'x', choice: 'c' }]);
  for (let round = 0; round < 3000; round += 1) {
    const chars = Array.from(base);
    for (let k = 0; k < 1 + Math.floor(rand() * 4); k += 1) {
      const at = Math.floor(rand() * chars.length);
      const how = rand();
      if (how < 0.33) chars.splice(at, 1);
      else if (how < 0.66) chars[at] = String.fromCharCode(Math.floor(rand() * 0x2100));
      else chars.splice(at, 0, '"', '{', '}', '[', ',', '\\', '\u202e'[0])[0];
    }
    const r = validateBlock(chars.join(''));
    assert.ok(['ok', 'invalid', 'version'].includes(r.status));
  }
});

function time(fn) {
  const start = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - start) / 1e6;
}

test('regular expressions are linear: long runs of the characters they test take linear time', () => {
  const shapes = [(n) => 'a'.repeat(n), (n) => ' '.repeat(n) + 'x', (n) => '\u202e'.repeat(n), (n) => 'a:'.repeat(n / 2), (n) => '-'.repeat(n) + '\n'];
  for (const shape of shapes) {
    const small = shape(200000);
    const big = shape(800000);
    time(() => { ID_RE.test(small); hasUnsafe(small); });
    const a = Math.max(time(() => { ID_RE.test(small); hasUnsafe(small); }), 0.05);
    const b = time(() => { ID_RE.test(big); hasUnsafe(big); });
    assert.ok(b < 50 + a * 40, `4 times the input took ${b} ms against ${a} ms`);
  }
});

test('a block of 10,000 options and one of 5 MB parse, with no cap', () => {
  const options = Array.from({ length: 10000 }, (_, i) => ({ label: `option ${i}`, recommended: i === 9999 }));
  const r = validateBlock(block([question({ options })]));
  assert.equal(r.items[0].options.length, 10000);
  assert.equal(r.items[0].options.filter((o) => o.recommended).length, 1);
  const big = block([question({ text: 'x'.repeat(5 * 1024 * 1024) })]);
  let big5;
  const ms = time(() => { big5 = validateBlock(big); });
  assert.equal(big5.items[0].text.length, 5 * 1024 * 1024);
  assert.ok(ms < 2000, `${ms} ms`);
  const many = block(Array.from({ length: 20000 }, (_, i) => ({ kind: 'decision', n: i + 1, text: `d ${i}` })));
  assert.equal(validateBlock(many).items.length, 20000);
});

test('deeply nested JSON is refused, not a crash', () => {
  for (const depth of [100, 10000, 1000000]) {
    assert.equal(validateBlock('['.repeat(depth) + ']'.repeat(depth)).status, 'invalid');
    const nested = validateBlock(`{"v":1,"items":[${'['.repeat(depth)}${']'.repeat(depth)}]}`);
    assert.ok(nested.status === 'invalid' || (nested.status === 'ok' && nested.items.length === 0));
  }
});

test('an object that holds the same member name twice rejects the whole block, wherever it is (names compared after unescaping)', () => {
  const item = '{"kind":"question","id":"a","text":"t"}';
  const rejected = [
    '{"v":1,"v":1,"items":[]}',
    '{"v":1,"items":[{"kind":"question","id":"a","id":"b","text":"t"}]}',
    '{"v":1,"items":[{"kind":"question","id":"a","text":"t","\\u0069d":"b"}]}',
    '{"v":1,"items":[{"kind":"question","id":"a","text":"t","x":{"y":1,"y":2}}]}',
    '{"v":1,"items":[{"kind":"question","id":"a","text":"t","x":[{"y":1},{"z":1,"z":1}]}]}',
    '{"v":1,"items":[],"a\\"b":1,"a\\"b":2}',
  ];
  for (const text of rejected) assert.equal(validateBlock(text).status, 'invalid', text);
  const kept = [
    `{"v":1,"items":[${item},${item.replace('"a"', '"b"')}]}`,
    '{"v":1,"items":[{"kind":"question","id":"a","text":"t","x":{"y":1},"w":{"y":2}}]}',
    '{"v":1,"items":[{"kind":"question","id":"a","text":"t","k,":1,"k":2,"\\"":3}]}',
    '{"v":1,"items":[{"kind":"question","id":"a","text":"{\\"v\\":1,\\"v\\":2}"}]}',
  ];
  for (const text of kept) assert.equal(validateBlock(text).status, 'ok', text);
  assert.equal(hasDuplicateMember('{"a":1,"a":2}'), true);
  assert.equal(hasDuplicateMember('[{"a":1},{"a":2}]'), false);
  const big = `{"v":1,"items":[],"x":{${Array.from({ length: 100000 }, (_, i) => `"k${i}":1`).join(',')}}}`;
  assert.equal(validateBlock(big).status, 'ok', 'a hundred thousand different names: linear, not a duplicate');
});

test('version -0 is reported as 0', () => {
  assert.equal(validateBlock('{"v":-0,"items":[]}').version, 0);
  assert.ok(Object.is(validateBlock('{"v":-0,"items":[]}').version, 0));
});
