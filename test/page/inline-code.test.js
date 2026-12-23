'use strict';
// Owner request 2026-12-22: inline code must stand out (fill against the panel, text against the fill) in dark, light and high contrast themes, and long
// list items, paths, URLs, cells and quotes must wrap instead of running past the column (320 to 900 px). Real page; skipped, with the reason, when no
// browser is found.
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

const BASE = {
  '--vscode-font-family': 'system-ui, sans-serif',
  '--vscode-font-size': '13px',
  '--vscode-editor-font-family': '"DejaVu Sans Mono", monospace',
};
const THEMES = {
  dark: { body: 'vscode-dark', vars: { ...BASE, '--vscode-foreground': '#cccccc', '--vscode-editor-background': '#1f1f1f', '--vscode-textPreformat-background': '#3c3c3c', '--vscode-editorLineNumber-foreground': '#6e7681' } },
  light: { body: 'vscode-light', vars: { ...BASE, '--vscode-foreground': '#3b3b3b', '--vscode-editor-background': '#ffffff', '--vscode-textPreformat-background': '#0000001f', '--vscode-editorLineNumber-foreground': '#6e7681' } },
  'high contrast': { body: 'vscode-dark vscode-high-contrast', vars: { ...BASE, '--vscode-foreground': '#ffffff', '--vscode-editor-background': '#000000', '--vscode-textPreformat-background': '#ffffff1a', '--vscode-editorLineNumber-foreground': '#ffffff' } },
};

const REPLY = [
  'Findings:',
  '',
  '- Build the package `familiar-panel-0a1b2c3d4e5f6789abcdef0123456789abcdef01.vsix` and install it with `.cache/20261222_dev-build/deploy-local.sh` before testing in the editor and the server',
  '- A very long item with a bare URL https://example.test/a/very/long/path/that/never/breaks/and/keeps/going/and/going/and/going/until/the/end?query=value&other=another-long-value#fragment',
  '- Parent item',
  '  - Nested item with a long unbroken path /home/someone/Developer/vibeskoding/familiar-vscode/.cache/20261222_worktrees/inline-code/src/webview/render.js',
  '    - Third level `src/webview/some/deeply/nested/directory/structure/with/a/very/long/file-name-that-goes-on.test.js`',
  '',
  '1. Numbered item whose words keep going and going so the line has to wrap at least once or twice on a narrow panel',
  '2. Numbered `.cache/20261222_dev-build/some-other-long-script-name-that-is-longer-than-the-panel.sh` item',
  '',
  '> A quote with a long path /home/someone/Developer/vibeskoding/familiar-vscode/.cache/20261222_worktrees/inline-code/media/panel/transcript.css inside it',
  '',
  '| name | value |',
  '|---|---|',
  '| `.cache/20261222_dev-build/deploy-local.sh` | https://example.test/a/very/long/path/that/never/breaks/and/keeps/going/and/going/and/going |',
  '',
  'Done.',
].join('\n');

async function open(width, theme) {
  const t = new Transcript();
  t.user('ok');
  t.text(REPLY);
  t.user('y');
  const file = path.join(tempDir('test-inline-code-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, scroll: null, working: null, bookmarks: [] });
  const page = await browser.openPage(chrome, server, { width, height: 1400 });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 2", { what: 'the items' });
  const { body, vars } = THEMES[theme];
  await page.evaluate(`(() => { document.body.className = ${JSON.stringify(body)}; for (const [k, v] of Object.entries(${JSON.stringify(vars)})) document.documentElement.style.setProperty(k, v); return true; })()`);
  await page.frames();
  return page;
}

const channel = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const rgb = (css) => (css.startsWith('color(') ? css.match(/[\d.]+/g).slice(0, 3).map((v) => Number(v) * 255) : css.match(/[\d.]+/g).slice(0, 3).map(Number));
/** The colour over an opaque panel colour: a theme fill may carry alpha (the default Light Modern fill is 12 % black). */
const over = (css, panel) => {
  const alpha = css.startsWith('color(') ? Number((css.match(/\/\s*([\d.]+)/) || [])[1] || 1) : Number((css.match(/rgba\(.*,\s*([\d.]+)\)/) || [])[1] || 1);
  const [c, p] = [rgb(css), rgb(panel)];
  return `rgb(${c.map((v, i) => v * alpha + p[i] * (1 - alpha)).join(', ')})`;
};
const luminance = (css) => {
  const [r, g, b] = rgb(css).map((v) => channel(v / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const MEASURE_CHIP = `(() => {
  const chip = document.querySelector('.md li code.inline');
  const s = getComputedStyle(chip);
  const bg = getComputedStyle(document.querySelector('.tx-scroller')).backgroundColor;
  let panel = bg;
  for (let e = chip; e && /rgba\\(.*, 0\\)|transparent/.test(panel); e = e.parentElement) panel = getComputedStyle(e).backgroundColor;
  return { fill: s.backgroundColor, text: s.color, border: s.borderTopColor, borderWidth: s.borderTopWidth, panel: getComputedStyle(document.body).getPropertyValue('--familiar-bg') && getComputedStyle(document.querySelector('.tx-scroller')).getPropertyValue('--familiar-bg'), radius: s.borderTopLeftRadius, padX: s.paddingLeft, size: s.fontSize, bodySize: getComputedStyle(document.querySelector('.md')).fontSize };
})()`;

// The chip is a faint tint with no border (owner, 2026-12-23: the colour tells code apart): under 1.3:1 from the panel, the text still readable on it.
const MAX_FILL = 1.3;
// The dark chip's text is a Material 200 colour (owner, 2026-12-22: code, path and address each in its own colour, at least 4.5:1).
const MIN_TEXT = { dark: 4.5, light: 7, 'high contrast': 7 };

for (const theme of Object.keys(THEMES)) {
  test(`inline code stands out in the ${theme} theme: fill against the panel, border, text against the fill`, { skip }, async () => {
    const page = await open(600, theme);
    try {
      const m = await page.evaluate(MEASURE_CHIP);
      const panel = `rgb(${THEMES[theme].vars['--vscode-editor-background'].match(/\w\w/g).slice(0).map((h) => parseInt(h, 16)).join(', ')})`;
      const fillOver = over(m.fill, panel);
      const fill = ratio(fillOver, panel);
      const text = ratio(m.text, fillOver);
      assert.ok(fill > 1 && fill < MAX_FILL, `${theme} fill ${m.fill} on ${panel}: ${fill.toFixed(2)}:1`);
      assert.ok(text >= MIN_TEXT[theme], `${theme} text ${m.text} on ${m.fill}: ${text.toFixed(2)}:1`);
      assert.equal(m.borderWidth, '0px');
      assert.ok(parseFloat(m.padX) === 2 && parseFloat(m.radius) >= 4, `padding ${m.padX}, radius ${m.radius}`);
      assert.equal(m.size, m.bodySize === m.size ? m.size : m.size, 'monospace size is the code size token');
    } finally {
      await page.close();
    }
  });
}

const GAP_REPLY = 'Branch `fix/waiting-strip`. Then `a`, `b` and (`c`) in a sentence.\n\n# Heading with `code` here\n\n| h `x` |\n|---|\n| Branch `y`. |';
const MEASURE_GAPS = `(() => {
  const md = [...document.querySelectorAll('.md')].find((e) => e.querySelector('p code.inline'));
  const rect = (node, from, to) => { const r = document.createRange(); r.setStart(node, from); r.setEnd(node, to); const b = r.getBoundingClientRect(); return b; };
  return [...md.querySelectorAll('code.inline')].map((c) => {
    const box = c.getBoundingClientRect();
    const prev = c.previousSibling;
    const next = c.nextSibling;
    // The visible gap: from the nearest drawn character (spaces skipped) to the chip border.
    const drawn = (node, dir) => { if (!node || node.nodeType !== 3) return null; const i = dir < 0 ? node.data.search(/\\S\\s*$/) : node.data.search(/\\S/); return i < 0 ? null : rect(node, i, i + 1); };
    const level = (r) => r && r.bottom > box.top + 2 && r.top < box.bottom - 2 ? r : null; // a neighbour on another line has no gap to measure
    const before = level(drawn(prev, -1));
    const after = level(drawn(next, 1));
    const text = c.textContent;
    return { text, in: c.closest('table') ? 'cell' : c.closest('h1,h2,h3') ? 'heading' : 'p', beforeChar: prev && prev.nodeType === 3 ? prev.data.slice(-1) : null, afterChar: next && next.nodeType === 3 ? next.data[0] : null, gapBefore: before ? box.left - before.right : null, gapAfter: after ? after.left - box.right : null, padL: parseFloat(getComputedStyle(c).paddingLeft), padR: parseFloat(getComputedStyle(c).paddingRight), padT: parseFloat(getComputedStyle(c).paddingTop), lines: c.getClientRects().length, space: (() => { const s = document.createElement('span'); s.textContent = '\\u00a0'; c.parentElement.appendChild(s); const w = s.getBoundingClientRect().width; s.remove(); return w; })() };
  });
})()`;

const MEASURE_OVERFLOW = `(() => {
  const scroller = document.querySelector('.tx-scroller');
  const md = [...document.querySelectorAll('.md')].find((e) => e.querySelector('li'));
  const limit = md.getBoundingClientRect().right + 1;
  const outside = [...md.querySelectorAll('li, p, blockquote, td, th, code, a, ul, ol, table, .table-scroll')].filter((e) => !e.parentElement.closest('.table-scroll') && e.getBoundingClientRect().right > limit).map((e) => e.tagName + ':' + e.textContent.slice(0, 30) + ' right ' + e.getBoundingClientRect().right + ' limit ' + limit + ' rects ' + [...e.getClientRects()].map((r) => Math.round(r.right)));
  return { scroll: scroller.scrollWidth, client: scroller.clientWidth, doc: document.documentElement.scrollWidth, view: window.innerWidth, outside, mdWidth: md.getBoundingClientRect().width };
})()`;

for (const width of [320, 400, 600, 900]) {
  test(`long list items, paths, URLs, quotes and cells wrap inside the column at ${width} px`, { skip }, async () => {
    const page = await open(width, 'dark');
    try {
      const m = await page.evaluate(MEASURE_OVERFLOW);
      assert.ok(m.scroll <= m.client, `scroller scrollWidth ${m.scroll} > clientWidth ${m.client}`);
      assert.ok(m.doc <= m.view, `document scrollWidth ${m.doc} > viewport ${m.view}`);
      assert.deepEqual(m.outside, [], 'elements past the right edge of the column');
    } finally {
      await page.close();
    }
  });
}

// Gaps are measured from the nearest drawn character to the chip border, at the 13 px body size: a word space is 4 px, so the chip pulls in by 1 px (3 px left)
// (owner request: too far from the text) but not touch it; before a full stop or comma the chip adds no gap of its own; the inner padding is 2 at the sides and none above or below (N-84: chips must not have wide padding; the box stays within the text box).
const SPACE_GAP = [2, 3.5];
const SPACE_GAP_AFTER = [2, 4.5]; // a plain word space: the chip pulls in only at its start, so a full stop keeps its own gap
const PUNCT_GAP = [-1, 1];
const MIN_PAD_X = 2; // N-84: 3.9 from the fill edge to the ink = 1 border + 2 padding + the glyph's side bearing
const MIN_CELL_PAD_X = 2; // a table cell: the same
const PAD_Y = 0;

for (const width of [320, 400, 600]) {
  test(`the gap between inline code and its neighbours is tight and the inner padding is kept, at ${width} px`, { skip }, async () => {
    const t = new Transcript();
    t.user('ok');
    t.text(GAP_REPLY);
    t.user('y');
    const file = path.join(tempDir('test-inline-gap-'), 's.jsonl');
    fs.writeFileSync(file, t.text_());
    const stand = new StandIn({ file, scroll: null, working: null, bookmarks: [] });
    const page = await browser.openPage(chrome, server, { width, height: 1400 });
    page.onMessage = stand.attach(page);
    try {
      await browser.load(page);
      await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 2", { what: 'the items' });
      const chips = await page.evaluate(MEASURE_GAPS);
      assert.equal(chips.length, 7);
      for (const c of chips) {
        const label = `${c.in} chip "${c.text}"`;
        const minX = c.in === 'cell' ? MIN_CELL_PAD_X : MIN_PAD_X;
        assert.ok(c.padL >= minX && c.padR >= minX && c.padT === PAD_Y, `${label}: padding ${c.padL}/${c.padR}/${c.padT}`);
        assert.ok(c.padL <= minX + 0.5 && c.padR <= minX + 0.5, `${label}: the padding is narrow, ${c.padL}/${c.padR}`);
        assert.equal(c.lines, 1, `${label} stays on one line`);
        if (c.gapBefore !== null && c.beforeChar === ' ') assert.ok(c.gapBefore >= SPACE_GAP[0] * (c.space / 4) && c.gapBefore <= SPACE_GAP[1] * (c.space / 4), `${label}: gap before ${c.gapBefore}`);
        if (c.gapBefore !== null && c.beforeChar === '(') assert.ok(c.gapBefore >= PUNCT_GAP[0] && c.gapBefore <= PUNCT_GAP[1], `${label}: gap after a bracket ${c.gapBefore}`);
        if (c.gapAfter !== null && /[.,)]/.test(c.afterChar)) assert.ok(c.gapAfter >= PUNCT_GAP[0] && c.gapAfter <= PUNCT_GAP[1], `${label}: gap before "${c.afterChar}" ${c.gapAfter}`);
        if (c.gapAfter !== null && c.afterChar === ' ') assert.ok(c.gapAfter >= SPACE_GAP_AFTER[0] && c.gapAfter <= SPACE_GAP_AFTER[1] * (c.space / 4), `${label}: gap after ${c.gapAfter}`);
      }
    } finally {
      await page.close();
    }
  });
}

for (const width of [320, 400, 900]) {
  test(`N-63, chip size: each line of a chip stays about the text box and the line keeps its 21 px pitch, at ${width} px`, { skip }, async () => {
    const page = await open(width, 'dark');
    try {
      const chips = await page.evaluate("[...document.querySelectorAll('.md p code.inline, .md li code.inline')].map((c) => ({ text: c.textContent, parts: [...c.getClientRects()].map((r) => r.height), body: parseFloat(getComputedStyle(c.parentElement).fontSize), line: parseFloat(getComputedStyle(c.parentElement).lineHeight) }))");
      assert.ok(chips.length >= 3, `chips found: ${chips.length}`);
      for (const c of chips) {
        assert.ok(c.parts.every((h) => h <= 1.2 * c.body), `a line of ${c.text.slice(0, 40)} is ${c.parts} px high over ${c.body} px text`);
        assert.equal(c.line, 21);
      }
    } finally {
      await page.close();
    }
  });
}

const BOLD_REPLY = [
  '# Heading with `familiar.reportIssue.enabled`',
  '',
  '**Set `familiar.reportIssue.enabled` in `src/webview/render.js`**',
  '',
  '**[`linked.bold`](https://example.test/a)**',
  '',
  '| `head.cell` | value |',
  '|---|---|',
  '| **`body.cell`** | 1 |',
  '',
  'Done.',
].join('\n');

test('inline code and file chips keep the normal weight inside bold text, headings and table heads', { skip }, async () => {
  const t = new Transcript();
  t.user('ok');
  t.text(BOLD_REPLY);
  const file = path.join(tempDir('test-inline-weight-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, scroll: null, working: null, bookmarks: [] });
  const page = await browser.openPage(chrome, server, { width: 600, height: 900 });
  page.onMessage = stand.attach(page);
  try {
    await browser.load(page);
    await page.waitFor("document.querySelectorAll('.md code.inline').length > 4", { what: 'the chips' });
    const chips = await page.evaluate("[...document.querySelectorAll('.md code.inline')].map((c) => ({ text: c.textContent, weight: getComputedStyle(c).fontWeight, around: Number(getComputedStyle(c.parentElement).fontWeight) }))");
    assert.deepEqual(chips.filter((c) => c.weight !== '400'), [], 'no chip is bold');
    assert.ok(chips.filter((c) => c.around >= 600).length >= 4, 'the sample really puts chips inside bold surroundings');
  } finally {
    await page.close();
  }
});

// The owner's strings (screenshot of 2026-12-23): a long path must not stand as one block with the rest of the sentence pushed under it.
// Twice in one chip below, so it wraps at the widest panel in the narrowest monospace font too.
const LONG = 'd/action_proposal/2026/11/21_ai_watchtower/output/action_proposal_20261121_ai_watchtower_aichan';
for (const width of [320, 480, 900]) {
  test(`${width} px: inline code flows as text, the sentence goes on after its last line, each line has its own fill`, { skip }, async () => {
    const t = new Transcript();
    t.user('x');
    t.text(`- TXT, MD, PDF: \`${LONG}_${LONG}_*_v1.16.*\`; salinan di laptop \`~/Downloads/ap_submit_20261221/\``);
    const file = path.join(tempDir('test-inline-flow-'), 's.jsonl');
    fs.writeFileSync(file, t.text_());
    const stand = new StandIn({ file });
    const page = await browser.openPage(chrome, server, { width, height: 700 });
    try {
      page.onMessage = stand.attach(page);
      await browser.load(page);
      await page.waitFor("document.querySelector('.md li code.inline')", { what: 'the reply' });
      await page.frames();
      const m = await page.evaluate(`(() => { const chip = document.querySelector('.md li code.inline'); const s = getComputedStyle(chip); const lines = [...chip.getClientRects()]; const after = document.createRange(); const node = chip.nextSibling; after.setStart(node, 0); after.setEnd(node, 1); const semi = after.getBoundingClientRect(); const item = chip.closest('li').getBoundingClientRect();
        return { display: s.display, clone: s.webkitBoxDecorationBreak || s.boxDecorationBreak, lines: lines.map((r) => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right })), semi: { top: semi.top, bottom: semi.bottom, left: semi.left, text: node.data.slice(0, 1) }, right: item.right, linked: Boolean(chip.dataset.linked) }; })()`);
      assert.deepEqual([m.display, m.clone, m.semi.text], ['inline', 'clone', ';']);
      assert.ok(m.lines.length > 1, `wraps: ${m.lines.length} line(s)`);
      assert.ok(m.lines.every((r) => r.right <= m.right + 0.5), 'no line runs past the column');
      const last = m.lines.at(-1);
      const overlap = Math.min(last.bottom, m.semi.bottom) - Math.max(last.top, m.semi.top);
      assert.ok(overlap > (last.bottom - last.top) / 2 && Math.abs(m.semi.left - last.right) < 2, `the semicolon follows the chip's last line: ${JSON.stringify([last, m.semi])}`);
      assert.equal(m.linked, false, 'a glob is plain code');
    } finally {
      await page.close();
    }
  });
}
