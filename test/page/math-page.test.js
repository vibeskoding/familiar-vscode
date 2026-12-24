'use strict';
// Math in a real browser under the panel's policy: inline, block and fence, a bad formula, hostile TeX, the keyboard, 320 px.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Transcript } = require('../core/transcript-fixture');
const { harness, skip, CLEAN } = require('./render-open');

const open = harness(test);
const reply = (md) => {
  const t = new Transcript();
  t.user('math');
  t.text(md);
  return t;
};
const SAMPLE = [
  'Euler: $e^{i\\pi} + 1 = 0$, a price of $5 and $10, and \\(\\sqrt{x^2+1}\\).',
  '$$\n\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}\n$$',
  '$$\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} \\quad \\cancel{x} + \\vec{v} + \\mathbb{R} + \\color{red}{r} + \\boxed{y}$$',
  '```math\n\\sum_{n=1}^{\\infty} \\frac{1}{n^2} = \\frac{\\pi^2}{6}\n```',
  'A bad one: $\\frac{1}{$ and $\\nosuchcommand$.',
  '$$\nf(x) = a_0 + a_1 x + a_2 x^2 + a_3 x^3 + a_4 x^4 + a_5 x^5 + a_6 x^6 + a_7 x^7 + a_8 x^8 + a_9 x^9 + a_{10} x^{10}\n$$',
].join('\n\n');

for (const theme of ['dark', 'light', 'high-contrast']) {
  test(`math is drawn as MathML at 320 px, ${theme}`, { skip }, async () => {
    const { page, shot, clean, done } = await open(reply(SAMPLE), { theme });
    try {
      await page.waitFor("document.querySelector('figure.rnd[data-format=\"math\"] .rnd-box math') && document.querySelectorAll('.md .math math').length >= 4", { what: 'formulas' });
      await page.frames();
      await shot('math');
      const m = await page.evaluate(`(() => ({
        money: document.querySelector('.md p').textContent.includes('$5 and $10'),
        errors: [...document.querySelectorAll('.math-error')].map((e) => [e.textContent, e.title.slice(0, 16)]),
        matrix: document.querySelector('mtable') !== null,
      }))()`);
      assert.equal(m.money, true);
      assert.equal(m.errors.length, 2, JSON.stringify(m.errors));
      assert.equal(m.matrix, true);
      assert.deepEqual(await clean(), CLEAN);
    } finally {
      await done();
    }
  });
}

test('hostile TeX makes no link, image, id, request or script, and stays inside its box', { skip }, async () => {
  const hostile = [
    '\\href{https://evil.example/}{x}', '\\url{javascript:alert(1)}', '\\includegraphics{https://evil.example/a.png}', '\\htmlData{act=copy}{x}', '\\htmlId{composer}{x}',
    '\\label{composer} x', '\\class{header}{x}', '\\colorbox{url(https://evil.example/a)}{x}', '\\rule{100000em}{100000em}', '\\def\\a{\\a\\a}\\a',
    '\\raisebox{40em}{up}', '\\text{<img src=x onerror=alert(1)>}',
  ];
  const { page, clean, done } = await open(reply(hostile.map((h) => `$$${h}$$`).join('\n\n')));
  try {
    await page.waitFor(`document.querySelectorAll('.math-block math, .math-block.math-error').length >= ${hostile.length}`, { what: 'every formula drawn or refused' });
    await page.frames();
    const found = await page.evaluate(`(() => {
      const box = [...document.querySelectorAll('.math-block')];
      return { bad: box.flatMap((b) => [...b.querySelectorAll('a, img, script, [id], [href], [src], [data-act]')].map((e) => e.outerHTML.slice(0, 80))),
        height: Math.max(...box.map((b) => b.getBoundingClientRect().height)) };
    })()`);
    assert.deepEqual(found.bad, []);
    assert.ok(found.height < 2500, `tallest ${found.height}`);
    assert.deepEqual(await clean(), CLEAN);
  } finally {
    await done();
  }
});

test('the fence switches to its source by keyboard, the full view opens the preview tab, a wide block takes focus', { skip }, async () => {
  const { page, clean, done } = await open(reply(SAMPLE));
  try {
    await page.waitFor("document.querySelector('figure.rnd .rnd-box math')", { what: 'the fence' });
    await page.evaluate("document.querySelector('.rnd-toggle').focus(), true");
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await page.waitFor("document.querySelector('figure.rnd').dataset.view === 'source'", { what: 'the source view' });
    const sent = [];
    const host = page.onMessage;
    page.onMessage = (m) => {
      sent.push(m);
      return host(m);
    };
    await page.evaluate("document.querySelector('figure.rnd [aria-label=\"Open full view\"]').click(), true");
    for (let i = 0; i < 50 && !sent.some((m) => m.type === 'preview.open'); i += 1) await page.frames();
    assert.deepEqual(sent.filter((m) => m.type === 'preview.open').map((m) => m.lang), ['math'], 'the host is asked for the preview tab');
    assert.equal(await page.evaluate("[...document.querySelectorAll('.md > .math-block')].some((b) => b.tabIndex === 0)"), true);
    assert.deepEqual(await clean(), CLEAN);
  } finally {
    await done();
  }
});

test('a padded matrix and a macro bomb are refused at once with their source kept; the page stays responsive', { skip }, async () => {
  // Before the guard (appsec, 2026-12-23) Temml padded every row to the widest: these 4,000 characters made a million cells (6 s or more,
  // 8,000 characters ran out of memory), and the macro copied a 4,000-character body a thousand times.
  const padded = `$$\\begin{matrix}${'a&'.repeat(1000)}${'\\\\'.repeat(1000)}\\end{matrix}$$`;
  const bomb = `$$\\def\\a{${'x'.repeat(4000)}}${'\\a'.repeat(1000)}$$`;
  const { page, clean, done } = await open(reply(`${padded}\n\n${bomb}\n\n$$x^2$$`));
  try {
    // A formula is drawn when it comes near the view: show each in turn.
    for (let i = 0; i < 3; i += 1) {
      await page.evaluate(`document.querySelectorAll('.md > .math-block')[${i}].scrollIntoView(), true`);
      await page.frames();
    }
    await page.waitFor("document.querySelectorAll('.math-block.math-error').length === 2 && document.querySelector('.math-block math')", { what: 'both refused, the small one drawn' });
    const found = await page.evaluate(`(() => ({
      sources: [...document.querySelectorAll('.math-block.math-error .math-tex')].map((c) => c.textContent.length),
      titles: [...document.querySelectorAll('.math-block.math-error')].map((b) => b.title),
      cells: document.querySelectorAll('mtd').length,
    }))()`);
    assert.deepEqual(found.sources, [padded.length, bomb.length]);
    assert.match(found.titles[0], /too many to draw/);
    assert.match(found.titles[1], /macros make more than \d+ characters|Too many expansions/);
    assert.equal(found.cells, 0);
    assert.deepEqual(await clean(), CLEAN);
  } finally {
    await done();
  }
});
