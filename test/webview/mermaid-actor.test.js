'use strict';
// The person figure of a sequence diagram is as tall as a participant's box, its name under it and its lifeline below the name.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fitActorFigures } = require('../../src/webview/renderers/mermaid/actor');

const figure = '<g class="actor-man actor-top" name="U"><line x1="50" y1="25" x2="50" y2="45"></line><circle cx="50" cy="10" r="15"></circle><text x="50" y="67.5" class="actor actor-man"><tspan x="50">U</tspan></text></g>';
const svg = `<svg><g><line id="actor1" x1="50" y1="80" x2="50" y2="900" class="actor-line 200"></line></g>${figure}<line x1="50" y1="80" x2="90" y2="80" class="messageLine0"></line></svg>`;

test('the figure is scaled about its head, the name moves up and only its own lifeline starts higher', () => {
  const out = fitActorFigures(svg);
  assert.equal(out.match(/transform="matrix\(/g).length, 2);
  assert.match(out, /<text x="50" y="35" class="actor actor-man"/);
  assert.match(out, /y1="45" x2="50" y2="900" class="actor-line/);
  assert.match(out, /x1="50" y1="80" x2="90" y2="80" class="messageLine0"/);
});

test('a drawing without a person is left as it is', () => {
  const plain = '<svg><g class="actor-box"></g></svg>';
  assert.equal(fitActorFigures(plain), plain);
});
