'use strict';
// What a source view hides (webview/secrets.js), the source lines of a JSON tree and the language a source is coloured in.
const test = require('node:test');
const assert = require('node:assert/strict');
const { isSecret, textSpans } = require('../../src/webview/secrets');
const { sourceWord } = require('../../src/webview/source-view');
const { parseTree } = require('../../src/webview/renderers/data/json-tree');

const hidden = (text) => textSpans(text).map(([a, b]) => text.slice(a, b));

test('a value is a credential by its name or its shape', () => {
  for (const [name, value] of [['ANTHROPIC_AUTH_TOKEN', 'abc'], ['apiKey', 'abc'], ['client_secret', 'x'], ['password', '1234'], ['Authorization', 'abc'], ['SSH_KEY', 'x'], ['note', 'ghp_abcdefgh12345678'], ['h', 'Bearer abcdefgh1234']]) {
    assert.equal(isSecret(name, value), true, `${name}: ${value}`);
  }
  for (const [name, value] of [['max_tokens', '4096'], ['key', 'ctrl+s'], ['author', 'me'], ['token', ''], ['token', '$TOKEN'], ['token', '${env:TOKEN}'], ['useToken', 'true'], ['name', 'monkey'], ['url', 'https://example.test/a']]) {
    assert.equal(isSecret(name, value), false, `${name}: ${value}`);
  }
});

test('the ranges hidden in text are the values only', () => {
  assert.deepEqual(hidden('API_TOKEN=abc123\nname: x\npassword: "p q"\n'), ['abc123', 'p q']);
  assert.deepEqual(hidden('Authorization: Bearer abcdefgh.ijk\nAccept: */*'), ['Bearer abcdefgh.ijk']);
  assert.deepEqual(hidden('git clone https://me:hunter2@example.test/r.git'), ['hunter2']);
  assert.deepEqual(hidden('const total = 3;'), []);
  assert.deepEqual(hidden(''), []);
});

test('a JSON tree knows each node\'s source line and hides credentials, also in a list under a secret name', () => {
  const source = '{\n  "env": {\n    "API_KEY": "k-1",\n    "n": 2\n  },\n  "tokens": ["a", "b"]\n}';
  const { root, spans } = parseTree(source);
  assert.deepEqual([root.line, root.children[0].line, root.children[0].children[1].line, root.children[1].line], [1, 2, 4, 6]);
  assert.deepEqual(spans.map(([a, b]) => source.slice(a, b)), ['k-1', 'a', 'b']);
});

test('a source is coloured by its format, else its fence word, else its file extension', () => {
  assert.equal(sourceWord('svg', '', 'a.svg'), 'xml');
  assert.equal(sourceWord(undefined, 'js', ''), 'js');
  assert.equal(sourceWord(undefined, '', 'a/b.PY'), 'PY');
  assert.equal(sourceWord(undefined, '', 'Makefile'), '');
});

test('the preview masks every token shape of the report classes, under a neutral name too', () => {
  for (const value of ['tskey-auth-kAb1-Cd2', 'dop_v1_0a1b2c3d4e', 'ghp_Zq7a']) {
    assert.equal(isSecret('node', value), true, value);
    const text = `node: ${value}`;
    assert.deepEqual(textSpans(text), [[6, text.length]], value);
  }
});
