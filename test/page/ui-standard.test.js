'use strict';
// The UI standard (docs/ui-standard.md) measured in the real page at 320 and 600 px, dark: one mono size and line on every code surface, equal left
// and right insets in the dialogs and popovers with and without a scrollbar, the /rewind rail 8 from the numbers and 8 from the text, a section
// heading with room under it and no divider, the title row and controls of Manage Directory and Report Issue, the composer's chips and footer, the
// Bookmarks scope toggle and buttons, and the one-line /rewind subtitle and Report Issue intro at 600. Skipped, with the reason, when no browser is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const browser = require('./browser');
const { DARK } = require('./dark-theme');
const { startFullServer } = require('./full-page');
const { StandIn } = require('./stand-in');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const { composerSession } = require('../support/composer-session');
const protocol = require('../../src/core/panel-protocol');
const { COPY: COMPOSER_COPY } = require('../../src/core/composer-copy');
const { COPY: REPORT_COPY } = require('../../src/core/report-copy');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const THEME = { ...DARK, '--vscode-textCodeBlock-background': '#2b2b2b', '--vscode-editor-font-size': '14px', '--vscode-button-secondaryBackground': '#313131', '--vscode-button-secondaryForeground': '#cccccc' };
/** The mono line of the standard and the tolerance of a measured inset (half a pixel of layout rounding). */
const MONO_LINE = '18px';
const SMALL = ['12px', '16px'];
const PNG_8X4 = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAIAAAA8r+mnAAAAQ0lEQVR4nA3LQQHAQAwCQZxEClIiBSm3TpASK+38RxIjLFZEPFFxQjJjbNbEPFNzRgoTHDYkvNBw+UeZ4rIl5ZWWKx+03y3N8IcT5wAAAABJRU5ErkJggg==';
const EPS = 0.5;
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await startFullServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

function transcript() {
  const t = new Transcript();
  t.user('Fix the cookie.');
  const b = t.tool('Bash', { command: 'npm test', description: 'Run the tests' });
  t.result(b.id, '14 passing\nok');
  t.text(['Done:', '```js\nconst a = 1;\nconst b = 2;\n```', '```csv\nflag,before\nHttpOnly,yes\n```'].join('\n\n'));
  return t;
}

async function open(width) {
  const file = path.join(tempDir('test-ui-standard-'), 's.jsonl');
  fs.writeFileSync(file, transcript().text_());
  const stand = new StandIn({ file, live: true });
  const page = await browser.openPage(chrome, server, { width, height: 800, theme: 'vscode-dark' });
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const handler = stand.attach(page);
  page.onMessage = (m) => {
    if (m.type === 'dirs.open') page.post(protocol.message('dirs', { primary: '/home/u/work', primaryShort: '~/work', rows: [{ path: '/home/u/other', short: '~/other', source: 'session' }] })).catch(() => undefined);
    if (m.type === 'report.preview') page.post(protocol.message('report.preview', { text: 'line\n'.repeat(40), seq: m.seq })).catch(() => undefined);
    handler(m);
  };
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.evaluate(`Object.entries(${JSON.stringify(THEME)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post({ type: 'composer.session', ...composerSession() });
  await page.post(protocol.message('report.enabled', { on: true }));
  await page.frames();
  page.stand = stand;
  return page;
}

/** Left and right distance of each `rows` box from the inner edges of `root`, rounded to a tenth. O(rows). */
const INSETS = `(root, rows) => { const d = document.querySelector(root); const r = d.getBoundingClientRect(); const s = getComputedStyle(d);
  const l = r.left + parseFloat(s.borderLeftWidth); const e = r.right - parseFloat(s.borderRightWidth);
  return [...d.querySelectorAll(rows)].filter((n) => n.getClientRects().length).map((n) => { const b = n.getBoundingClientRect(); return [Math.round((b.left - l) * 10) / 10, Math.round((e - b.right) * 10) / 10]; }); }`;
const insets = (page, root, rows) => page.evaluate(`(${INSETS})(${JSON.stringify(root)}, ${JSON.stringify(rows)})`);
/** The number of lines `node` (a selector, or the first node whose text is `text`) is drawn on, with its size and line. */
const LINES = `(q, text) => { const n = text ? [...document.querySelectorAll(q)].find((e) => e.textContent === text) : document.querySelector(q); const s = getComputedStyle(n);
  return { lines: Math.round(n.getBoundingClientRect().height / parseFloat(s.lineHeight)), role: [s.fontSize, s.lineHeight] }; }`;
const lines = (page, q, text) => page.evaluate(`(${LINES})(${JSON.stringify(q)}, ${JSON.stringify(text || '')})`);
const equal = (pairs, what) => {
  assert.ok(pairs.length > 0, `${what}: rows to measure`);
  for (const [l, r] of pairs) assert.ok(Math.abs(l - r) <= EPS, `${what}: left ${l} and right ${r} differ`);
};
const rewindView = (rows) => ({
  type: 'command.view', seq: 3, title: '/rewind', heading: 'Rewind', icon: 'cv-rewind', note: COMPOSER_COPY['cmd.rewind.pick'],
  sections: [{ rows: [{ label: 'Now', hint: 'The conversation as it is', current: true, chips: [{ text: 'Current', tone: 'info' }] },
    ...Array.from({ length: rows }, (_, k) => ({ label: `message ${k}`, n: rows - k, time: `${k}m`, action: k }))] }],
});

for (const width of [320, 600]) {
  test(`at ${width}: every code surface draws the one mono size on the one mono line`, { skip }, async () => {
    const page = await open(width);
    try {
      await page.evaluate("(() => { for (const g of document.querySelectorAll('.group-head[aria-expanded=false]')) g.click(); return true; })()");
      await page.waitFor("document.querySelector('.row-line[data-act] .chev')", { what: 'the tool row' });
      await page.evaluate("(() => { for (const r of document.querySelectorAll('.row-line[data-act]')) { const c = r.querySelector('.chev'); if (c && c.getAttribute('aria-expanded') === 'false') c.click(); } return true; })()");
      await page.waitFor("document.querySelector('.cmd .out') && document.querySelector('.code-body') && document.querySelector('.data-table td')", { what: 'the code surfaces' });
      await page.post({ type: 'command.view', seq: 2, title: '/permissions', heading: 'Permissions', sections: [{ heading: 'Allow', rows: [{ label: 'Bash(npm test:*)', mono: true }] }] });
      await page.waitFor("document.querySelector('.cv-row[data-mono] .cv-label')", { what: 'a mono row' });
      const measured = await page.evaluate(`(() => { const size = getComputedStyle(document.documentElement).getPropertyValue('--familiar-tx-code-size').trim();
        const of = (q) => { const s = getComputedStyle(document.querySelector(q)); return [q, s.fontSize, s.lineHeight]; };
        return { size, rows: ['.code-body', '.cmd .out', '.data-table td', '.cv-row[data-mono] .cv-label'].map(of) }; })()`);
      for (const [q, size, line] of measured.rows) {
        assert.equal(size, measured.size, `${q}: the mono size`);
        assert.equal(line, MONO_LINE, `${q}: the mono line`);
      }
    } finally {
      await page.close();
    }
  });

  test(`at ${width}: fenced blocks, drawn formats and tool bodies are one box with one header row: label left, 24 px actions right`, { skip }, async () => {
    const page = await open(width);
    try {
      await page.evaluate("(() => { for (const g of document.querySelectorAll('.group-head[aria-expanded=false]')) g.click(); return true; })()");
      await page.waitFor("document.querySelector('.row-line[data-act] .chev')", { what: 'the tool row' });
      await page.evaluate("(() => { for (const r of document.querySelectorAll('.row-line[data-act]')) { const c = r.querySelector('.chev'); if (c && c.getAttribute('aria-expanded') === 'false') c.click(); } return true; })()");
      await page.waitFor("document.querySelector('.row .block') && document.querySelector('figure.code .code-head') && document.querySelector('figure.rnd > .rnd-actions')", { what: 'the code surfaces' });
      const m = await page.evaluate(`(() => {
        const look = (q) => { const n = document.querySelector(q); const s = getComputedStyle(n); return [s.borderTopLeftRadius, s.borderTopColor, s.backgroundColor]; };
        const head = (q) => { const h = document.querySelector(q); const r = h.getBoundingClientRect(); const lab = h.querySelector('.code-lang').getBoundingClientRect();
          const buttons = [...h.querySelectorAll('.icon-button')].filter((b) => !b.hidden && b.getClientRects().length); const last = buttons[buttons.length - 1].getBoundingClientRect();
          return { h: Math.round(r.height), label: Math.round(lab.left - r.left), end: Math.round(r.right - last.right), sizes: [...new Set(buttons.map((b) => Math.round(b.getBoundingClientRect().width) + 'x' + Math.round(b.getBoundingClientRect().height)))] }; };
        return { boxes: [look('figure.code'), look('figure.rnd'), look('.row .block')], fence: head('figure.code .code-head'), drawn: head('figure.rnd > .rnd-actions'), toggle: getComputedStyle(document.querySelector('figure.rnd .rnd-toggle')).textDecorationLine };
      })()`);
      assert.deepEqual(m.boxes[1], m.boxes[0], 'a drawn format has the box of a fenced block');
      assert.deepEqual(m.boxes[2], m.boxes[0], 'a tool body has the box of a fenced block');
      assert.equal(m.boxes[0][0], '8px');
      for (const [name, g] of [['fenced block', m.fence], ['drawn format', m.drawn]]) {
        assert.equal(g.h, 28, `${name}: the header row is 28 high`);
        assert.ok(Math.abs(g.label - 12) <= 1, `${name}: the label 12 in (${g.label})`);
        // The last button ends 8 from the edge, so its 16 glyph ends 12 from it, as the label starts 12 in.
        assert.ok(Math.abs(g.end - 8) <= 1, `${name}: the last action 8 from the edge (${g.end})`);
        assert.deepEqual(g.sizes, ['24x24'], `${name}: 24 px actions`);
      }
      assert.equal(m.toggle, 'none', 'Show source is a quiet action, not an underlined link');
    } finally {
      await page.close();
    }
  });

  test(`at ${width}: /rewind keeps its rail 8 from the numbers and 8 from the text, and its rows equal insets with a scrollbar and without`, { skip }, async () => {
    const page = await open(width);
    try {
      for (const rows of [3, 40]) {
        await page.post(rewindView(rows));
        await page.waitFor(`document.querySelectorAll('.cv-layer .cv-row').length === ${rows + 1}`, { what: `${rows} rows` });
        await page.frames();
        const g = await page.evaluate(`(() => { const row = document.querySelectorAll('.cv-layer .cv-row')[1]; const r = row.getBoundingClientRect();
          const rail = r.left + parseFloat(getComputedStyle(row, '::before').left); const num = row.querySelector('.cv-number').getBoundingClientRect(); const main = row.querySelector('.cv-main').getBoundingClientRect();
          const body = document.querySelector('.cv-layer .cv-body'); return { fromNumber: rail - num.right, toText: main.left - rail, scrolls: body.scrollHeight > body.clientHeight || body.parentElement.scrollHeight > body.parentElement.clientHeight }; })()`);
        assert.ok(Math.abs(g.fromNumber - 8) <= EPS, `number to rail ${g.fromNumber}`);
        assert.ok(Math.abs(g.toText - 8) <= EPS, `rail to text ${g.toText}`);
        if (rows === 40) assert.ok(g.scrolls, 'the long list scrolls');
        equal(await insets(page, '.cv-layer .cv-dialog', '.cv-row'), `/rewind with ${rows} rows`);
        const title = await page.evaluate("(() => { const s = getComputedStyle(document.querySelector('.cv-layer .cv-title')); return [s.fontSize, s.fontWeight]; })()");
        assert.deepEqual(title, ['14px', '600'], 'the title role');
        const sub = await lines(page, '.cv-layer .cv-sub');
        assert.deepEqual(sub.role, SMALL, 'the subtitle is one Small line');
        if (width === 600) assert.equal(sub.lines, 1, 'the subtitle fits one line at 600');
      }
      await page.post({ type: 'transcript.rewindAsk', epoch: page.stand.session.epoch, item: 0, text: 'Fix the cookie.', later: 1, edits: true, ready: true });
      await page.waitFor("document.querySelector('.rw-layer .rw-quote')", { what: 'the rewind confirmation' });
      const quote = await insets(page, '.rw-layer .cv-dialog', '.rw-quote');
      equal(quote, 'rewind confirmation');
      assert.ok(quote.every(([l]) => Math.abs(l - 12) <= EPS), `the message 12 from the edge: ${JSON.stringify(quote)}`);
    } finally {
      await page.close();
    }
  });

  test(`at ${width}: Manage Directory has the title row, rows 6 in from both edges and an icon close`, { skip }, async () => {
    const page = await open(width);
    try {
      await page.evaluate("document.getElementById('session-menu-button').click(), true");
      await page.evaluate("document.querySelector('[data-item=manageDir]').click(), true");
      await page.waitFor("document.querySelectorAll('.dirs-row').length === 2", { what: 'the rows' });
      const pairs = await insets(page, '#dirs-dialog', '.dirs-row');
      equal(pairs, 'Manage Directory');
      assert.ok(pairs.every(([l]) => Math.abs(l - 6) <= EPS), `rows 6 from the edge: ${JSON.stringify(pairs)}`);
      const g = await page.evaluate(`(() => { const d = document.getElementById('dirs-dialog').getBoundingClientRect(); const t = document.getElementById('dirs-title'); const c = document.getElementById('dirs-close').getBoundingClientRect(); const s = getComputedStyle(t);
        return { title: [s.fontSize, s.fontWeight], titleLeft: t.getBoundingClientRect().left - d.left, close: [c.width, c.height], closeRight: d.right - c.right, note: getComputedStyle(document.querySelector('.dirs-note')).borderTopWidth }; })()`);
      assert.deepEqual(g.title, ['14px', '600']);
      assert.ok(Math.abs(g.titleLeft - 13) <= 1, `title 12 in from the inner edge (${g.titleLeft})`);
      assert.deepEqual(g.close, [24, 24]);
      assert.equal(g.note, '0px', 'a tag has no edge');
    } finally {
      await page.close();
    }
  });

  test(`at ${width}: Report Issue has an icon close, fields with equal insets on a body that scrolls, thin bars and the mono role`, { skip }, async () => {
    const page = await open(width);
    try {
      await page.post(protocol.message('report.show', {}));
      await page.waitFor("document.querySelector('.rpt-dialog') && !document.querySelector('.rpt-layer').hidden", { what: 'the dialog' });
      await page.post(protocol.message('report.data', { problems: [], selected: 'none', feature: 'other', diagnostics: 'Familiar: 2.0.0\n'.repeat(12) }));
      await page.waitFor("document.getElementById('rpt-preview').textContent.length > 0", { what: 'the preview' });
      const g = await page.evaluate(`(() => { const c = document.querySelector('.rpt-close'); const b = document.querySelector('.rpt-body'); const d = document.getElementById('rpt-diagnostics');
        const cs = getComputedStyle(c); const ds = getComputedStyle(d);
        return { close: [c.getBoundingClientRect().width, c.textContent.trim(), c.getAttribute('aria-label')], scrolls: b.scrollHeight > b.clientHeight, bar: b.offsetWidth - b.clientWidth,
          diag: [ds.fontSize, ds.lineHeight, d.offsetWidth - d.clientWidth - parseFloat(ds.borderLeftWidth) - parseFloat(ds.borderRightWidth)], input: [document.getElementById('rpt-feature').getBoundingClientRect().height, getComputedStyle(document.getElementById('rpt-feature')).borderRadius],
          buttons: [...document.querySelectorAll('.rpt-actions .rpt-btn')].map((n) => [Math.round(n.getBoundingClientRect().height), getComputedStyle(n).borderRadius]) }; })()`);
      assert.deepEqual(g.close, [24, '', 'Close'], 'an icon button named Close');
      assert.ok(g.scrolls, 'the body scrolls at this height');
      assert.ok(g.bar <= 10, `the body's bar is thin and its gutter kept on both edges (${g.bar})`);
      assert.equal(g.diag[0], await page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--familiar-tx-code-size').trim()"));
      assert.equal(g.diag[1], MONO_LINE);
      assert.ok(g.diag[2] <= 5, `the diagnostics bar is 5 wide at most (${g.diag[2]})`);
      assert.deepEqual(g.input, [26, '4px']);
      assert.deepEqual(g.buttons, [[26, '4px'], [26, '4px']]);
      equal(await insets(page, '.rpt-dialog', '.rpt-input'), 'Report Issue');
      const intro = await lines(page, '.rpt-dialog .rpt-muted', REPORT_COPY.intro);
      assert.deepEqual(intro.role, SMALL, 'the intro is Small');
      if (width === 600) assert.equal(intro.lines, 1, 'the intro fits one line at 600');
    } finally {
      await page.close();
    }
  });

  test(`at ${width}: the decisions popover heads its sections with room under them and no divider, and its items keep equal insets`, { skip }, async () => {
    const page = await open(width);
    try {
      await page.post(protocol.message('digest.counts', { waiting: 0, decided: 3, scanning: false, enabled: true }));
      await page.frames();
      await page.evaluate("document.getElementById('decisions').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })), true");
      await page.waitFor("document.querySelector('.dgs-pop') && !document.querySelector('.dgs-pop').hidden", { what: 'the popover' });
      const rows = [1, 2, 3].map((n) => ({ key: `d:${n}`, kind: 'decision', n, text: `Use Mermaid ${n}`, choice: 'Mermaid', evidence: 'CLAUDE.md:42', undoable: true, section: 'decided', state: 'open', at: Date.now() - 3600000, rev: `a0.${n}`, msg: 'a0', canSend: true }));
      await page.post(protocol.message('digest.items', { rows, scanning: false }));
      await page.waitFor("document.querySelectorAll('.dgs-item').length === 3", { what: 'the items' });
      const g = await page.evaluate(`(() => { const h = [...document.querySelectorAll('.dgs-section')].find((n) => n.getClientRects().length); const first = h.nextElementSibling.querySelector('.dgs-item'); const s = getComputedStyle(h);
        return { gap: first.getBoundingClientRect().top - h.getBoundingClientRect().bottom, divider: getComputedStyle(first).borderTopColor, role: [s.fontSize, s.fontWeight, s.lineHeight] }; })()`);
      assert.ok(g.gap >= 4 - EPS, `room under the heading (${g.gap})`);
      assert.equal(g.divider, 'rgba(0, 0, 0, 0)', 'no divider right under the heading (its line is kept clear so rows stay equal)');
      assert.deepEqual(g.role, ['12px', '600', '16px'], 'the section role');
      const items = await insets(page, '.dgs-pop', '.dgs-item');
      equal(items, 'decisions');
      assert.ok(items.every(([l]) => Math.abs(l - 12) <= EPS), `items 12 from both edges: ${JSON.stringify(items)}`);
    } finally {
      await page.close();
    }
  });
  test(`at ${width}: the composer's chips are standard chips 12 from the box edges and 4 apart, and its footer sits 5 from the left, right and bottom edges in the Small role`, { skip }, async () => {
    const page = await open(width);
    try {
      await page.post({ type: 'composer.session', ...composerSession({ tokens: { used: 90000, limit: 200000 }, agents: 2, clock: { visible: true, state: 'warm', minutes: 4, ttl: '5m' } }) });
      for (let k = 0; k < 2; k += 1) {
        await page.evaluate(`(() => { const b = Uint8Array.from(atob(${JSON.stringify(PNG_8X4)}), (c) => c.charCodeAt(0)); const dt = new DataTransfer(); dt.items.add(new File([b], 'shot.png', { type: 'image/png' }));
          document.getElementById('cmp-text').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true; })()`);
      }
      await page.waitFor("document.querySelectorAll('.cmp-chip-item').length === 2", { what: 'two chips' });
      await page.frames();
      const g = await page.evaluate(`(() => { const box = document.getElementById('cmp-box'); const b = box.getBoundingClientRect(); const bs = getComputedStyle(box);
        const inner = { l: b.left + parseFloat(bs.borderLeftWidth), r: b.right - parseFloat(bs.borderRightWidth), t: b.top + parseFloat(bs.borderTopWidth), b: b.bottom - parseFloat(bs.borderBottomWidth) };
        const chips = [...document.querySelectorAll('.cmp-chip-item')]; const c0 = chips[0].getBoundingClientRect(); const c1 = chips[1].getBoundingClientRect(); const cs = getComputedStyle(chips[0]);
        const items = [...document.getElementById('cmp-footer').children].filter((n) => n.getClientRects().length && !n.classList.contains('cmp-spacer'));
        const first = items[0].getBoundingClientRect(); const last = items[items.length - 1].getBoundingClientRect();
        const text = ['cmp-model-name', 'cmp-mode-name', 'cmp-clock-text'].map((id) => { const s = getComputedStyle(document.getElementById(id)); return [s.fontSize, s.lineHeight]; });
        return { chip: { top: c0.top - inner.t, left: c0.left - inner.l, gap: c1.left - c0.right, h: c0.height, radius: cs.borderTopLeftRadius, pad: [cs.paddingLeft, cs.paddingRight], role: [cs.fontSize, cs.lineHeight], border: cs.borderTopWidth, tint: cs.backgroundColor },
          foot: { left: first.left - inner.l, right: inner.r - last.right, bottom: inner.b - last.bottom }, radii: items.filter((n) => n.matches('.cmp-btn, .cmp-chip')).map((n) => [n.id, getComputedStyle(n).borderTopLeftRadius]), text }; })()`);
      assert.ok(Math.abs(g.chip.top - 12) <= EPS && Math.abs(g.chip.left - 12) <= EPS, `chips 12 from the top and the left (${g.chip.top}, ${g.chip.left})`);
      assert.ok(Math.abs(g.chip.gap - 4) <= EPS, `chips 4 apart (${g.chip.gap})`);
      assert.equal(g.chip.h, 24, 'the chip holds its 24 x 21 thumbnail');
      assert.deepEqual([g.chip.radius, g.chip.pad, g.chip.role, g.chip.border], ['4px', ['6px', '6px'], SMALL, '0px'], 'the chip of the standard');
      assert.match(g.chip.tint, /^(color\(srgb|rgba\()/, `the chip is a tint, not an opaque fill (${g.chip.tint})`);
      assert.ok(Math.abs(g.foot.left - g.foot.right) <= EPS && Math.abs(g.foot.bottom - g.foot.left) <= EPS, `the footer 5 from left, right and bottom: ${JSON.stringify(g.foot)}`);
      assert.ok(Math.abs(g.foot.left - 5) <= EPS, `the footer inset (${g.foot.left})`);
      for (const [id, radius] of g.radii) assert.equal(radius, '4px', `${id}: the control radius`);
      for (const role of g.text) assert.deepEqual(role, SMALL, 'footer text in the Small role');
    } finally {
      await page.close();
    }
  });

  test(`at ${width}: the Bookmarks scope toggle is a 26 px segmented control marked by a check alone, and its buttons are 26 px secondary buttons`, { skip }, async () => {
    const page = await open(width);
    try {
      await page.evaluate("document.getElementById('bookmark').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })), true");
      await page.post({ type: 'bookmarks.rows', scope: 'this', rev: 1, total: 2, rows: [{ ref: 'r1', first: 'The cookie had no SameSite', state: 'ok', title: 'Login fix', time: '10:02' }, { ref: 'r2', first: 'Added a test', state: 'ok', title: 'Login fix', time: '10:09' }] });
      await page.waitFor("document.querySelectorAll('.bm-row').length === 2 && document.querySelector('.bm-show').getClientRects().length", { what: 'the rows and Show in session' });
      const button = (q) => `(() => { const n = document.querySelector('${q}'); const s = getComputedStyle(n); return [Math.round(n.getBoundingClientRect().height), s.borderTopLeftRadius, s.paddingLeft, s.backgroundColor !== 'rgba(0, 0, 0, 0)']; })()`;
      const g = await page.evaluate(`(() => { const bar = document.querySelector('.bm-scope'); const segs = [...document.querySelectorAll('.bm-seg')];
        const seg = (n) => { const c = n.querySelector('.bm-seg-check'); const s = getComputedStyle(n); return { checked: n.getAttribute('aria-checked'), check: getComputedStyle(c).display !== 'none', fill: s.backgroundColor, ink: s.color, name: n.textContent }; };
        return { h: Math.round(bar.getBoundingClientRect().height), radius: getComputedStyle(bar).borderTopLeftRadius, segs: segs.map(seg), title: getComputedStyle(document.querySelector('.bm-row .bm-first')).color }; })()`);
      assert.deepEqual([g.h, g.radius], [26, '4px'], 'the segmented control is 26 high, radius 4');
      assert.deepEqual(g.segs.map((s) => [s.checked, s.check]), [['true', true], ['false', false]], 'a check on the current scope only');
      assert.equal(g.segs[0].fill, g.segs[1].fill, 'no fill marks the current scope');
      assert.equal(g.segs[0].ink, g.title, 'the current scope in the title colour');
      assert.notEqual(g.segs[1].ink, g.segs[0].ink, 'the other scope muted');
      assert.deepEqual(g.segs.map((s) => s.name), ['This session', 'All sessions'], 'the check adds nothing to the name');
      assert.deepEqual(await page.evaluate(button('.bm-show')), [26, '4px', '12px', true], 'Show in session');
      await page.post({ type: 'bookmarks.rows', scope: 'this', rev: 2, total: 3, rows: [] });
      await page.waitFor("document.querySelector('.bm-show-all')", { what: 'Show all sessions' });
      assert.deepEqual(await page.evaluate(button('.bm-show-all')), [26, '4px', '12px', true], 'Show all sessions');
    } finally {
      await page.close();
    }
  });

  test(`at ${width}: the session menu, History, the task list, Bookmarks and the queued-message editor keep equal insets`, { skip }, async () => {
    const page = await open(width);
    const click = (q) => page.evaluate(`document.querySelector(${JSON.stringify(q)}).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })), true`);
    try {
      await click('#session-menu-button');
      await page.waitFor("!document.getElementById('session-menu').hidden", { what: 'the menu' });
      const menu = await insets(page, '#session-menu', '.smn-item');
      equal(menu, 'session menu');
      assert.ok(menu.every(([l]) => Math.abs(l - 6) <= EPS), `menu rows 6 from the edge: ${JSON.stringify(menu)}`);
      await click('#session-menu-button');
      await click('#history');
      await page.waitFor("document.querySelectorAll('.history-option').length > 0", { what: 'the History rows' });
      equal(await insets(page, '#history-pop', '.history-option'), 'History');
      await click('#history');
      await page.post({ type: 'transcript.todos', todos: [{ id: 'a', text: 'Read the code', active: '', state: 'done' }, { id: 'b', text: 'Fix it', active: 'Fixing it', state: 'active' }] });
      await page.frames();
      await click('#todo');
      await page.waitFor("document.querySelectorAll('.todo-pop .todo-item').length === 2", { what: 'the task rows' });
      equal(await insets(page, '.todo-pop', '.todo-item'), 'task list');
      await click('#todo');
      await click('#bookmark');
      await page.post({ type: 'bookmarks.rows', scope: 'this', rev: 1, total: 2, rows: [{ ref: 'r1', first: 'The cookie had no SameSite', state: 'ok', title: 'Login fix', time: '10:02' }, { ref: 'r2', first: 'Added a test', state: 'ok', title: 'Login fix', time: '10:09' }] });
      await page.waitFor("document.querySelectorAll('.bm-row').length === 2", { what: 'the bookmark rows' });
      equal(await insets(page, '#pane', '.bm-row'), 'Bookmarks');
      await click('#bookmark');
      await page.post({ type: 'queue.items', items: [{ id: 'q1', text: 'held message', files: [] }] });
      await page.waitFor("document.querySelector('.qi-edit')", { what: 'the queued item' });
      await click('.qi-edit');
      await page.waitFor("document.querySelector('.qi-dialog .qi-field')", { what: 'the editor' });
      const field = await insets(page, '.qi-dialog', '.qi-field');
      equal(field, 'queued-message editor');
      assert.ok(field.every(([l]) => Math.abs(l - 12) <= EPS), `the field 12 from the edge: ${JSON.stringify(field)}`);
    } finally {
      await page.close();
    }
  });
}
