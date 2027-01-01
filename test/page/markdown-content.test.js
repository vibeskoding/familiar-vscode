'use strict';
// Reply content in the real page: the copy button of a code block (LC-044), task lists, footnotes, loose lists and images (FC-TRN-19).
// Skipped, with the reason, when no browser is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;
const TOLERANCE = 2;
const WIDTH = 900;
const SHOTS = process.env.FAMILIAR_SHOT_DIR ? path.resolve(process.env.FAMILIAR_SHOT_DIR) : undefined;

const DARK = {
  '--vscode-foreground': '#cccccc',
  '--vscode-descriptionForeground': '#9d9d9d',
  '--vscode-editor-background': '#1f1f1f',
  '--vscode-editorWidget-background': '#202020',
  '--vscode-editorWidget-border': '#454545',
  '--vscode-panel-border': '#2b2b2b',
  '--vscode-textCodeBlock-background': '#2b2b2b',
  '--vscode-textLink-foreground': '#4daafc',
  '--vscode-textBlockQuote-border': '#616161',
  '--vscode-font-family': 'system-ui, sans-serif',
  '--vscode-font-size': '13px',
  '--vscode-editor-font-family': '"DejaVu Sans Mono", monospace',
  '--vscode-icon-foreground': '#cccccc',
  '--vscode-toolbar-hoverBackground': '#5a5d5e50',
  '--vscode-toolbar-activeBackground': '#63666750',
  '--vscode-focusBorder': '#0078d4',
  '--vscode-gitDecoration-addedResourceForeground': '#81b88b',
  '--vscode-gitDecoration-deletedResourceForeground': '#c74e39',
  '--vscode-input-background': '#313131',
  '--vscode-input-foreground': '#cccccc',
  '--vscode-input-border': '#3c3c3c',
  '--vscode-input-placeholderForeground': '#989898',
  '--vscode-button-background': '#0078d4',
  '--vscode-errorForeground': '#f85149',
  '--vscode-inputValidation-errorBorder': '#be1100',
  '--vscode-editorWarning-foreground': '#cca700',
  '--vscode-progressBar-background': '#0e70c0',
  '--vscode-charts-green': '#89d185',
  '--vscode-list-hoverBackground': '#2a2d2e',
};

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});


const REPLY = [
  '- [x] done item',
  '- [ ] open item',
  '',
  'Fact[^1] and more.',
  '',
  '- loose one',
  '',
  '- loose two',
  '',
  '![the chart](https://example.test/c.png)',
  '',
  '```js',
  'const wide = "' + 'x'.repeat(400) + '";',
  '```',
  '',
  '',
  '1. one',
  '   1. nested',
  '2. two',
  '',
  '---',
  '',
  '```ts',
  '// comment',
  'export function f(a: number): string { return `n${a}` + "s"; }',
  '```',
  '',
  '[^1]: The note.',
].join('\n');

async function open(width = 900, theme = 'vscode-light', reply = REPLY) {
  const t = new Transcript();
  t.user('ok');
  t.text(reply);
  t.user('y');
  const file = path.join(tempDir('test-md-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, scroll: null, working: null, bookmarks: [] });
  const page = await browser.openPage(chrome, server, { width, height: 1200, theme });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 2", { what: 'the items' });
  await page.evaluate(`(() => { for (const [k, v] of Object.entries(${JSON.stringify(DARK)})) document.documentElement.style.setProperty(k, v); return true; })()`);
  return page;
}

const MD = "[...document.querySelectorAll('.md')].pop()";

test('a code block has its buttons in the header at rest, and its body wraps by default, scrolls sideways with wrap off and is reachable by keyboard', { skip }, async () => {
  const page = await open();
  try {
    const buttons = await page.evaluate(`[...${MD}.querySelectorAll('figure.code .code-head button')].map((b) => [b.getAttribute('aria-label'), getComputedStyle(b).opacity, b.getBoundingClientRect().width > 0])`);
    assert.deepEqual(buttons.slice(0, 3), [['Copy code', '1', true], ['Wrap lines', '1', true], ['Open in editor', '1', true]]);
    assert.equal(await page.evaluate(`(() => { const b = ${MD}.querySelector('.code-body'); const wrapped = b.scrollWidth <= b.clientWidth; ${MD}.querySelector('.code-wrap').click(); return wrapped; })()`), true, 'wrapped by default');
    const body = await page.evaluate(`(() => { const b = ${MD}.querySelector('.code-body'); return { scrolls: b.scrollWidth > b.clientWidth, overflow: getComputedStyle(b).overflowX, tab: b.tabIndex, column: ${MD}.getBoundingClientRect().width, fig: ${MD}.querySelector('figure.code').getBoundingClientRect().width }; })()`);
    assert.equal(body.overflow, 'auto');
    assert.ok(body.scrolls, 'a long line scrolls inside the block');
    assert.equal(body.tab, 0);
    assert.ok(body.fig <= body.column + 1, 'the block never widens the column');
  } finally {
    await page.close();
  }
});

test('a task item shows a disabled checkbox and no bullet; a loose list keeps the list gap, not the paragraph gap', { skip }, async () => {
  const page = await open();
  try {
    const m = await page.evaluate(`(() => {
      const md = ${MD};
      const boxes = [...md.querySelectorAll('input.task-box')];
      const lists = [...md.querySelectorAll(':scope > ul')];
      const loose = [...lists[1].querySelectorAll(':scope > li')];
      return { n: boxes.length, checked: boxes.map((b) => b.checked), disabled: boxes.every((b) => b.disabled), bullet: getComputedStyle(md.querySelector('li.task')).listStyleType,
        gap: loose[1].getBoundingClientRect().top - loose[0].getBoundingClientRect().bottom, boxLeft: boxes[0].getBoundingClientRect().left, itemLeft: md.querySelector('li.task').getBoundingClientRect().left };
    })()`);
    assert.deepEqual(m.checked, [true, false]);
    assert.ok(m.disabled);
    assert.equal(m.bullet, 'none');
    assert.ok(m.gap <= 7, `loose list gap ${m.gap}`);
    assert.ok(m.boxLeft < m.itemLeft, 'the box hangs in the marker column');
  } finally {
    await page.close();
  }
});

test('a footnote reference jumps to its note, the note jumps back, and an image is only its alt text', { skip }, async () => {
  const page = await open();
  try {
    await page.evaluate(`${MD}.querySelector('a[data-fn]').click(), true`);
    assert.equal(await page.evaluate('document.activeElement.dataset.fnId'), '1');
    await page.evaluate(`${MD}.querySelector('a[data-fn-back]').click(), true`);
    assert.equal(await page.evaluate('document.activeElement.dataset.fn'), '1');
    const image = await page.evaluate(`(() => { const a = ${MD}.querySelector('.image-alt'); return { text: a.textContent, imgs: ${MD}.querySelectorAll('img').length, links: ${MD}.querySelectorAll('a.image-link, .image-alt a').length }; })()`);
    assert.equal(image.text, 'the chart');
    assert.equal(image.imgs, 0);
    assert.equal(image.links, 0);
  } finally {
    await page.close();
  }
});

test('screenshots of the reply content per width and theme kind (only when FAMILIAR_SHOTS_DIR names a folder)', { skip: skip || !process.env.FAMILIAR_SHOTS_DIR }, async () => {
  for (const [width, theme] of [[320, 'vscode-dark'], [900, 'vscode-dark'], [900, 'vscode-light']]) {
    const page = await open(width, theme);
    try {
      await page.evaluate("document.querySelector('.tx-scroller').scrollTo(0, 0), true");
      const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(process.env.FAMILIAR_SHOTS_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.FAMILIAR_SHOTS_DIR, `markdown-${theme.slice(7)}-${width}.png`), Buffer.from(data, 'base64'));
    } finally {
      await page.close();
    }
  }
});

const TABLES = [
  '| Id | Task | Status | Count |',
  '|:--|:--|:-:|--:|',
  '| 1 | Perbaiki tabel supaya lebar kolom mengikuti isi dan tidak terlalu sempit sama sekali | `merged` | 1.204 |',
  '| 22 | Dokumentasi `src/webview/render.js` | ok | 9 |',
  '',
  '| A | B | C | D |',
  '|---|---|---|---|',
  '| `averyveryverylongidentifier_number_one` | `another_extremely_long_identifier_two` | `third_long_identifier_goes_here_3` | 400000 |',
].join('\n');

const TABLE_MEASURE = `(() => {
  const tables = [...document.querySelectorAll('.md')].pop().querySelectorAll('.table');
  const w = (el) => el.getBoundingClientRect().width;
  const probe = (prop, token) => { const d = document.createElement('div'); d.style[prop] = 'var(' + token + ')'; document.body.append(d); const v = getComputedStyle(d)[prop]; d.remove(); return v; };
  const col = document.getElementById('tx-scroller');
  const info = (t) => {
    const box = t.querySelector('.table-scroll');
    const table = t.querySelector('table');
    const cells = [...table.querySelectorAll('th, td')];
    const cs = getComputedStyle(table);
    const th = getComputedStyle(table.querySelector('th'));
    return {
      boxOverflowX: getComputedStyle(box).overflowX,
      boxScroll: box.scrollWidth, boxClient: box.clientWidth,
      widths: [...table.rows[0].cells].map(w),
      cellOverflow: cells.filter((c) => c.scrollWidth > c.clientWidth + 1).length,
      aligns: [...table.rows[1].cells].map((c) => getComputedStyle(c).textAlign),
      border: cs.borderTopColor, fill: cs.backgroundColor, thWeight: th.fontWeight, thFill: th.backgroundColor,
    };
  };
  return {
    page: { scroll: col.scrollWidth, client: col.clientWidth },
    probes: { border: probe('borderTopColor', '--familiar-table-border'), fill: probe('backgroundColor', '--familiar-table-fill') },
    tables: [...tables].map(info),
  };
})()`;

test('tables: columns follow their content, no column is narrower than its longest word, alignment from the Markdown is kept', { skip }, async () => {
  for (const width of [900, 400, 320]) {
    const page = await open(width, 'vscode-light', TABLES);
    try {
      const { tables: [t] } = await page.evaluate(TABLE_MEASURE);
      assert.equal(t.cellOverflow, 0, `no cell content is cut or overflows at ${width}`);
      const [id, task, status, count] = t.widths;
      assert.ok(task > id * 2, `the text column (${task}) is wider than the id column (${id}) at ${width}`);
      assert.ok(id < 60, `the id column keeps its natural width (${id}) at ${width}`);
      assert.ok(count < task, `the number column (${count}) is narrower than the text column at ${width}`);
      assert.ok(status > 50, `the chip column is not squeezed to a letter (${status}) at ${width}`);
      assert.deepEqual(t.aligns, ['start', 'start', 'center', 'end']);
    } finally {
      await page.close();
    }
  }
});

test('tables: long chips wrap before anything scrolls, where their columns would fall below about 16 characters the box scrolls, and the transcript never scrolls sideways', { skip }, async () => {
  for (const width of [900, 400, 320]) {
    const page = await open(width, 'vscode-light', TABLES);
    try {
      const m = await page.evaluate(TABLE_MEASURE);
      const wide = m.tables[1];
      assert.equal(wide.boxOverflowX, 'auto');
      assert.equal(wide.boxScroll > wide.boxClient, width < 900, `the box scrolls only below 900 (${wide.boxScroll}, ${wide.boxClient} at ${width})`);
      assert.equal(wide.cellOverflow, 0, 'no chip is cut or overflows its cell');
      assert.ok(m.page.scroll <= m.page.client, `the transcript has no sideways scroll at ${width} (${m.page.scroll} > ${m.page.client})`);
    } finally {
      await page.close();
    }
  }
});

test('tables: border, fill and header weight come from the tokens, in dark and light themes', { skip }, async () => {
  for (const theme of ['vscode-dark', 'vscode-light']) {
    const page = await open(600, theme, TABLES);
    try {
      const m = await page.evaluate(TABLE_MEASURE);
      const t = m.tables[0];
      assert.equal(t.border, m.probes.border, `border is --familiar-table-border in ${theme}`);
      assert.equal(t.fill, m.probes.fill, `fill is --familiar-table-fill in ${theme}`);
      assert.equal(t.thFill, 'rgba(0, 0, 0, 0)', 'the header row has the table fill, no separate one');
      assert.ok(Number(t.thWeight) >= 600);
    } finally {
      await page.close();
    }
  }
});

test('tables: a table is as wide as its content needs and never wider than the column', { skip }, async () => {
  const page = await open(900, 'vscode-light', '| a | b |\n|---|---|\n| 1 | two words |\n');
  try {
    const m = await page.evaluate(`(() => { const t = [...document.querySelectorAll('.md')].pop().querySelector('.table table'); return { table: t.getBoundingClientRect().width, col: t.closest('.md').getBoundingClientRect().width }; })()`);
    assert.ok(m.table < m.col / 2, `a small table shrinks to its content (${m.table} of ${m.col})`);
  } finally {
    await page.close();
  }
});

const IDS = [
  '| Id | Pertanyaan | Rekomendasi |',
  '|---|---|---|',
  '| Q-D1 | Klik langsung kirim, atau isi draf dulu? | Setting `familiar.digest.answerMode`, bawaan kirim langsung |',
  '| Q-D2 | Undo satu klik atau dua langkah? | Dua langkah di `fix/no-limits` v1.7.3 |',
  '| a-very-long-hyphenated-token-that-is-more-than-24-chars | Panjang | Tidak |',
  '',
  'Dengan rekomendasi di atas, Q-D1 sampai Q-D6 bisa dikerjakan tanpa menunggu jawaban. Saya belum membuat apa pun.',
].join('\n');

test('tables: a short hyphenated id stays on one line, a long one may break, and the text is unchanged', { skip }, async () => {
  for (const width of [900, 400, 320]) {
    const page = await open(width, 'vscode-light', IDS);
    try {
      const m = await page.evaluate(`(() => {
        const md = [...document.querySelectorAll('.md')].pop();
        const cells = [...md.querySelectorAll('tbody tr')].map((r) => r.cells[0]);
        return {
          texts: cells.map((c) => c.textContent),
          lines: cells.slice(0, 2).map((c) => [...c.querySelectorAll('.nb')].map((n) => n.getClientRects().length)),
          longSpans: cells[2].querySelectorAll('.nb').length,
          md: md.querySelector('.table').dataset.md.split('\\n')[2],
          idWidth: cells[0].getBoundingClientRect().width,
        };
      })()`);
      assert.deepEqual(m.texts.slice(0, 2), ['Q-D1', 'Q-D2'], 'the characters are the source characters');
      assert.deepEqual(m.lines, [[1], [1]], `Q-D1 and Q-D2 are one line each at ${width}`);
      assert.equal(m.longSpans, 0, 'a word of more than 24 characters is left breakable');
      assert.ok(m.md.startsWith('| Q-D1 |'), 'Copy as Markdown keeps the source');
      assert.ok(m.idWidth >= 40, `the id column is at least as wide as the id (${m.idWidth}) at ${width}`);
    } finally {
      await page.close();
    }
  }
});

// The button fades in where the pointer can hover (Windows, macOS, a desktop Linux; headless Linux has no hover and always shows it),
// so its opacity is read once the fade is over, not at its first frame.
const SETTLED = 'Promise.all(btn.getAnimations().map((a) => a.finished))';

test('tables: the copy button sits inside the box, never touches the next paragraph, and is reachable by keyboard', { skip }, async () => {
  for (const width of [900, 600, 320]) {
    const page = await open(width, 'vscode-light', IDS);
    try {
      const m = await page.evaluate(`(async () => {
        const md = [...document.querySelectorAll('.md')].pop();
        const box = md.querySelector('.table').getBoundingClientRect();
        const btn = md.querySelector('.table-copy');
        btn.focus();
        await ${SETTLED};
        const b = btn.getBoundingClientRect();
        const next = md.querySelector('.table + p').getBoundingClientRect();
        return { focused: document.activeElement === btn, tab: btn.tabIndex, opacity: getComputedStyle(btn).opacity, name: btn.getAttribute('aria-label'),
          inside: b.left >= box.left && b.right <= box.right && b.top >= box.top && b.bottom <= box.bottom, overlapsNext: b.bottom > next.top && b.top < next.bottom && b.right > next.left && b.left < next.right };
      })()`);
      assert.equal(m.focused, true, 'focusable');
      assert.ok(m.tab >= 0);
      assert.equal(m.opacity, '1', 'visible on focus');
      assert.ok(m.name);
      assert.equal(m.inside, true, `inside the table box at ${width}`);
      assert.equal(m.overlapsNext, false, `does not cover the paragraph below at ${width}`);
    } finally {
      await page.close();
    }
  }
});

test('tables: the copy button never covers table text: it stands beside the table and costs no height, or above it in a narrow message with no room beside', { skip }, async () => {
  for (const width of [320, 400, 639, 900]) {
    const page = await open(width, 'vscode-light', IDS);
    try {
      const m = await page.evaluate(`(async () => {
        const md = [...document.querySelectorAll('.md')].pop();
        const btn = md.querySelector('.table-copy');
        btn.focus();
        await ${SETTLED};
        const b = btn.getBoundingClientRect();
        const table = md.querySelector('table').getBoundingClientRect();
        const hits = [];
        for (const cell of md.querySelectorAll('th, td')) {
          const r = document.createRange();
          r.selectNodeContents(cell);
          for (const q of r.getClientRects()) if (b.right > q.left && b.left < q.right && b.bottom > q.top && b.top < q.bottom) hits.push(cell.textContent.slice(0, 20));
        }
        return { hits, beside: b.left >= table.right - 0.5, above: b.bottom <= table.top + 0.5, opacity: getComputedStyle(btn).opacity, page: document.getElementById('tx-scroller').scrollWidth - document.getElementById('tx-scroller').clientWidth };
      })()`);
      assert.deepEqual(m.hits, [], `the button covers no cell text at ${width}`);
      assert.equal(m.opacity, '1');
      if (width >= 639) assert.ok(m.beside, `beside the table at ${width}`);
      else assert.ok(m.beside || m.above, `beside or above the table at ${width}`);
      assert.ok(m.page <= 0, `no sideways scroll at ${width}`);
    } finally {
      await page.close();
    }
  }
});
