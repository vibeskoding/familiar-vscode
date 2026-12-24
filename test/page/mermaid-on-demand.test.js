'use strict';
// A diagram whose drawing would hold the page is not drawn by itself, in a real browser: the source is shown with "Draw diagram", no task of
// the page is long, and the button draws it. A small diagram is drawn at once.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Transcript } = require('../core/transcript-fixture');
const { harness, skip, CLEAN } = require('./render-open');

const open = harness(test);
const fence = (lines) => `\`\`\`mermaid\n${lines.join('\n')}\n\`\`\``;
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const group = (p) => many(60, (i) => `${p}${i}`).join(' & ');
const LARGE = {
  class: ['classDiagram', ...many(300, (i) => `  C${i} <|-- C${i + 1}`)],
  state: ['stateDiagram-v2', ...many(300, (i) => `  S${i} --> S${i + 1}`)],
  er: ['erDiagram', ...many(300, (i) => `  E${i} ||--o{ E${i + 1} : has`)],
  product: ['flowchart TD', `  ${group('a')} --> ${group('b')}`],
};
/** The longest task the page may run, in ms: a freeze over about a second is what the button prevents. */
const LONG_TASK_MS = 1000;

test('large diagrams of several types show their source and a Draw diagram button, and nothing holds the page', { skip }, async () => {
  const t = new Transcript();
  t.user('draw');
  t.text(Object.values(LARGE).map(fence).join('\n\n'));
  const { page, clean, done } = await open(t, { width: 600 });
  try {
    await page.waitFor("document.querySelectorAll('figure.diagram .diagram-toggle').length === 4", { what: 'the four blocks' });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const m = await page.evaluate(`[...document.querySelectorAll('figure.diagram')].map((f) => [f.dataset.view, f.querySelector('.diagram-toggle').textContent, Boolean(f.querySelector('img'))])`);
    assert.deepEqual(m, many(4, () => ['source', 'Draw diagram', false]));
    const longest = await page.evaluate('Math.max(0, ...window.__long)');
    assert.ok(longest < LONG_TASK_MS, `a task of ${longest} ms`);
    assert.deepEqual(await clean(), CLEAN);
  } finally {
    await done();
  }
});

test('the button draws a large diagram; a small one is drawn without it', { skip }, async () => {
  const t = new Transcript();
  t.user('draw');
  // The small one is last: the list opens at the end of the reply, where it is on screen.
  t.text(`${fence(['flowchart TD', ...many(60, (i) => `  N${i} --> N${i + 1}`)])}\n\n${fence(['flowchart LR', '  a --> b'])}`);
  const { page, clean, done } = await open(t, { width: 600 });
  try {
    await page.waitFor("document.querySelector('figure.diagram img')", { what: 'the small diagram' });
    const [large, small] = await page.evaluate("[...document.querySelectorAll('figure.diagram')].map((f) => [f.dataset.view, f.querySelector('.diagram-toggle').textContent])");
    assert.deepEqual([small, large], [['preview', 'Show source'], ['source', 'Draw diagram']]);
    await page.evaluate("document.querySelectorAll('figure.diagram .diagram-toggle')[0].click(), true");
    await page.waitFor("document.querySelectorAll('figure.diagram img').length === 2", { what: 'the large diagram', ms: 30000 });
    assert.equal(await page.evaluate("document.querySelectorAll('figure.diagram .diagram-toggle')[0].textContent"), 'Show source');
    await page.evaluate("document.querySelectorAll('figure.diagram .diagram-toggle')[0].click(), true");
    assert.equal(await page.evaluate("document.querySelectorAll('figure.diagram .diagram-toggle')[0].textContent"), 'Show diagram', 'once drawn it is shown, not drawn');
    // The diagram library asks for inline styles while it measures; the policy refuses them, as in mermaid-page.test.js.
    const state = await clean();
    assert.deepEqual({ ...state, csp: state.csp.filter((v) => !/dist\/webview\/mermaid\.js/.test(v)) }, CLEAN);
  } finally {
    await done();
  }
});

const CHAIN = many(25, (i) => `a${i + 1}: &a${i + 1} [*a${i}, *a${i}]`);
const BOMBS = {
  'front matter': ['---', 'x0: &a0 {flowchart: 1}', ...many(25, (i) => `x${i + 1}: &a${i + 1} {flowchart: *a${i}, sequence: *a${i}}`), 'config: *a25', 'title: *a25', '---', 'flowchart LR', '  a --> b'],
  'node data behind a directive': ['flowchart LR', `  A@%%{wrap}%%{ a0: &a0 [1, 1], ${CHAIN.join(', ')}, label: [%%{a: zzz*a25] }`],
  // The library drops the last `;` of a line that reads like a style, so `@;{` becomes node data after every check of the text.
  'node data a style rewrite makes': ['flowchart LR', `  B["style:#"] --> A@;{ a0: &a0 [1, 1], ${CHAIN.join(', ')}, label: [*a25] }`],
  'node data a classDef rewrite makes': ['flowchart LR', `  B["classDef x:#"] --> A@;{ a0: &a0 [1, 1], ${CHAIN.join(', ')}, label: [*a25] }`],
};

for (const [where, bomb] of Object.entries(BOMBS)) {
  test(`aliases that name each other in ${where} cannot hang the page: not drawn by itself, and refused in one line on the button`, { skip }, async () => {
    const t = new Transcript();
    t.user('draw');
    t.text(fence(bomb));
    const { page, done } = await open(t, { width: 600 });
    try {
      await page.waitFor("document.querySelector('figure.diagram .diagram-toggle')", { what: 'the block' });
      assert.equal(await page.evaluate("document.querySelector('figure.diagram .diagram-toggle').textContent"), 'Draw diagram');
      await page.evaluate("document.querySelector('figure.diagram .diagram-toggle').click(), true");
      await page.waitFor("document.querySelector('.diagram-status[data-state=\"error\"]')", { what: 'the refusal of the YAML loader' });
      assert.match(await page.evaluate("document.querySelector('.diagram-status').textContent"), /Diagram error: YAML aliases are not drawn/);
      assert.equal(await page.evaluate("Boolean(document.querySelector('figure.diagram img'))"), false);
      const longest = await page.evaluate('Math.max(0, ...window.__long)');
      assert.ok(longest < LONG_TASK_MS, `a task of ${longest} ms`);
    } finally {
      await done();
    }
  });
}
