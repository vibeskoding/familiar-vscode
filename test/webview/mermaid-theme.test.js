'use strict';
// The colours added for the diagram types that keep fixed colours of their own.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extendOptions, recolourAnchors } = require('../../src/webview/renderers/mermaid/theme');
const { libraryOptions } = require('../../src/webview/diagram-theme');
const { readerFor } = require('./diagram-kinds');

for (const kind of ['dark', 'light']) {
  test(`${kind}: every added colour is a token value and the options of the page stay`, () => {
    const read = readerFor(kind);
    const base = libraryOptions(read, kind === 'dark', 600);
    const out = extendOptions(base, read);
    assert.equal(out.securityLevel, 'strict');
    assert.equal(out.htmlLabels, false);
    assert.ok(out.themeCSS.startsWith(base.themeCSS));
    assert.equal(out.themeVariables.treeView.labelColor, read('dg-text'));
    assert.equal(out.themeVariables.archGroupBorderColor, read('dg-node-border'));
    assert.equal(out.themeVariables.venn1, read('dg-bar-border'));
    assert.equal(out.themeVariables.venn5, out.themeVariables.venn1, 'the accents repeat');
    assert.equal(out.themeVariables.primaryColor, base.themeVariables.primaryColor);
  });
}

test('tokens that resolve to nothing are left out, and a value that could leave a rule is not written into the style text', () => {
  const base = { themeVariables: { primaryColor: '#111111' }, themeCSS: 'a {}' };
  const none = extendOptions(base, () => '');
  assert.deepEqual(none.themeVariables.treeView, {});
  assert.equal('venn1' in none.themeVariables, false);
  assert.doesNotMatch(none.themeCSS, /#|fill:|stroke:/, 'only rules that need no colour');
  const hostile = extendOptions(base, () => 'red; } * { display: none');
  assert.equal(hostile.themeCSS, none.themeCSS);
});

test('a black Wardley anchor takes the text colour; other black marks and an unreadable token stay', () => {
  const svg = '<text class="wardley-node-label" fill="#000">A</text><path fill="#000"/>';
  assert.equal(recolourAnchors(svg, () => '#bfbfbf'), '<text class="wardley-node-label" fill="#bfbfbf">A</text><path fill="#000"/>');
  assert.equal(recolourAnchors(svg, () => ''), svg);
  assert.equal(recolourAnchors(svg, () => '" onload="x'), svg);
});
