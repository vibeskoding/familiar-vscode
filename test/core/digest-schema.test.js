'use strict';
// The decision digest schema (spec section 6.2 and 9): frozen cases shared with the mobile app (test/fixtures/digest/schema.json), then
// hostile input: fuzz-like random documents, regular expression safety, and very large blocks. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { validateBlock, UNSAFE_RE, ID_RE, hasUnsafe, MAX_KEY_CHARS } = require('../../src/core/digest-schema');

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
  for (const c of [' ', '~', '\u00a0', '\u2000', '\u200a', '\u2030', '\u205f', '\u2065', '\u2070', '\ufffd', '\u{e0080}', '\u{1f600}', '\u{10ffff}', '\u00e9', 'e\u0301']) {
    assert.equal(hasUnsafe(`a${c}b`), false, JSON.stringify(c));
  }
});

test('an id has an identifier format and no size cap', () => {
  for (const id of ['O-4', 'Q.1', 'a:b', '0', 'A', 'a_b', 'x'.repeat(1000)]) assert.ok(ID_RE.test(id), id);
  for (const id of ['', '-x', '.x', ':x', '_x', 'a b', 'a\n', '\u00d6', 'a/b', 'a#b']) assert.ok(!ID_RE.test(id), JSON.stringify(id));
  assert.equal(MAX_KEY_CHARS, 1024);
  assert.equal(validateBlock(block([question({ id: 'A'.repeat(MAX_KEY_CHARS - 2) })])).items.length, 1, 'the longest id that fits the wire');
  assert.equal(validateBlock(block([question({ id: 'A'.repeat(MAX_KEY_CHARS - 1) })])).items.length, 0);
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
      assert.ok(item.key.length <= MAX_KEY_CHARS);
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
