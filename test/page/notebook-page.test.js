'use strict';
// The notebook preview in a real browser: source first, then the cells; hostile outputs make no request, script or markup; bad JSON.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Transcript } = require('../core/transcript-fixture');
const { PNG_BASE64 } = require('./notebook-samples');
const { harness, skip, CLEAN } = require('./render-open');

const open = harness(test);
const NOTEBOOK = JSON.stringify({
  nbformat: 4,
  metadata: { language_info: { name: 'python' } },
  cells: [
    { cell_type: 'markdown', source: ['# Report\n', 'Mean $\\bar{x}$\n\n> [!NOTE]\n> from a cell\n\n```mermaid\ngraph TD; A-->B\n```\n![remote](https://evil.example/p.png) <script>alert(1)</script>'] },
    {
      cell_type: 'code',
      execution_count: 1,
      source: ['import numpy as np\n', 'print("a long line that needs to scroll sideways rather than widen the panel at all")'],
      outputs: [
        { output_type: 'stream', name: 'stdout', text: ['\u001b[32mok\u001b[0m\n'] },
        { output_type: 'display_data', data: { 'image/png': PNG_BASE64, 'text/plain': 'png' } },
        { output_type: 'display_data', data: { 'image/svg+xml': '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="20"><script>alert(1)</script><image href="https://evil.example/x.png"/><rect width="80" height="20" fill="teal"/></svg>' } },
        { output_type: 'execute_result', data: { 'text/html': '<img src="https://evil.example/h.png" onerror="alert(1)">' } },
        { output_type: 'display_data', data: { 'text/latex': '$$a^2+b^2=c^2$$' } },
        { output_type: 'error', ename: 'ValueError', evalue: 'bad', traceback: ['\u001b[0;31mValueError\u001b[0m: bad'] },
      ],
    },
  ],
});

const reply = (json) => {
  const t = new Transcript();
  t.user('notebook');
  t.text(`\`\`\`ipynb\n${json}\n\`\`\``);
  return t;
};

for (const theme of ['dark', 'light', 'high-contrast']) {
  test(`notebook: source first, then cells and outputs at 320 px, ${theme}`, { skip }, async () => {
    const { page, shot, clean, done } = await open(reply(NOTEBOOK), { theme, height: 1200 });
    try {
      await page.waitFor("document.querySelector('figure.rnd[data-format=\"notebook\"]')", { what: 'the box' });
      assert.equal(await page.evaluate("document.querySelector('figure.rnd').dataset.view"), 'source');
      await page.evaluate("document.querySelector('.rnd-toggle').click(), true");
      await page.waitFor("document.querySelectorAll('.nbk img.nb-image').length === 2 && document.querySelector('.nbk .nb-stderr span')", { what: 'the cells' });
      await page.waitFor("[...document.querySelectorAll('.nbk img')].every((i) => i.complete)", { what: 'the images' });
      await page.evaluate("document.getElementById('tx-scroller').scrollTop = 0, true");
      await page.frames();
      await shot('notebook');
      const m = await page.evaluate(`(() => { const nb = document.querySelector('.nbk'); return {
        bad: nb.querySelectorAll('script, iframe, img:not(.nb-image), img[src^="http"], figure.rnd').length,
        math: nb.querySelectorAll('math').length, widths: [...nb.querySelectorAll('img')].map((i) => i.naturalWidth),
        labels: [...nb.querySelectorAll('.nb-cell')].map((c) => c.getAttribute('aria-label')), text: nb.textContent }; })()`);
      assert.equal(m.bad, 0);
      assert.ok(m.math >= 2);
      assert.ok(m.widths.every((w) => w > 0), m.widths.join());
      assert.deepEqual(m.labels, ['Text cell 1', 'Code cell 2']);
      assert.ok(m.text.includes('evil.example/h.png'), 'an HTML-only output is shown as its source');
      assert.deepEqual(await clean(), CLEAN);
    } finally {
      await done();
    }
  });
}

test('notebook: text that is not a notebook keeps the source and says why', { skip }, async () => {
  const { page, clean, done } = await open(reply('{"cells": 3'));
  try {
    await page.waitFor("document.querySelector('.rnd-toggle')", { what: 'the box' });
    await page.evaluate("document.querySelector('.rnd-toggle').click(), true");
    await page.waitFor("document.querySelector('.rnd-status[data-state=\"error\"]')", { what: 'the error' });
    assert.equal(await page.evaluate("document.querySelector('figure.rnd').dataset.view"), 'source');
    assert.deepEqual(await clean(), CLEAN);
  } finally {
    await done();
  }
});
