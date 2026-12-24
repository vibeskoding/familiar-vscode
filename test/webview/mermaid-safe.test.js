'use strict';
// A Mermaid source that could expand without bound in the library's YAML reading never reaches it as an alias (renderers/mermaid/safe.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { withoutAliases } = require('../../src/webview/renderers/mermaid/safe');

const BOMB = ['---', 'x0: &a0 {flowchart: 1}', ...Array.from({ length: 25 }, (_, i) => `x${i + 1}: &a${i + 1} {flowchart: *a${i}, sequence: *a${i}}`), 'config: *a25', '---', 'flowchart LR', '  a --> b'].join('\n');
const ALIAS = /(?<![A-Za-z0-9])\*(?=[^ \t\r\n,[\]{}])/;

test('an alias in front matter or in node metadata becomes a plain word: nothing can expand', () => {
  assert.doesNotMatch(withoutAliases(BOMB), ALIAS);
  assert.match(withoutAliases(BOMB), /config: a25\n---\nflowchart LR\n {2}a --> b$/, 'the diagram itself is unchanged');
  assert.doesNotMatch(withoutAliases('  ---\n  "a": &x [1]\n  "title":*x\n  ---\n  graph LR\n  a-->b'), ALIAS);
  assert.doesNotMatch(withoutAliases('flowchart LR\n  A@{ a: &x [1,1], label: [*x, *x] }'), ALIAS);
  assert.doesNotMatch(withoutAliases('---\na: &  [1]\ntitle: [* , * ]\n---\ngraph LR'), ALIAS, 'a name of characters only YAML counts as a name');
});

test('a source with no alias, or that the library reads no YAML from, is passed on as written', () => {
  for (const source of ['flowchart LR\n  a["**bold** &x *y"] --> b', 'classDiagram\n  A : +int *p\n  A : &ref', '---\ntitle: a *b\n---\ngraph LR\n  a-->b', '---\ntitle: R&D\n---\ngraph LR',
    'flowchart LR\n  A@{ shape: rect } --> B\n  a & b --> c', '']) {
    assert.equal(withoutAliases(source), source);
  }
});
