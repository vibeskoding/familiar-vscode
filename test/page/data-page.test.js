'use strict';
// CSV, TSV and JSON fences in a real browser under the panel's policy: a table with a Source toggle, only the rows on screen in the page
// and every row reachable, the JSON tree by keyboard, the full view, hostile cells and 320 px.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Transcript } = require('../core/transcript-fixture');
const { setup } = require('./render-media-hooks');
const { openTranscript, assertClean, key } = require('./render-media-open');

const context = setup(test);
const { skip } = context;

const ROWS = 5000;
const csv = `id,name,note\n${Array.from({ length: ROWS }, (_, i) => `${i},item ${i},"a, b"`).join('\n')}`;
const hostile = 'a\tb\n<img src=https://evil.test/x.png onerror="window.__ran=1">\t=HYPERLINK("https://evil.test")';
const wide = `${Array.from({ length: 250 }, (_, i) => `c${i}`).join(',')}\n${Array.from({ length: 250 }, (_, i) => i).join(',')}`;

function reply(...fences) {
  const t = new Transcript();
  t.user('data');
  t.text(fences.map(([lang, text]) => `\`\`\`${lang}\n${text}\n\`\`\``).join('\n\n'));
  return t;
}

const DATA = 'figure.rnd[data-format="data"]';
const click = (page, selector, index = 0) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)})[${index}].click(), true`);
const count = (page, selector) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);

for (const width of [320, 600]) {
  test(`at ${width} px: a large CSV is a table of the rows on screen; the last row is reachable; Source toggles`, { skip }, async () => {
    const view = await openTranscript(context.chrome, context.server, reply(['csv', csv]), { width });
    const { page } = view;
    try {
      await page.waitFor(`document.querySelector('${DATA} .data-table tbody tr[data-row]')`, { what: 'the table' });
      assert.ok(await count(page, `${DATA} tbody tr[data-row]`) < 100, 'virtualised');
      assert.equal(await page.evaluate(`document.querySelector('${DATA} table').getAttribute('aria-rowcount')`), String(ROWS + 1));
      await page.evaluate(`(() => { const s = document.querySelector('${DATA} .data-scroll'); s.scrollTop = s.scrollHeight; return true; })()`);
      await page.waitFor(`document.querySelector('${DATA} tr[data-row="${ROWS - 1}"]')`, { what: 'the last row' });
      assert.equal(await page.evaluate(`document.querySelector('${DATA} tr[data-row="${ROWS - 1}"] td').textContent`), String(ROWS - 1));
      assert.equal(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
      await click(page, `${DATA} .rnd-toggle`);
      assert.equal(await page.evaluate(`document.querySelector('${DATA}').dataset.view`), 'source');
      await assertClean(view, context.server);
    } finally {
      await view.done();
    }
  });
}

test('a small CSV wraps to the box, headers aligned with their column, with amounts end aligned and no sideways scroll', { skip }, async () => {
  const small = `item,path,cost\ndisk,/srv/data/projects/a-very-long-folder-name/and/another/one/file.txt,"12,345.67 USD"\ncpu,/tmp/x,3.00 USD`;
  const view = await openTranscript(context.chrome, context.server, reply(['csv', small]), { width: 420 });
  const { page } = view;
  try {
    await page.waitFor(`document.querySelectorAll('${DATA} .data-table tbody tr[data-row]').length === 2`, { what: 'the table' });
    const m = await page.evaluate(`(() => { const s = document.querySelector('${DATA} .data-scroll'); const cells = [...s.querySelector('tbody tr').children]; return { scrollBy: s.scrollWidth - s.clientWidth, aligns: cells.map((c) => getComputedStyle(c).textAlign), head: getComputedStyle(s.querySelector('th')).textAlign }; })()`);
    assert.ok(m.scrollBy <= 0, `no sideways scroll (${m.scrollBy})`);
    assert.deepEqual(m.aligns, ['start', 'start', 'end']);
    assert.equal(m.head, 'start');
    await assertClean(view, context.server);
  } finally {
    await view.done();
  }
});

test('a wide CSV keeps dates and names on one line, scrolls in its box and only then takes the keyboard', { skip }, async () => {
  const head = ['team', 'owner', 'started', 'due', 'budget', 'spent', 'share', 'latency', 'build', 'region'];
  const cells = ['Team A', 'Ana Dewi', '2027-01-08', '2027-02-28', '12500 USD', '9120 USD', '72.9%', '120 ms', 'ab12-cd34', 'North hub'];
  const view = await openTranscript(context.chrome, context.server, reply(['csv', `${head.join(',')}\n${cells.join(',')}`]), { width: 400 });
  const { page } = view;
  try {
    await page.waitFor(`document.querySelector('${DATA}.more-end, .data-view.more-end')`, { what: 'the mark of more columns' });
    const m = await page.evaluate(`(() => { const s = document.querySelector('${DATA} .data-scroll'); return { scrollBy: s.scrollWidth - s.clientWidth, tab: s.getAttribute('tabindex'), name: s.getAttribute('aria-label'), heights: new Set([...s.querySelectorAll('th, td')].map((c) => Math.round(c.getBoundingClientRect().height))).size }; })()`);
    assert.ok(m.scrollBy > 0, 'the box scrolls');
    assert.equal(m.tab, '0');
    assert.ok(m.name, 'the box is named');
    assert.equal(m.heights, 1, 'every cell is one line high');
    await assertClean(view, context.server);
  } finally {
    await view.done();
  }
});

test('hostile cells stay text; many columns come a hundred at a time; a broken table shows its source and why', { skip }, async () => {
  const view = await openTranscript(context.chrome, context.server, reply(['tsv', hostile], ['csv', wide], ['csv', 'a,"b']), { width: 600 });
  const { page } = view;
  try {
    await page.waitFor(`document.querySelectorAll('${DATA} tbody tr[data-row]').length === 2 && document.querySelector('${DATA} [data-state="error"]')`, { what: 'the tables' });
    assert.equal(await count(page, `${DATA} table img`), 0);
    assert.match(await page.evaluate(`document.querySelector('${DATA} tbody tr[data-row] td').textContent`), /^<img /);
    assert.equal(await count(page, `${DATA} thead th`), 2 + 100);
    await click(page, `${DATA} .data-more:not([hidden])`);
    assert.equal(await count(page, `${DATA} thead th`), 2 + 200);
    assert.match(await page.evaluate(`document.querySelector('${DATA} [data-state="error"]').textContent`), /not closed/);
    assert.equal(await page.evaluate('window.__ran'), undefined);
    await assertClean(view, context.server);
  } finally {
    await view.done();
  }
});

test('a JSON tree: arrows, Enter and click open and close it, one tab stop, and the full view is a working copy', { skip }, async () => {
  const json = JSON.stringify({ user: { name: 'Ana', tags: ['a', 'b'] }, big: 1 }).replace('"big":1', '"big":12345678901234567890');
  const view = await openTranscript(context.chrome, context.server, reply(['json', json]), { width: 320 });
  const { page } = view;
  try {
    await page.waitFor(`document.querySelector('${DATA} [role="tree"] [role="treeitem"]')`, { what: 'the tree' });
    const lines = () => count(page, `${DATA} [role="treeitem"]`);
    assert.equal(await lines(), 7);
    assert.match(await page.evaluate(`document.querySelector('${DATA} [role="tree"]').textContent`), /12345678901234567890/);
    await page.evaluate(`document.querySelector('${DATA} [role="tree"]').focus()`);
    await key(page, 'ArrowDown');
    await key(page, 'ArrowLeft');
    assert.equal(await lines(), 3);
    assert.equal(await page.evaluate(`document.querySelector('${DATA} [aria-selected="true"]').getAttribute('aria-expanded')`), 'false');
    await key(page, 'Enter');
    assert.equal(await lines(), 7);
    await key(page, 'End');
    assert.equal(await page.evaluate(`document.querySelector('${DATA} [role="tree"]').getAttribute('aria-activedescendant') === document.querySelector('${DATA} [aria-selected="true"]').id`), true);
    await click(page, `${DATA} .rnd-icon[aria-label="Open full view"]`);
    await page.waitFor("document.querySelector('.rnd-full [role=\"treeitem\"]')", { what: 'the full view' });
    await click(page, '.rnd-full [role="treeitem"]', 1);
    assert.equal(await count(page, '.rnd-full [role="treeitem"]'), 3);
    assert.equal(await lines(), 7, 'the box keeps its own state');
    await assertClean(view, context.server);
  } finally {
    await view.done();
  }
});

test('a JSON fence\'s Source view is numbered, coloured and no larger than the editor\'s text; its full view starts at the top', { skip }, async () => {
  const view = await openTranscript(context.chrome, context.server, reply(['json', '{\n  "a": 1,\n  "token": "abc"\n}']), { width: 600 });
  const { page } = view;
  try {
    await page.waitFor(`document.querySelector('${DATA} [role="treeitem"]')`, { what: 'the tree' });
    await page.evaluate("document.documentElement.style.setProperty('--vscode-editor-font-size', '11px'), true");
    await click(page, `${DATA} .rnd-toggle`);
    await page.waitFor(`document.querySelectorAll('${DATA} .rnd-source .src-ln').length === 4 && document.querySelector('${DATA} .rnd-source .hljs-attr')`, { what: 'the source' });
    const m = await page.evaluate(`(() => { const c = document.querySelector('${DATA} .rnd-source code'); return { size: parseFloat(getComputedStyle(c).fontSize), text: c.textContent, align: getComputedStyle(c).textAlign }; })()`);
    assert.ok(m.size <= 11, `no larger than the editor: ${m.size}`);
    assert.equal(m.text.trimEnd(), '{\n  "a": 1,\n  "token": "abc"\n}', 'the chat hides nothing');
    assert.equal(m.align, 'start');
    await click(page, `${DATA} .rnd-toggle`);
    await click(page, `${DATA} .rnd-actions button[aria-label="Open full view"]`);
    await page.waitFor("document.querySelector('.rnd-full [role=\"treeitem\"]')", { what: 'the full view' });
    assert.ok(await page.evaluate("document.querySelector('.rnd-dialog').getBoundingClientRect().top") < 40);
    await assertClean(view, context.server);
  } finally {
    await view.done();
  }
});
