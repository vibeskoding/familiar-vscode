'use strict';
// The bottom edge of the chat list and the floating pinned prompt (owner, 2026-12-24), in a real browser in dark, light and high contrast. Rules, reusable
// by the mobile app:
//   E1  the list's bottom fade ends at the dock's top edge (the composer box, or a pending card above it): no flat band of plain background between the
//       last visible text and the dock, with or without the jump-to-latest button, idle, streaming, with a queued message and with a card;
//   E2  the jump button stays above the dock;
//   E3  the pinned prompt has a border of the composer box's current colour and width: a faint hairline of Familiar's orange at rest, a step stronger
//       while the box has focus, the same in every permission mode (owner, 2026-12-24); the solid theme border in high contrast. The box and the
//       bubble keep their shadows where the theme has one (none in high contrast). Its outer size does not change.
//   E4  the small floating surfaces over the text (selection toolbar and its caret, copy menu, inline notice) draw the same edge as the composer box,
//       over a table and over code, and keep their fill and two shadows.
//   E5  the pinned prompt is frosted glass: a translucent fill and a 10 px backdrop blur, so the text under it shows softly while its own text keeps
//       4.5:1 against every pixel behind it; opaque and unblurred in high contrast.
// Set FAMILIAR_SHOTS_DIR to also write screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { composerSession } = require('../support/composer-session');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { DARK } = require('./dark-theme');
const { decodePng } = require('./png');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const WIDTH = 600;
const HEIGHT = 640;
// The public defaults of Light Modern and of the dark high contrast theme, as the host sets them on the page.
const LIGHT = {
  ...DARK, '--vscode-foreground': '#3b3b3b', '--vscode-descriptionForeground': '#3b3b3b', '--vscode-icon-foreground': '#3b3b3b', '--vscode-editor-background': '#ffffff',
  '--vscode-panel-border': '#e5e5e5', '--vscode-editorWidget-border': '#c8c8c8', '--vscode-editorWidget-background': '#f8f8f8', '--vscode-input-background': '#ffffff',
  '--vscode-input-foreground': '#3b3b3b', '--vscode-input-border': '#cecece', '--vscode-widget-border': '#e5e5e5', '--vscode-quickInput-background': '#f8f8f8',
  '--vscode-focusBorder': '#005fb8', '--vscode-widget-shadow': '#00000029', '--vscode-inputValidation-errorBorder': '#be1100',
};
const CONTRAST = {
  ...DARK, '--vscode-foreground': '#ffffff', '--vscode-descriptionForeground': '#ffffffb3', '--vscode-icon-foreground': '#ffffff', '--vscode-editor-background': '#000000',
  '--vscode-panel-border': '#6fc3df', '--vscode-editorWidget-border': '#6fc3df', '--vscode-editorWidget-background': '#0c141f', '--vscode-input-background': '#000000',
  '--vscode-input-foreground': '#ffffff', '--vscode-input-border': '#6fc3df', '--vscode-widget-border': '#6fc3df', '--vscode-quickInput-background': '#000000',
  '--vscode-focusBorder': '#f38518', '--vscode-contrastBorder': '#6fc3df', '--vscode-inputValidation-errorBorder': '#f48771',
};
const THEMES = {
  dark: { cls: ['vscode-dark'], vars: { ...DARK, '--vscode-widget-shadow': '#0000005c', '--vscode-inputValidation-errorBorder': '#be1100' } },
  light: { cls: ['vscode-light'], vars: LIGHT },
  contrast: { cls: ['vscode-dark', 'vscode-high-contrast'], vars: CONTRAST },
};
// A colour no theme uses, laid on the list in place of its text: every pixel of the bottom edge then shows how much of the list the fade lets through.
const PROBE = [255, 0, 255];
const CARD = { id: 'toolu_bottom_edge_0001', kind: 'permission', toolName: 'Bash', state: 'pending', t: 1766000000000, subject: 'npm test', title: 'Run this command?', input: 'npm test', risks: [], options: [{ key: 'once', label: 'Allow once' }, { key: 'deny', label: 'Deny' }], fields: [] };

let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer({ composer: true, cards: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

/** A long conversation: a first prompt (the one that gets pinned) and replies long enough to scroll in any panel. */
function transcript() {
  const t = new Transcript();
  t.user('The first prompt, pinned while its answer scrolls by');
  for (let i = 0; i < 24; i += 1) t.text(`Answer ${i}. ${'A line of the reply that is long enough to wrap on the panel. '.repeat(4)}`);
  return t;
}

async function open(theme, t = transcript()) {
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width: WIDTH, height: HEIGHT, theme: THEMES[theme].cls[0] });
  page.onMessage = stand.attach(page);
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await browser.load(page);
  await page.evaluate(`(() => { const v = ${JSON.stringify(THEMES[theme].vars)}; for (const k in v) document.documentElement.style.setProperty(k, v[k]);
    document.body.classList.add(...${JSON.stringify(THEMES[theme].cls)}); document.body.style.background = v['--vscode-editor-background']; return true; })()`);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.waitFor('window.familiarComposer', { what: 'the composer' });
  await page.post({ type: 'composer.session', ...composerSession() });
  await page.post({ type: 'card.init', notice: 'none' });
  await page.frames();
  return page;
}

const shotsDir = process.env.FAMILIAR_SHOTS_DIR;
async function shot(page, name, half = 'bottom') {
  if (!shotsDir) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: half === 'bottom' ? HEIGHT / 2 : 0, width: WIDTH, height: HEIGHT / 2, scale: 2 } });
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.writeFileSync(path.join(shotsDir, `bottom-${name}.png`), Buffer.from(data, 'base64'));
}

const scrollTo = async (page, where) => {
  await page.evaluate(`(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = ${where === 'end' ? 's.scrollHeight' : 'Math.round(s.scrollHeight / 3)'}; return true; })()`);
  await page.waitFor(`document.getElementById('tx-latest').hidden === ${where === 'end'}`, { what: `the jump button ${where === 'end' ? 'hidden' : 'shown'}` });
  await page.frames();
};

/** How much of the list the bottom fade covers, per pixel row from 80 above the dock's top edge to it, in a column away from the jump button: 0 is the
    list in full, 1 is the panel background. O(rows). */
async function fadeOnce(page) {
  const at = JSON.parse(await page.evaluate(`JSON.stringify((() => {
    const s = document.getElementById('tx-scroller');
    s.style.background = 'rgb(${PROBE.join(',')})';
    document.getElementById('tx-rows').style.visibility = 'hidden';
    const dock = document.getElementById('dock');
    const latest = document.getElementById('tx-latest').getBoundingClientRect();
    return { top: dock.getBoundingClientRect().top, bg: getComputedStyle(dock).backgroundColor, latest: { left: latest.left, right: latest.right, top: latest.top, bottom: latest.bottom }, x: Math.round(s.getBoundingClientRect().left + ${WIDTH} / 5) };
  })())`));
  await page.frames();
  const bg = at.bg.match(/\d+/g).slice(0, 3).map(Number);
  const span = Math.max(...PROBE.map((c, k) => Math.abs(c - bg[k])));
  const coverAt = (img, i) => 1 - Math.max(...[0, 1, 2].map((k) => Math.abs(img.data[i + k] - bg[k]))) / span;
  // Beside the button (the gap's half out from its left and right edges, at its middle): the list is cleared there, so no text lies against it.
  let beside = null;
  if (at.latest.bottom > 0) {
    const mid = Math.round((at.latest.top + at.latest.bottom) / 2);
    const half = 4;
    const side = async (x) => decodePng(Buffer.from((await page.send('Page.captureScreenshot', { format: 'png', clip: { x: Math.round(x), y: mid, width: 1, height: 1, scale: 1 } })).data, 'base64'));
    beside = Math.min(coverAt(await side(at.latest.left - half), 0), coverAt(await side(at.latest.right + half - 1), 0));
  }
  const rows = 80;
  const top = Math.round(at.top);
  const { data } = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: at.x, y: top - rows, width: 1, height: rows, scale: 1 } });
  await page.evaluate("(() => { document.getElementById('tx-scroller').style.background = ''; document.getElementById('tx-rows').style.visibility = ''; return true; })()");
  const img = decodePng(Buffer.from(data, 'base64'));
  const cover = [];
  for (let y = 0; y < img.height; y++) cover.push(coverAt(img, y * img.width * img.channels));
  // Rows counted up from the dock's top edge: 1 is the row just above it.
  const solid = cover.reduce((n, c, y) => (c >= 0.99 ? Math.max(n, rows - y) : n), 0);
  return { solid, edge: cover[rows - 1], top, latestBottom: at.latest.bottom, beside };
}

/** Looks at a dock that still moves: a card can grow after it is shown (a slow runner), and the shot then has the dock elsewhere than it was measured. */
const MOVING_TRIES = 20;

/** `fadeOnce` of a dock at rest: taken again while the dock is not where it was measured. */
async function fadeProfile(page) {
  for (let left = MOVING_TRIES; ; left -= 1) {
    await page.settled();
    const found = await fadeOnce(page);
    const now = Math.round(await page.evaluate("document.getElementById('dock').getBoundingClientRect().top"));
    if (now === found.top || left === 1) return found;
  }
}

const STATES = {
  idle: { on: async () => {}, off: async () => {}, shown: 'true' },
  streaming: {
    on: (page) => page.post({ type: 'composer.session', ...composerSession({ working: true }) }),
    off: (page) => page.post({ type: 'composer.session', ...composerSession() }),
    shown: "document.getElementById('cmp-box').dataset.working === 'true'",
  },
  queued: {
    on: (page) => page.post({ type: 'queue.items', items: [{ id: 'q1', text: 'A queued follow-up', files: [] }] }),
    off: (page) => page.post({ type: 'queue.items', items: [] }),
    shown: "document.querySelectorAll('.qi').length === 1 && document.getElementById('cmp-queue-items').getBoundingClientRect().height > 0",
  },
  card: {
    on: (page) => page.post({ type: 'card.upsert', card: CARD }),
    off: (page) => page.post({ type: 'card.upsert', card: { ...CARD, state: 'answered', outcome: 'Allowed once', resolvedAt: 1766000060000 } }),
    shown: "!document.getElementById('crd').hidden && document.querySelectorAll('.crd-card').length === 1",
  },
};

for (const theme of Object.keys(THEMES)) {
  test(`${theme}: the list's bottom fade ends at the dock's top edge, with no band of plain background, idle, streaming, queued and with a card`, { skip }, async () => {
    const page = await open(theme);
    try {
      for (const [name, state] of Object.entries(STATES)) {
        await state.on(page);
        await page.waitFor(state.shown, { what: `the ${name} state` });
        await page.frames();
        for (const where of ['middle', 'end']) {
          await scrollTo(page, where);
          await shot(page, `${theme}-${name}-${where}`);
          const p = await fadeProfile(page);
          const what = `${theme}, ${name}, scrolled to the ${where}`;
          assert.ok(p.solid <= 4, `${what}: the fade reaches the plain background ${p.solid} px above the dock; at most 4 (no band between the fade and the dock)`);
          assert.ok(p.edge >= 0.9, `${what}: the fade sits on the dock's edge (cover ${p.edge.toFixed(2)} on the row above it)`);
          if (where === 'middle') {
            assert.ok(p.latestBottom <= p.top - 8, `${what}: the jump button (bottom ${p.latestBottom}) stays above the dock (top ${p.top})`);
            assert.ok(p.beside >= 0.95, `${what}: the list is cleared right beside the button (cover ${p.beside.toFixed(2)}), so it lies on no text`);
          }
        }
        await state.off(page);
        await page.frames();
      }
    } finally {
      await page.close();
    }
  });
}

const EDGE = `JSON.stringify((() => {
  const bar = document.querySelector('#tx-pinned .pinned-bar');
  const box = document.getElementById('cmp-box');
  const b = getComputedStyle(bar);
  const c = getComputedStyle(box);
  const r = bar.getBoundingClientRect();
  return { bar: [b.borderTopColor, b.borderTopWidth, b.borderTopStyle], box: [c.borderTopColor, c.borderTopWidth, c.borderTopStyle], same: ['Right', 'Bottom', 'Left'].every((s) => b['border' + s + 'Color'] === b.borderTopColor),
    shadow: b.boxShadow, boxShadow: c.boxShadow, blur: b.backdropFilter, fill: b.backgroundColor, layered: b.backgroundImage, size: [r.width, r.height], border: box.dataset.border };
})())`;

/** The alpha of a computed colour (`rgb()`, `rgba()` or `color(srgb r g b / a)`); 1 when it has none. */
const alphaOf = (colour) => {
  const m = colour.match(/\/\s*([\d.]+)\)$/) || colour.match(/^rgba\([^)]*,\s*([\d.]+)\)$/);
  return m ? Number(m[1]) : 1;
};

/** The red, green and blue channels (0 to 255) of a computed colour, with no alpha: `rgb()`, `rgba()` or `color(srgb r g b)`. */
const channelsOf = (colour) => {
  const n = colour.match(/[\d.]+/g).map(Number);
  return colour.startsWith('color(') ? n.slice(0, 3).map((v) => Math.round(v * 255)) : n.slice(0, 3);
};

// Familiar's orange (the activity colour) at the rest and focus shares of the hairline, per theme kind (panel-tokens FIXED: #FF9A1F dark, #BA6C00 light).
const ORANGE = { dark: [255, 154, 31], light: [186, 108, 0] };

for (const theme of Object.keys(THEMES)) {
  test(`${theme}: the pinned prompt's border follows the composer box's border, one edge per focus state in every mode; both keep their shadow`, { skip }, async () => {
    const page = await open(theme);
    try {
      await scrollTo(page, 'middle');
      await page.waitFor("!document.getElementById('tx-pinned').hidden && document.querySelector('#tx-pinned .pinned-bar')", { what: 'the pinned prompt' });
      const seen = new Set();
      const edgeOf = new Map();
      let size;
      for (const [mode, focus] of [['default', false], ['default', true], ['auto', true], ['auto', false], ['bypassPermissions', true], ['bypassPermissions', false]]) {
        await page.post({ type: 'composer.session', ...composerSession({ mode, modes: ['default', 'plan', 'auto', 'bypassPermissions'] }) });
        await page.evaluate(`(document.getElementById('cmp-text').${focus ? 'focus' : 'blur'}(), true)`);
        await page.frames();
        const m = JSON.parse(await page.evaluate(EDGE));
        const what = `${theme}, ${mode}, ${focus ? 'focused' : 'not focused'} (${m.border})`;
        await shot(page, `${theme}-pinned-${mode}-${m.border}`, 'top');
        seen.add(m.border);
        assert.deepEqual(m.bar, m.box, `${what}: the bubble's border is the box's`);
        assert.equal(m.same, true, `${what}: one colour all round`);
        assert.equal(edgeOf.get(focus) ?? m.box[0], m.box[0], `${what}: the permission mode does not change the edge`);
        edgeOf.set(focus, m.box[0]);
        if (theme === 'contrast') {
          assert.deepEqual([m.shadow, m.boxShadow], ['none', 'none'], `${what}: no shadow in high contrast`);
          assert.equal(alphaOf(m.box[0]), 1, `${what}: a solid theme border in high contrast`);
        } else {
          assert.notEqual(m.shadow, 'none', `${what}: the bubble's shadow stays`);
          assert.equal(m.boxShadow.split(/px, /).length, 2, `${what}: the box has a soft two-layer shadow`);
          assert.deepEqual(channelsOf(m.box[0]), ORANGE[theme], `${what}: the edge is Familiar's orange`);
          assert.equal(alphaOf(m.box[0]), focus ? 0.55 : 0.3, `${what}: faint at rest, a step stronger with focus`);
        }
        size = size || m.size;
        assert.deepEqual(m.size, size, `${what}: the bubble keeps its size`);
      }
      assert.deepEqual([...seen].sort(), ['focus', 'rest'], 'both border states of the box were checked');
      assert.notEqual(edgeOf.get(true), edgeOf.get(false), 'focus draws a stronger edge than rest');
    } finally {
      await page.close();
    }
  });
}

for (const theme of Object.keys(THEMES)) {
  test(`${theme}: the pinned prompt is ${theme === 'contrast' ? 'opaque with no blur' : 'frosted glass whose text keeps 4.5:1 over the text that scrolls under it'}`, { skip }, async () => {
    const page = await open(theme);
    try {
      await scrollTo(page, 'middle');
      await page.waitFor("!document.getElementById('tx-pinned').hidden && document.querySelector('#tx-pinned .pinned-bar')", { what: 'the pinned prompt' });
      const m = JSON.parse(await page.evaluate(EDGE));
      if (theme === 'contrast') {
        assert.equal(m.blur, 'none', 'no blur in high contrast');
        assert.match(m.layered, /^linear-gradient/, 'the bubble fill laid over the panel fill: nothing below shows through');
        return;
      }
      assert.equal(m.blur, 'blur(10px)', 'a 10 px backdrop blur');
      assert.ok(alphaOf(m.fill) > 0.5 && alphaOf(m.fill) < 1, `a translucent fill (${m.fill})`);
      let worst = Infinity;
      let spread = 0;
      // Four list offsets a quarter line apart, so a line of text, a gap and the edge between them each lie under the bubble at least once.
      for (const step of [0, 6, 12, 18]) {
        const at = JSON.parse(await page.evaluate(`JSON.stringify((() => {
          const s = document.getElementById('tx-scroller'); s.scrollTop = Math.round(s.scrollHeight / 3) + ${step};
          const bar = document.querySelector('#tx-pinned .pinned-bar'); const text = bar.querySelector('.pinned-text');
          const ink = getComputedStyle(text).color; text.style.color = 'transparent';
          const r = bar.getBoundingClientRect(); const radius = parseFloat(getComputedStyle(bar).borderTopLeftRadius);
          return { ink, x: Math.ceil(r.left + radius), y: Math.ceil(r.top + 2), w: Math.floor(r.width - 2 * radius), h: Math.floor(r.height - 4) };
        })())`));
        await page.frames();
        const { data } = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: at.x, y: at.y, width: at.w, height: at.h, scale: 1 } });
        await page.evaluate("(document.querySelector('#tx-pinned .pinned-text').style.color = '', true)");
        const img = decodePng(Buffer.from(data, 'base64'));
        const ink = luminance(channelsOf(at.ink));
        let low = Infinity;
        let high = 0;
        for (let i = 0; i < img.data.length; i += img.channels) {
          const l = luminance([img.data[i], img.data[i + 1], img.data[i + 2]]);
          low = Math.min(low, l);
          high = Math.max(high, l);
          worst = Math.min(worst, (Math.max(ink, l) + 0.05) / (Math.min(ink, l) + 0.05));
        }
        spread = Math.max(spread, high - low);
      }
      assert.ok(worst >= 4.5, `the bubble text keeps ${worst.toFixed(2)}:1 over every pixel behind it; at least 4.5`);
      assert.ok(spread > 0.002, `the text below shows softly through the glass (luminance spread ${spread.toFixed(4)})`);
    } finally {
      await page.close();
    }
  });
}

/** WCAG relative luminance of 8-bit sRGB channels. */
function luminance(rgb) {
  const [r, g, b] = rgb.map((c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** A reply with a table and a code block, for the toolbar over each. */
function blocks() {
  const t = new Transcript();
  t.user('Show me a table and some code');
  const rows = Array.from({ length: 6 }, (_, i) => `| row ${i} | value ${i} with some words | ${i * 7} |`).join('\n');
  const code = Array.from({ length: 8 }, (_, i) => `const line${i} = compute(${i}, 'a string argument on line ${i}');`).join('\n');
  t.text(`Here is the table.\n\n| Name | Description | Count |\n| --- | --- | --- |\n${rows}\n\nAnd here is the code.\n\n\`\`\`js\n${code}\n\`\`\`\n\nThat is all.`);
  return t;
}

/** Select the text of `selector`'s first text node from offset 0 to `to`; the toolbar opens on the selection change. */
async function select(page, selector, to = 12) {
  await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n = w.nextNode(); while (n && n.data.trim().length < ${to}) n = w.nextNode();
    const r = document.createRange(); r.setStart(n, 0); r.setEnd(n, ${to}); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return true; })()`);
  await page.waitFor("document.querySelector('.tx-selbar') && !document.querySelector('.tx-selbar').hidden", { what: 'the toolbar' });
  await page.evaluate("Promise.all(document.querySelector('.tx-selbar').getAnimations().map((a) => a.finished)).then(() => true)");
  await page.frames();
}

const SURFACES = `JSON.stringify((() => {
  const box = getComputedStyle(document.getElementById('cmp-box')).borderTopColor;
  const bar = document.querySelector('.tx-selbar');
  const b = getComputedStyle(bar);
  const caret = getComputedStyle(bar, '::before');
  // The copy menu lies on the page body and the inline notice over the list: one of each, measured and removed.
  const menu = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'copy-menu' }));
  const notice = document.getElementById('transcript').appendChild(Object.assign(document.createElement('div'), { className: 'tx-notice' }));
  const edge = (e) => { const c = getComputedStyle(e); return [c.borderTopColor, c.borderTopWidth, c.borderTopStyle]; };
  const out = { box, bar: edge(bar), caret: caret.borderRightColor, menu: edge(menu), notice: edge(notice), shadows: b.boxShadow.split(/px, /).length, fill: b.backgroundColor, caretFill: caret.backgroundColor };
  menu.remove();
  notice.remove();
  return out;
})())`;

for (const theme of ['dark', 'light']) {
  test(`${theme}: the selection toolbar, the copy menu and the inline notice draw the composer box's edge over a table and over code, with their fill and shadows`, { skip }, async () => {
    const page = await open(theme, blocks());
    try {
      await page.waitFor("document.querySelector('.tx-item table') && document.querySelector('.tx-item pre')", { what: 'the table and the code' });
      for (const [where, selector] of [['table', '.tx-item table tbody tr:nth-child(3) td:nth-child(2)'], ['code', '.tx-item pre']]) {
        await page.evaluate(`(document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' }), true)`);
        await page.frames();
        for (const mode of ['default', 'bypassPermissions']) {
          await page.post({ type: 'composer.session', ...composerSession({ mode, modes: ['default', 'plan', 'bypassPermissions'] }) });
          // The box's edge is a step stronger while it has focus; the selection is made after, as a user would with the box focused before.
          await page.evaluate(`(document.getElementById('cmp-text').${mode === 'default' ? 'blur' : 'focus'}(), true)`);
          await select(page, selector);
          const m = JSON.parse(await page.evaluate(SURFACES));
          const what = `${theme}, over the ${where}, ${mode}`;
          if (shotsDir) {
            const r = JSON.parse(await page.evaluate("JSON.stringify(document.querySelector('.tx-selbar').getBoundingClientRect())"));
            const { data } = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: Math.max(0, r.x - 60), y: Math.max(0, r.y - 50), width: Math.min(WIDTH, r.width + 120), height: r.height + 110, scale: 3 } });
            fs.writeFileSync(path.join(shotsDir, `selbar-${theme}-${where}-${mode}.png`), Buffer.from(data, 'base64'));
          }
          for (const k of ['bar', 'menu', 'notice']) assert.deepEqual(m[k], [m.box, '1px', 'solid'], `${what}: the ${k} has the box's edge`);
          assert.equal(m.caret, m.box, `${what}: the caret's edge too`);
          assert.equal(m.caretFill, m.fill, `${what}: the caret keeps the bar's fill`);
          assert.equal(m.shadows, 2, `${what}: both shadows stay`);
        }
      }
    } finally {
      await page.close();
    }
  });
}
