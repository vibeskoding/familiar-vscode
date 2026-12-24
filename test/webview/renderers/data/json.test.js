'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isTreeJson, createTree, parseTree } = require('../../../../src/webview/renderers/data/json-tree');
const { createRenderer } = require('../../../../src/webview/markdown');

const fence = (lang, text, end = '\n```') => createRenderer((k) => k)(`\`\`\`${lang}\n${text}${end}`);

test('isTreeJson: an object or array, not a scalar, not broken, not a comment', () => {
  for (const good of ['{}', '[]', ' [1,2]', '{"a":1}']) assert.equal(isTreeJson(good), true, good);
  for (const bad of ['', '42', '"x"', 'null', '{a:1}', '{"a":1,}', '// c\n{}', '{"a":']) assert.equal(isTreeJson(bad), false, bad);
});

test('parseTree keeps what was written: long integers, repeated keys, escapes, Unicode', () => {
  const { root } = parseTree('{"id":12345678901234567890,"a":1.50,"a":"\\u00e9😀","e":{}}');
  assert.deepEqual(root.children.map((c) => [c.key, c.value]), [['"id"', '12345678901234567890'], ['"a"', '1.50'], ['"a"', '"\\u00e9😀"'], ['"e"', undefined]]);
});

test('deeply nested and very long input is handled without recursion', () => {
  const depth = 100000;
  const tree = createTree('['.repeat(depth) + ']'.repeat(depth));
  assert.equal(tree.lines.length, 2);
  assert.equal(parseTree(`["${'x'.repeat(2e6)}"]`).total, 2);
});

test('createTree: a small document is open, a large one shows the root; toggle closes and opens a subtree', () => {
  const tree = createTree('{"a":{"b":1},"c":2}');
  assert.equal(tree.lines.length, 4);
  assert.equal(tree.toggle(1), true);
  assert.equal(tree.lines.length, 3);
  assert.equal(tree.toggle(1), true);
  assert.equal(tree.lines.length, 4);
  assert.equal(tree.toggle(2), false);
  const large = createTree(JSON.stringify({ list: Array.from({ length: 500 }, (_, i) => i) }));
  assert.equal(large.lines.length, 2);
  large.toggle(1);
  assert.equal(large.lines.length, 502);
});

test('a complete JSON object or array fence is a preview box; broken, open, bare or other JSON stays code', () => {
  assert.match(fence('json', '{"a":1}'), /figure class="rnd"[^>]* data-format="data" data-kind="json"/);
  for (const [text, end] of [['{"a":', '\n```'], ['42', '\n```'], ['{"a":1}', '']]) assert.match(fence('json', text, end), /<figure class="code wrap"/, text);
  assert.match(fence('csv', 'a,b'), /data-kind="csv"/);
  assert.match(fence('tsv', 'a\tb', ''), /data-kind="tsv" data-open/);
  assert.match(fence('csv', '<img src=x>,"</code>"'), /&lt;img src=x&gt;,&quot;&lt;\/code&gt;&quot;/);
});
