'use strict';
// The pure parts of the Graphviz drawing: the theme attributes. Drawing itself needs a browser (test/page/graphviz-page.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderOptions } = require('../../../../src/webview/renderers/graphviz/view');

test('the theme is given as default attributes of the dot engine; sizes are in points', () => {
  const options = renderOptions({ text: '#bfbfbf', border: '#7e7e7f', line: '#777777', size: 14 });
  assert.equal(options.engine, 'dot');
  assert.equal(options.format, 'svg');
  assert.equal(options.graphAttributes.bgcolor, 'transparent');
  assert.equal(options.nodeAttributes.fontsize, 10.5);
  assert.equal(options.edgeAttributes.color, '#777777');
  assert.equal('style' in options.nodeAttributes, false, 'no fill is forced on a node');
});

test('a colour the page did not give is left to the engine', () => {
  const options = renderOptions({ size: 13 });
  assert.equal('color' in options.nodeAttributes, false);
  assert.equal('fontcolor' in options.graphAttributes, false);
});
