'use strict';
// Graphviz shows its source only (security review, 2026-12-23: the bundled engine had memory-safety CVEs with no fixed release and
// needed a wider script policy). The fence is still recognised, so no preview may appear by accident.
const test = require('node:test');
const assert = require('node:assert/strict');
const graphviz = require('../../../../src/webview/renderers/graphviz');
const { fenceHtml } = require('../../../../src/webview/renderers/registry');
const { renderCsp } = require('../../../../src/core/render-csp');

test('a dot fence is left to the code box: no preview, no library, no wider policy', () => {
  for (const lang of ['dot', 'graphviz']) {
    assert.equal(fenceHtml({ text: 'digraph { a -> b }', lang, closed: true, escapeHtml: String }), undefined, lang);
  }
  assert.equal(graphviz.preview, undefined);
  assert.equal(graphviz.page, undefined);
  assert.deepEqual(Object.keys(renderCsp()), ['img-src']);
});
