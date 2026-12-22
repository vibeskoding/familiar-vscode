'use strict';
// What the preview panel accepts: files that are source only, restored state, titles, and the two messages of the chat page.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { isSourceOnly, isLocalPath, restoredState, blockTitle } = require('../../src/core/preview-viewer');
const protocol = require('../../src/core/panel-protocol');
const { copy } = require('../../src/core/panel-copy');

test('markup, programs, scripts and plain text are source only, whatever the case of the extension', () => {
  for (const name of ['a.html', 'A.HTM', 'x.js', 'x.mjs', 'x.ts', 'main.go', 'run.py', 'do.sh', 'do.bash', 'x.ps1', 'notes.txt', 'build.log', 'dir/p.tsx']) assert.equal(isSourceOnly(name), true, name);
  for (const name of ['a.mmd', 'a.drawio', 'a.csv', 'a.svg', 'a.json', 'README', '.html', 'a.html.mmd', '']) assert.equal(isSourceOnly(name), false, name);
});

test('a preview file path is absolute, local and free of control characters', () => {
  assert.equal(isLocalPath(path.resolve('a', 'résumé 図.mmd')), true);
  for (const bad of ['a.mmd', '', '//server/share/a.mmd', '\\\\server\\share\\a.mmd', `${path.resolve('a')}\u0000`, `${path.resolve('a')}‮`, undefined, 5, {}]) assert.equal(isLocalPath(bad), false, String(bad));
});

test('a restored tab holds a file or a block, and nothing else passes', () => {
  const file = path.resolve('a.mmd');
  assert.deepEqual(restoredState({ file, extra: 1 }), { file });
  assert.deepEqual(restoredState({ lang: 'mermaid', source: 'graph TD', title: 'Flow\nchart' }), { lang: 'mermaid', source: 'graph TD', title: 'Flow chart' });
  for (const bad of [undefined, null, 'x', {}, { file: 'rel.mmd' }, { file: 5, lang: 'a', source: 'b', title: 'c' }, { lang: 'mermaid', source: 1, title: '' }, { source: 'x' }]) assert.equal(restoredState(bad), undefined, JSON.stringify(bad));
});

test('the title of a block is the diagram title or type, else the language', () => {
  assert.equal(blockTitle('mermaid', 'sequenceDiagram\nA->>B: x', copy), 'Sequence diagram');
  assert.equal(blockTitle('csv', 'a,b', copy), 'Preview: csv');
});

test('the protocol: preview.open and preview.update carry strings only; the old diagram.open is gone', () => {
  const parse = (type, body) => protocol.parseInbound({ v: protocol.PROTOCOL_VERSION, type, ...body }).ok;
  assert.equal(parse('preview.open', { key: 'mermaid:1:0', lang: 'mermaid', source: 'graph TD' }), true);
  assert.equal(parse('preview.update', { key: 'mermaid:1:0', source: '' }), true);
  for (const bad of [{ key: 1, lang: 'a', source: 's' }, { key: 'k', source: 's' }, { key: 'k', lang: 'a' }, { key: 'k', lang: 'x'.repeat(25), source: 's' }, { key: 'k'.repeat(201), lang: 'a', source: 's' }, {}]) {
    assert.equal(parse('preview.open', bad), false, JSON.stringify(bad));
  }
  assert.equal(parse('preview.update', { key: 'k', source: {} }), false);
  assert.equal(parse('diagram.open', { url: 'u', source: 's' }), false);
});
