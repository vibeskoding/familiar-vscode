'use strict';
// ANSI colours in a real browser: command output and an `ansi` fence, both themes, hostile sequences.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Transcript } = require('../core/transcript-fixture');
const { harness, skip, CLEAN } = require('./render-open');

const open = harness(test);
const E = '\x1b[';
const colours = [30, 31, 32, 33, 34, 35, 36, 37].map((c) => `${E}${c}mfg${c}${E}0m ${E}${c + 60}mhi${E}0m`).join(' ');
const OUTPUT = [
  colours,
  [40, 41, 42, 43, 44, 45, 46, 47].map((c) => `${E}${c}m bg${c} ${E}0m`).join(''),
  `${E}1mbold${E}0m ${E}2mdim${E}0m ${E}3mitalic${E}0m ${E}4munderline${E}0m ${E}9mstrike${E}0m ${E}7minverse${E}0m`,
  `${E}38;5;208morange256${E}0m ${E}38;2;255;105;180mtruepink${E}0m ${E}38;2;31;31;31mnear-background${E}0m ${E}30;40mblack-on-black${E}0m`,
  `${E}2Kleft visible ${E}8mnot hidden${E}0m <img src=x onerror=alert(1)>`,
].join('\n');

function session() {
  const t = new Transcript();
  t.user('run');
  const run = t.tool('Bash', { command: 'npm test', description: 'Run the tests' });
  t.result(run.id, OUTPUT, { extra: { toolUseResult: { stdout: OUTPUT, stderr: '' } } });
  t.text(`\`\`\`ansi\n${E}32m✔ passed${E}0m ${E}31;1m✖ failed${E}0m\n\`\`\``);
  return t;
}

for (const theme of ['dark', 'light', 'high-contrast']) {
  test(`ANSI output and fence are coloured with text nodes at 320 px, ${theme}`, { skip }, async () => {
    const { page, shot, clean, done } = await open(session(), { theme });
    try {
      await page.waitFor("document.querySelector('pre.out.ansi span') && document.querySelector('.rnd-box pre.ansi-block span')", { what: 'colours' });
      await new Promise((resolve) => setTimeout(resolve, 700));
      await shot('ansi');
      const m = await page.evaluate(`(() => {
        const out = document.querySelector('pre.out');
        const of = (word) => [...out.querySelectorAll('span')].find((s) => s.textContent.includes(word));
        return { text: out.textContent, img: out.querySelector('img'), red: getComputedStyle(of('fg31')).color, plain: getComputedStyle(out).color, pink: of('truepink').getAttribute('style') };
      })()`);
      assert.ok(m.text.includes('fg31') && m.text.includes('<img src=x') && m.text.includes('not hidden'), m.text);
      assert.ok(m.text.includes('<U+001B>[2K') && !m.text.includes('<U+001B>[31m'), m.text);
      assert.equal(m.img, null);
      assert.notEqual(m.red, m.plain);
      assert.match(m.pink, /--ansi-fg/);
      assert.deepEqual(await clean(), CLEAN);
    } finally {
      await done();
    }
  });
}

test('a huge one-line ANSI fence shows its source until the reader asks for the preview: no task of the page is long', { skip }, async () => {
  const unit = `${E}32m a ${E}0K${E}1mb${E}0m${E}2K`;
  const t = new Transcript();
  t.user('go');
  t.text(`\`\`\`ansi\n${unit.repeat(Math.ceil(1400000 / unit.length))}\n\`\`\``);
  const { page, done } = await open(t, { width: 700 });
  try {
    await page.waitFor("document.querySelector('figure.rnd .rnd-toggle')", { what: 'the block', ms: 60000 });
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const m = await page.evaluate("[document.querySelector('figure.rnd').dataset.view, document.querySelector('figure.rnd .rnd-toggle').textContent, document.querySelectorAll('.ansi span').length]");
    assert.deepEqual(m, ['source', 'Show preview', 0]);
    const longest = await page.evaluate('Math.max(0, ...window.__long)');
    assert.ok(longest < 1000, `a task of ${longest} ms`);
  } finally {
    await done();
  }
});

test('a huge code box of control characters is drawn as visible tokens without holding the page', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.text(`\`\`\`txt\n${'\u001b[32m a '.repeat(40000)}\n\`\`\``);
  const { page, done } = await open(t, { width: 700 });
  try {
    await page.waitFor("document.querySelector('figure.code code')", { what: 'the box', ms: 60000 });
    await new Promise((resolve) => setTimeout(resolve, 2000));
    assert.ok(await page.evaluate("document.querySelector('figure.code code').textContent.startsWith('<U+001B>[32m a ')"));
    const longest = await page.evaluate('Math.max(0, ...window.__long)');
    assert.ok(longest < 1000, `a task of ${longest} ms`);
  } finally {
    await done();
  }
});
