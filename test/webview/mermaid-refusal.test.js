'use strict';
// YAML anchors with aliases in a Mermaid source expand without bound inside the library, so such a source is not handed to it at all, not even
// when the reader asks for the drawing (renderers/mermaid/refusal.js). A source that is drawn is handed over as written.
const test = require('node:test');
const assert = require('node:assert/strict');
const { refusalOf } = require('../../src/webview/renderers/mermaid/refusal');

const BOMB = ['---', 'x0: &a0 {flowchart: 1}', ...Array.from({ length: 25 }, (_, i) => `x${i + 1}: &a${i + 1} {flowchart: *a${i}, sequence: *a${i}}`), 'config: *a25', '---', 'flowchart LR', '  a --> b'].join('\n');

test('anchors with aliases in front matter or node data are refused with one line, wherever a directive hides them', () => {
  for (const source of [
    BOMB,
    '  ---\n  "a": &x [1]\n  "title":*x\n  ---\n  graph LR\n  a-->b',
    'flowchart LR\n  A@{ a: &x [1,1], label: [*x, *x] }',
    'flowchart LR\n  A@%%{wrap}%%{ a: &x [1], b: [*x] }',
    'flowchart LR\n  A@{ a: &x [1], b: [%%{wrap}%%*x] }',
    'flowchart LR\n  A@{ a: &x [1], b: [ %%{a: zzz*x] }',
    'flowchart LR\n  A@%%{a: b{ a: &x [1], b: [*x] }',
    'flowchart LR\n  A@{ a: &%%{wrap}%%x [1], b: [*%%{wrap}%%x] }',
    '%%{wrap}%%\n---\na: &x [1]\ntitle: *x\n---\nflowchart LR\n  a-->b',
    // A name of characters that only YAML counts as a name.
    '---\na: &\u00a0 [1]\ntitle: [*\u00a0, *\u00a0]\n---\ngraph LR',
  ]) {
    const reason = refusalOf(source);
    assert.ok(reason && !reason.includes('\n'), JSON.stringify(source.slice(0, 80)));
  }
});

test('a source with no alias, or that the library reads no YAML from, is not refused', () => {
  for (const source of ['flowchart LR\n  a["**bold** &x *y"] --> b', 'classDiagram\n  A : +int *p\n  A : &ref', '---\ntitle: a *b\n---\ngraph LR\n  a-->b', '---\ntitle: R&D\n---\ngraph LR',
    'flowchart LR\n  A@{ shape: rect } --> B\n  a & b --> c', '']) {
    assert.equal(refusalOf(source), undefined, source);
  }
});
