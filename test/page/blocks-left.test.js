'use strict';
// Owner, 2026-12-23: no block of a reply is centred in the message. Diagrams, pictures, data tables and display math start at the left,
// with the text. Skipped, with the reason, when no browser is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { setup } = require('./render-media-hooks');
const { openTranscript } = require('./render-media-open');

const context = setup(test);
const { skip } = context;

const fence = (lang, body) => `\`\`\`${lang}\n${body}\n\`\`\``;
const REPLY = [
  'Blocks:',
  '| name | cost |\n|---|---|\n| disk | 3.00 USD |',
  fence('svg', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>'),
  fence('mermaid', 'flowchart LR\n  a --> b'),
  fence('csv', 'a,b\n1,2'),
  '$$\nx = y + 1\n$$',
].join('\n\n');

/** The distance from the left edge of the message to what is drawn, for each block. */
const MEASURE = `(() => {
  const md = document.querySelector('.md');
  const edge = md.getBoundingClientRect().left;
  const at = (selector) => { const e = md.querySelector(selector); return e ? e.getBoundingClientRect().left - edge : null; };
  const pad = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--familiar-dg-side-pad'));
  return { pad, svg: at('figure.rnd[data-kind="svg"] .rnd-box img'), mermaid: at('figure.diagram img'), csv: at('.data-table'), math: at('.math-block math') };
})()`;

for (const width of [320, 900]) {
  test(`at ${width} px every block starts at the left of the message`, { skip }, async () => {
    const t = new Transcript();
    t.user('blocks');
    t.text(REPLY);
    const view = await openTranscript(context.chrome, context.server, t, { width, height: 1400 });
    const { page } = view;
    try {
      // A ```svg block starts at its source (docs/rendering.md): the drawing is asked for.
      const toggle = 'figure.rnd[data-kind="svg"] .rnd-toggle';
      await page.waitFor(`document.querySelector('${toggle}')`, { what: 'the svg box' });
      await page.evaluate(`document.querySelector('${toggle}').click(), true`);
      await page.waitFor(`(() => { const m = ${MEASURE}; return m.svg !== null && m.mermaid !== null && m.csv !== null && m.math !== null; })()`, { what: 'the blocks' });
      const m = await page.evaluate(MEASURE);
      if (process.env.FAMILIAR_SHOTS_DIR) {
        const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
        fs.mkdirSync(process.env.FAMILIAR_SHOTS_DIR, { recursive: true });
        fs.writeFileSync(path.join(process.env.FAMILIAR_SHOTS_DIR, `blocks-${width}.png`), Buffer.from(data, 'base64'));
      }
      // A boxed drawing is inset by the box's own padding (and its border), never by half of the free room.
      for (const [name, left] of Object.entries(m).filter(([name]) => name !== 'pad')) assert.ok(left >= -0.5 && left <= m.pad + 2, `${name} starts ${left} px from the edge`);
    } finally {
      await view.done();
    }
  });
}
