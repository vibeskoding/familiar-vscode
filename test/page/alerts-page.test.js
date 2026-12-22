'use strict';
// GitHub alerts in a real browser, both themes, at 320 px.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Transcript } = require('../core/transcript-fixture');
const { harness, skip, CLEAN } = require('./render-open');

const open = harness(test);
const SAMPLE = ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION']
  .map((type) => `> [!${type}]\n> Text of the ${type.toLowerCase()} with \`code\`, $x^2$ and https://example.com/a-very-long-address/that/has/to/wrap/somewhere/at/320px`)
  .concat('> an ordinary quote').join('\n\n');

for (const theme of ['dark', 'light', 'high-contrast']) {
  test(`alerts at 320 px, ${theme}`, { skip }, async () => {
    const t = new Transcript();
    t.user('alerts');
    t.text(SAMPLE);
    const { page, shot, clean, done } = await open(t, { theme });
    try {
      await page.waitFor("document.querySelectorAll('.alert').length === 5 && document.querySelector('.alert math')", { what: 'the alerts' });
      await shot('alerts');
      const bars = await page.evaluate("[...document.querySelectorAll('.alert')].map((a) => getComputedStyle(a).borderInlineStartColor)");
      assert.equal(new Set(bars).size, 5, bars.join(' '));
      assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.alert')].map((a) => a.getAttribute('role'))"), Array(5).fill('note'));
      assert.deepEqual(await clean(), CLEAN);
    } finally {
      await done();
    }
  });
}
