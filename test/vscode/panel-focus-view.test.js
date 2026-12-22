'use strict';
// Focus view saved by a page from before it was one setting of all tabs becomes that setting; a stored choice is never overwritten.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

const load = Module._load;
Module._load = function stub(request, ...rest) {
  return request === 'vscode' ? {} : load.call(this, request, ...rest);
};
const { PanelComposer } = require('../../src/vscode/panel-composer');
Module._load = load;

test('adoptFocusView stores Focus view on only when nothing is stored', async () => {
  for (const [stored, expected] of [[undefined, [true]], [false, []], [true, []]]) {
    const switched = [];
    await PanelComposer.prototype.adoptFocusView.call({ memento: { get: () => stored }, setFocusView: async (on) => switched.push(on) });
    assert.deepEqual(switched, expected, `stored: ${stored}`);
  }
});
