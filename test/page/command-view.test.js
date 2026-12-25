'use strict';
// The view of a slash command in the real page: typed alone the command goes to the host and no message is sent; the view the host posts
// is drawn as text, a click posts its number back, and Esc closes it.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const { DARK } = require('./dark-theme');
const fs = require('fs');
const path = require('path');
const { startFullServer } = require('./full-page');
const { StandIn } = require('./stand-in');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const { composerSession } = require('../support/composer-session');
const caps = require('../../src/core/cli-capabilities');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;
let full;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer({ composer: true });
  full = await startFullServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  if (full) await full.close();
  cleanup();
});

const VIEW = {
  type: 'command.view', seq: 7, title: '/permissions', note: 'Read only',
  sections: [{ heading: 'Allow', rows: [{ label: '<img src=x>', value: 'User settings' }, { label: 'Read', hint: 'a file', action: 0 }] }],
  buttons: [{ label: 'Open user settings file', action: 1 }],
};

async function open() {
  const page = await browser.openPage(chrome, server, { width: 700, height: 700 });
  const sent = [];
  page.onMessage = (m) => sent.push(m);
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-text')", { what: 'the composer' });
  await page.post({ type: 'composer.session', ...composerSession({ model: 'Opus' }) });
  await page.frames();
  return { page, sent };
}

async function enter(page, text) {
  await page.evaluate("document.getElementById('cmp-text').focus(), true");
  await page.send('Input.insertText', { text });
  await page.frames();
  // The command list opens on a leading slash: Esc leaves the text and closes it, then Enter sends.
  for (const key of [['Escape', 27], ['Enter', 13]]) {
    for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: key[0], code: key[0], windowsVirtualKeyCode: key[1], text: key[0] === 'Enter' && type === 'keyDown' ? '\r' : undefined });
    await page.frames();
  }
}

test('a command the host answers, typed alone, asks the host and sends no message', { skip }, async () => {
  const { page, sent } = await open();
  await enter(page, '/permissions');
  assert.deepEqual(sent.filter((m) => m.type === 'command.run').map((m) => m.name), ['permissions']);
  assert.equal(sent.filter((m) => m.type === 'composer.send').length, 0);
  assert.equal(await page.evaluate("document.getElementById('cmp-text').value"), '');
  await page.close();
});

test('the view is drawn as text; a click posts the number of the action and closes it; Esc closes it', { skip }, async () => {
  const { page, sent } = await open();
  await page.post(VIEW);
  await page.waitFor("document.querySelector('.cv-layer') && !document.querySelector('.cv-layer').hidden", { what: 'the view' });
  assert.equal(await page.evaluate("document.querySelectorAll('.cv-layer img').length"), 0);
  assert.equal(await page.evaluate("document.getElementById('cv-title').textContent"), '/permissions');
  await page.evaluate("document.querySelector('.cv-pick').click(), true");
  await page.frames();
  assert.deepEqual(sent.filter((m) => m.type === 'command.act').map((m) => [m.seq, m.id]), [[7, 0]]);
  assert.equal(await page.evaluate("document.querySelector('.cv-layer').hidden"), true);
  await page.post(VIEW);
  await page.frames();
  for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.frames();
  assert.equal(await page.evaluate("document.querySelector('.cv-layer').hidden"), true);
  await page.close();
});

test('a row of a confirmation is drawn whole: no line clamp, its spaces kept; an ordinary row still clamps at two lines', { skip }, async () => {
  const { page } = await open();
  const long = `--root=${'segment/'.repeat(80)}end  two  spaces`;
  await page.post({ type: 'command.view', seq: 9, title: '/mcp', sections: [{ rows: [{ label: long, mono: true, whole: true }, { label: long, mono: true }] }], buttons: [] });
  await page.waitFor("document.querySelector('.cv-layer') && !document.querySelector('.cv-layer').hidden", { what: 'the view' });
  const [whole, clamped] = await page.evaluate("[...document.querySelectorAll('.cv-label')].map((l) => ({ shown: l.clientHeight, all: l.scrollHeight, lines: Math.round(l.clientHeight / parseFloat(getComputedStyle(l).lineHeight)), space: getComputedStyle(l).whiteSpace }))");
  assert.equal(whole.shown, whole.all, 'nothing of the whole row is cut');
  assert.ok(whole.lines > 2, `the whole row wraps over ${whole.lines} lines`);
  assert.equal(whole.space, 'pre-wrap');
  assert.ok(clamped.all > clamped.shown, 'an ordinary row keeps its clamp');
  await page.close();
});

test('in a new chat that is still starting the command asks the host too, and is not held as a message', { skip }, async () => {
  const { page, sent } = await open();
  await page.post({ type: 'composer.session', ...composerSession({ live: false }), draft: true });
  await page.frames();
  await enter(page, '/rewind');
  await enter(page, '/export');
  assert.deepEqual(sent.filter((m) => m.type === 'command.run').map((m) => m.name), ['rewind', 'export']);
  assert.equal(sent.filter((m) => m.type === 'composer.send').length, 0);
  await page.close();
});

// ---------- the designed view (2026-12-24): title row, rows with glyphs, chips and meters, keyboard, filter, loading, failure, choices ----------

const LIGHT = {
  '--vscode-foreground': '#3B3B3B', '--vscode-descriptionForeground': '#3B3B3B', '--vscode-editor-background': '#FFFFFF', '--vscode-quickInput-background': '#F8F8F8', '--vscode-editorWidget-background': '#F8F8F8',
  '--vscode-button-background': '#005FB8', '--vscode-button-foreground': '#FFFFFF', '--vscode-button-secondaryBackground': '#E5E5E5', '--vscode-button-secondaryForeground': '#3B3B3B',
  '--vscode-focusBorder': '#005FB8', '--vscode-widget-border': '#E5E5E5', '--vscode-panel-border': '#E5E5E5', '--vscode-textLink-foreground': '#005FB8', '--vscode-charts-green': '#388A34',
  '--vscode-errorForeground': '#E51400', '--vscode-editorWarning-foreground': '#BF8803', '--vscode-input-background': '#FFFFFF', '--vscode-input-placeholderForeground': '#767676',
};
const DARK_MORE = { '--vscode-textLink-foreground': '#4DAAFC', '--vscode-editorWarning-foreground': '#CCA700', '--vscode-charts-green': '#89D185', '--vscode-button-secondaryBackground': '#313131', '--vscode-button-secondaryForeground': '#CCCCCC' };

const MCP = {
  type: 'command.view', seq: 11, title: '/mcp', heading: 'MCP servers', icon: 'cv-plug', note: 'Read only',
  sections: [{ rows: [
    { label: 'github', hint: 'api.github.com', icon: 'globe', chips: [{ text: 'http' }, { text: 'User', tone: 'scope' }] },
    { label: 'sentry', hint: 'mcp.sentry.dev', icon: 'globe', chips: [{ text: 'http' }, { text: '<b>Approved</b>', tone: 'ok' }, { text: 'Project', tone: 'scope' }] },
    { label: 'linear', hint: 'mcp.linear.app', icon: 'not-an-icon', chips: [{ text: 'sse' }, { text: 'Rejected', tone: 'error' }, { text: 'Project', tone: 'nonsense' }] },
  ] }],
  buttons: [{ label: 'Manage in a terminal', primary: true, action: 0 }],
};
const rewindView = (n = 14) => ({
  type: 'command.view', seq: 12, title: '/rewind', heading: 'Rewind', icon: 'cv-rewind', note: 'Pick the message',
  sections: [{ rows: [{ label: 'Now', hint: 'The conversation as it is', current: true, chips: [{ text: 'Current', tone: 'info' }] },
    ...Array.from({ length: n }, (_, k) => ({ label: k === 3 ? 'Ünïcode tëst message' : `Message number ${n - k} with some words`, n: n - k, time: '12:0' + (k % 10), tip: '2026-12-24 12:00 +07:00', action: k }))] }],
  buttons: [],
});

/** The whole page on a short chat through the host stand-in (it sends the page its strings), `width` wide, in the dark or light theme. */
async function openThemed(width, theme) {
  const t = new Transcript();
  t.user('hello');
  t.text('hi');
  const file = path.join(tempDir('test-command-view-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, full, { width, height: 700, theme: theme === 'light' ? 'vscode-light' : 'vscode-dark' });
  const sent = [];
  const handler = stand.attach(page);
  page.onMessage = (m) => {
    sent.push(m);
    handler(m);
  };
  await browser.load(page);
  await page.waitFor("window.familiarComposerLogic && document.getElementById('cmp-box') && document.querySelectorAll('.tx-item').length", { what: 'the page' });
  const [body, vars] = theme === 'light' ? ['vscode-light', LIGHT] : ['vscode-dark', { ...DARK, ...DARK_MORE }];
  await page.evaluate(`document.body.className = ${JSON.stringify(body)}; Object.entries(${JSON.stringify(vars)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.frames();
  return { page, sent };
}

async function key(page, name, extra = {}) {
  const codes = { Tab: 9, Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, Home: 36, End: 35, PageDown: 34 };
  const base = { key: name, code: name, windowsVirtualKeyCode: codes[name] || name.toUpperCase().charCodeAt(0), ...extra };
  await page.send('Input.dispatchKeyEvent', name === 'Enter' ? { type: 'keyDown', text: '\r', ...base } : name.length === 1 ? { type: 'keyDown', text: name, ...base } : { type: 'rawKeyDown', ...base });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await page.frames();
}

const shown = (page) => page.evaluate("document.querySelector('.cv-layer') && !document.querySelector('.cv-layer').hidden");
const focused = (page) => page.evaluate("(() => { const a = document.activeElement; return a.classList.contains('cv-filter-input') ? 'filter' : (a.querySelector('.cv-label') || {}).textContent || a.className; })()");

test('the title row names the view and the command; rows draw a glyph, chips as text, a scope badge; unknown glyphs and tones are left out', { skip }, async () => {
  const { page } = await openThemed(400, 'dark');
  try {
    await page.post(MCP);
    await page.waitFor("document.querySelector('.cv-layer:not([hidden]) .cv-row')", { what: 'the view' });
    const facts = await page.evaluate(`(() => ({
      title: document.getElementById('cv-title').textContent, name: document.querySelector('.cv-name').textContent, command: document.querySelector('.cv-command').textContent,
      tile: document.querySelector('.cv-head .cv-tile').dataset.hue, note: document.getElementById('cv-note').textContent, described: document.querySelector('.cv-dialog').getAttribute('aria-describedby'),
      glyphs: [...document.querySelectorAll('.cv-row')].map((r) => Boolean(r.querySelector('.cv-icon svg'))),
      chips: [...document.querySelectorAll('.cv-row')].map((r) => [...r.querySelectorAll('.cv-chip')].map((c) => c.textContent + ':' + (c.dataset.tone || ''))),
      markup: document.querySelectorAll('.cv-layer b').length, filter: !document.querySelector('.cv-filter').hidden, foot: [...document.querySelectorAll('.cv-foot button')].map((b) => b.textContent),
    }))()`);
    assert.deepEqual(facts, {
      title: 'MCP servers/mcp', name: 'MCP servers', command: '/mcp', tile: 'purple', note: 'Read only', described: 'cv-note', glyphs: [true, true, false],
      chips: [['http:', 'User:scope'], ['http:', '<b>Approved</b>:ok', 'Project:scope'], ['sse:', 'Rejected:error', 'Project:']], markup: 0, filter: false, foot: ['Manage in a terminal'],
    });
    assert.equal(await focused(page), 'github', 'a short list takes the focus on its first row');
  } finally {
    await page.close();
  }
});

test('keyboard: arrows, Home and End move one focused row; Enter on a row with an action posts it; a long list filters, says when nothing matches, and Esc clears then closes', { skip }, async () => {
  const { page, sent } = await openThemed(400, 'dark');
  try {
    await page.post(rewindView());
    await page.waitFor("document.querySelector('.cv-layer:not([hidden]) .cv-row')", { what: 'the view' });
    assert.equal(await focused(page), 'filter', 'a long list opens on its filter');
    await key(page, 'ArrowDown');
    assert.equal(await focused(page), 'Now');
    await key(page, 'ArrowDown');
    assert.equal(await focused(page), 'Message number 14 with some words');
    await key(page, 'End');
    assert.equal(await focused(page), 'Message number 1 with some words');
    const visible = await page.evaluate("(() => { const r = document.activeElement.getBoundingClientRect(); const b = document.querySelector('.cv-body').getBoundingClientRect(); return r.top >= b.top - 1 && r.bottom <= b.bottom + 1; })()");
    assert.equal(visible, true, 'the focused row is scrolled into view');
    await key(page, 'Home');
    assert.equal(await focused(page), 'Now');
    await key(page, 'ArrowUp');
    assert.equal(await focused(page), 'filter', 'up from the first row goes back to the filter');
    assert.equal(await page.evaluate("document.querySelectorAll('.cv-row[tabindex=\"0\"]').length"), 1, 'the rows are one Tab stop');
    await page.send('Input.insertText', { text: 'ÜNÏCODE' });
    await page.frames();
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.cv-row')].filter((r) => !r.closest('[hidden]')).map((r) => r.querySelector('.cv-label').textContent)"), ['Ünïcode tëst message']);
    assert.match(await page.evaluate("document.querySelector('.cv-status').textContent"), /^1 of 15$/);
    await key(page, 'Enter');
    assert.deepEqual(sent.filter((m) => m.type === 'command.act').map((m) => [m.seq, m.id]), [[12, 3]], 'Enter in the filter runs the first row that matches');
    assert.equal(await shown(page), false);
    await page.post(rewindView());
    await page.frames();
    await page.send('Input.insertText', { text: 'zzz' });
    await page.frames();
    assert.equal(await page.evaluate("document.querySelector('.cv-none').textContent"), 'Nothing matches “zzz”');
    await key(page, 'Escape');
    assert.equal(await shown(page), true, 'the first Esc clears the filter');
    assert.equal(await page.evaluate("document.querySelector('.cv-filter-input').value"), '');
    await key(page, 'Escape');
    assert.equal(await shown(page), false, 'the second Esc closes');
    await page.post(rewindView());
    await page.frames();
    await key(page, 'ArrowDown');
    await key(page, 'ArrowDown');
    await key(page, 'Enter');
    assert.deepEqual(sent.filter((m) => m.type === 'command.act').map((m) => [m.seq, m.id]).pop(), [12, 0], 'Enter on a row runs it');
  } finally {
    await page.close();
  }
});

test('loading: the frame shows placeholder rows and says so; its view replaces it; a frame closed before its view stays closed', { skip }, async () => {
  const { page } = await openThemed(400, 'light');
  try {
    await page.post({ type: 'command.loading', seq: 20, title: '/mcp', heading: 'MCP servers', icon: 'cv-plug' });
    await page.frames();
    assert.equal(await shown(page), true);
    assert.deepEqual(await page.evaluate("[document.querySelectorAll('.cv-skeleton-row').length, document.querySelector('.cv-body').getAttribute('aria-busy'), document.querySelector('.cv-status').textContent, document.querySelector('.cv-name').textContent]"), [3, 'true', 'Reading…', 'MCP servers']);
    await page.post({ ...MCP, seq: 20 });
    await page.frames();
    assert.deepEqual(await page.evaluate("[document.querySelectorAll('.cv-skeleton-row').length, document.querySelectorAll('.cv-row').length, document.querySelector('.cv-body').hasAttribute('aria-busy')]"), [0, 3, false]);
    await key(page, 'Escape');
    await page.post({ type: 'command.loading', seq: 21, title: '/mcp' });
    await page.frames();
    await key(page, 'Escape');
    await page.post({ ...MCP, seq: 21 });
    await page.frames();
    assert.equal(await shown(page), false, 'the view of a frame the user closed does not open');
    await page.post({ ...MCP, seq: 22 });
    await page.frames();
    assert.equal(await shown(page), true, 'the next command opens as usual');
  } finally {
    await page.close();
  }
});

test('empty, terminal-only and failed views: the reason centred under a glyph, a failure as an alert in red; buttons stay in the footer', { skip }, async () => {
  const { page } = await openThemed(400, 'dark');
  try {
    await page.post({ type: 'command.view', seq: 30, title: '/login', heading: 'Runs in the terminal', icon: 'terminal', note: 'Signing in happens in the CLI', sections: [], buttons: [{ label: 'Open terminal', primary: true, action: 0 }] });
    await page.frames();
    assert.deepEqual(await page.evaluate("[document.querySelector('.cv-empty-text').textContent, document.querySelector('.cv-empty .cv-tile').dataset.hue, document.getElementById('cv-note').hidden, document.querySelector('.cv-foot .dgs-rec').textContent, document.activeElement.classList.contains('cv-dialog')]"),
      ['Signing in happens in the CLI', 'purple', true, 'Open terminal', true], 'the focus is not put on a button that would run on Enter');
    await page.post({ type: 'command.view', seq: 31, title: '/mcp', heading: 'MCP servers', icon: 'cv-plug', tone: 'error', note: '/mcp could not be shown', sections: [], buttons: [] });
    await page.frames();
    assert.deepEqual(await page.evaluate("[document.querySelector('.cv-empty').dataset.tone, document.querySelector('.cv-empty-text').getAttribute('role'), document.querySelector('.cv-empty .cv-tile').dataset.hue, document.querySelector('.cv-foot').hidden]"), ['error', 'alert', 'red', true]);
  } finally {
    await page.close();
  }
});

test('a choice group: short words, the current one pressed, the full label as the name; a click posts its action; a meter shows the share', { skip }, async () => {
  const { page, sent } = await openThemed(400, 'dark');
  try {
    const sizes = ['auto', '100k', '200k', '400k', '600k', '800k', '1m'];
    await page.post({
      type: 'command.view', seq: 40, title: '/autocompact', heading: 'Auto-compact', icon: 'cv-compress', note: 'A size you pick here runs /autocompact',
      sections: [{ rows: [{ label: 'Context used', value: '170k of 200k tokens', meter: { used: 170000, limit: 200000 } }, { label: 'Odd', meter: { used: 5, limit: 0 } }] }],
      buttons: sizes.map((s, i) => ({ label: `Save ${s} to settings`, short: s === 'auto' ? 'Auto' : s, group: 'Window size', current: s === '200k', action: i })),
    });
    await page.frames();
    const facts = await page.evaluate(`(() => ({
      segs: [...document.querySelectorAll('.cv-seg')].map((b) => [b.textContent, b.getAttribute('aria-pressed'), b.getAttribute('aria-label')]),
      group: document.querySelector('.cv-segs').getAttribute('role') + ':' + document.getElementById(document.querySelector('.cv-segs').getAttribute('aria-labelledby')).textContent,
      rows: [...new Set([...document.querySelectorAll('.cv-seg')].map((b) => Math.round(b.getBoundingClientRect().top)))].length,
      meter: document.querySelector('.cv-meter').dataset.level, width: document.querySelector('.cv-meter-fill').style.width, meters: document.querySelectorAll('.cv-meter').length, foot: document.querySelector('.cv-foot').hidden,
    }))()`);
    assert.deepEqual(facts.segs[2], ['200k', 'true', 'Save 200k to settings']);
    assert.equal(facts.segs.filter((s) => s[1] === 'true').length, 1);
    assert.deepEqual([facts.group, facts.rows, facts.meter, facts.width, facts.meters, facts.foot], ['group:Window size', 1, 'warn', '85%', 1, true]);
    await page.evaluate("document.querySelectorAll('.cv-seg')[4].click(), true");
    assert.deepEqual(sent.filter((m) => m.type === 'command.act').map((m) => [m.seq, m.id]), [[40, 4]]);
  } finally {
    await page.close();
  }
});

const CONTRAST = `(() => {
  const parse = (c) => { if (c.startsWith('color(')) { const q = c.slice(c.indexOf('srgb') + 4, c.lastIndexOf(')')).split(/[ \\/]+/).filter(Boolean).map(Number); return [q[0] * 255, q[1] * 255, q[2] * 255, q.length > 3 ? q[3] : 1]; } const m = c.match(/rgba?\\(([^)]+)\\)/); if (m) { const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; }
    // Any other form (oklab, lab): the browser converts it on a canvas.
    const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); g.clearRect(0, 0, 1, 1); g.fillStyle = c; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3])).concat(1);
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const surface = (el) => { let bg = [255, 255, 255, 1]; const chain = []; for (let e = el; e; e = e.parentElement) chain.push(e); for (const e of chain.reverse()) { const c = parse(getComputedStyle(e).backgroundColor); if (c[3] > 0) bg = over(c, bg); } return bg; };
  const out = {};
  const check = (name, sel) => { const el = document.querySelector(sel); if (!el) return; const bg = surface(el); const fg = over(parse(getComputedStyle(el).color), bg); const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x); out[name] = Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100; };
  check('name', '.cv-name'); check('command', '.cv-command'); check('note', '.cv-sub'); check('label', '.cv-label'); check('hint', '.cv-hint'); check('chip', '.cv-chip:not([data-tone])');
  check('status chip', '.cv-chip[data-tone="ok"]'); check('scope badge', '.cv-chip[data-tone="scope"]'); check('filter', '.cv-filter-input'); check('number', '.cv-number'); check('time', '.cv-time');
  return out;
})()`;

for (const theme of ['dark', 'light']) {
  test(`${theme} theme at 400 and 800 px: every text of the view reaches 4.5:1; the dialog stays inside the panel and its last row can be scrolled fully into view`, { skip }, async () => {
    for (const width of [400, 800]) {
      const { page } = await openThemed(width, theme);
      try {
        await page.post(MCP);
        await page.frames();
        const ratios = await page.evaluate(CONTRAST);
        await page.post(rewindView(30));
        await page.frames();
        Object.assign(ratios, await page.evaluate(CONTRAST));
        assert.ok(Object.keys(ratios).length >= 11, JSON.stringify(ratios));
        for (const [name, ratio] of Object.entries(ratios)) assert.ok(ratio >= 4.5, `${theme} ${width}: ${name} ${ratio}:1`);
        const box = await page.evaluate(`(() => { const d = document.querySelector('.cv-dialog').getBoundingClientRect(); const b = document.querySelector('.cv-body'); b.scrollTop = b.scrollHeight;
          const last = [...b.querySelectorAll('.cv-row')].pop().getBoundingClientRect(); const r = b.getBoundingClientRect();
          return { top: d.top, bottom: d.bottom, left: d.left, right: d.right, overflow: b.scrollWidth > b.clientWidth, more: b.hasAttribute('data-more'), lastIn: last.bottom <= r.bottom, w: innerWidth, h: innerHeight }; })()`);
        assert.ok(box.top >= 0 && box.bottom <= box.h && box.left >= 0 && box.right <= box.w, JSON.stringify(box));
        assert.equal(box.overflow, false, 'nothing overflows sideways');
        await page.frames();
        assert.equal(await page.evaluate("document.querySelector('.cv-body').hasAttribute('data-more')"), false, 'at the end of the list nothing fades');
        assert.equal(box.lastIn, true, 'the last row is fully inside the list when scrolled to the end');
      } finally {
        await page.close();
      }
    }
  });
}

test('the model picker marks the current model with the check alone (no tint, no rail, no bold name), its text still at 4.5:1 in dark and light; a tag is a chip', { skip }, async () => {
  for (const theme of ['dark', 'light']) {
    const { page } = await openThemed(400, theme);
    try {
      await page.post({ type: 'composer.session', ...composerSession({ model: 'Opus 5.5', modelKey: 'claude-opus-5-5', modelRaw: 'claude-opus-5-5' }) });
      const { current, ...picker } = caps.pickerOf(undefined, null);
      void current;
      await page.post({ type: 'composer.capabilities', picker, toggles: caps.togglesOf(undefined, null) });
      // A mouse open: a click with a pointer count, so no key drives the list.
      await page.evaluate("document.getElementById('cmp-model').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })), true");
      await page.waitFor("document.querySelector('#cmp-pop .cmp-model-row[data-current=\"true\"]')", { what: 'the picker' });
      const facts = await page.evaluate(`(() => {
        const row = document.querySelector('#cmp-pop .cmp-model-row[data-current="true"]');
        const other = document.querySelector('#cmp-pop .cmp-model-row:not([data-current])');
        const s = getComputedStyle(row);
        return { bg: s.backgroundColor, rail: s.boxShadow, outline: s.outlineStyle, weight: getComputedStyle(row.querySelector('.cmp-model-name')).fontWeight, otherWeight: getComputedStyle(other.querySelector('.cmp-model-name')).fontWeight, check: Boolean(row.querySelector('.icon')) };
      })()`);
      assert.deepEqual(facts, { bg: 'rgba(0, 0, 0, 0)', rail: 'none', outline: 'none', weight: facts.otherWeight, otherWeight: facts.otherWeight, check: true }, `${theme}: only the check marks it`);
      const ratios = await page.evaluate(CONTRAST.replace("check('name', '.cv-name');", "check('name', '#cmp-pop .cmp-model-row[data-current=\"true\"] .cmp-model-name'); check('hint', '#cmp-pop .cmp-model-row[data-current=\"true\"] .cmp-model-hint'); check('now', '#cmp-pop .cmp-model-now');"));
      for (const name of ['name', 'hint', 'now']) assert.ok(ratios[name] >= 4.5, `${theme}: ${name} ${ratios[name]}:1`);
    } finally {
      await page.close();
    }
  }
});

/** The /permissions view as the host sends it: the mode, a Directories section with each folder's badge, then enough rules for the filter. */
const permissionsView = () => ({
  type: 'command.view', seq: 21, title: '/permissions', heading: 'Permissions', icon: 'shield-check', note: 'Read only. Rules added during a session are not listed',
  sections: [
    { rows: [{ label: 'Permission mode', value: 'Bypass', icon: 'shield-check' }, { label: 'Default mode in User settings', value: 'Bypass' }] },
    { heading: 'Directories', rows: [
      { label: '~/Developer/familiar-vscode', mono: true, chips: [{ text: 'Working folder', tone: 'info' }], action: 0 },
      { label: '~/Developer/shared ünï', mono: true, chips: [{ text: 'This session', tone: 'info' }], action: 1 },
      { label: '~/notes', mono: true, chips: [{ text: 'User', tone: 'scope' }], action: 2 },
      { label: '/srv/team-docs', mono: true, chips: [{ text: 'Project', tone: 'scope' }], action: 3 },
      { label: '/srv/scratch', mono: true, chips: [{ text: 'Local', tone: 'scope' }], action: 4 },
    ] },
    { heading: 'Allow', tone: 'ok', rows: ['Bash', 'Edit', 'Write', 'Read', 'NotebookEdit', 'WebSearch', 'WebFetch', 'Agent'].map((label) => ({ label, mono: true, chips: [{ text: 'Local', tone: 'scope' }] })) },
  ],
  buttons: [{ label: 'Change permission mode', primary: true, action: 5 }, { label: 'Add directory', action: 6 }, { label: 'Open user settings file', action: 7 }],
});

const SHOTS = process.env.FAMILIAR_SHOTS;
async function shot(page, name) {
  if (!SHOTS) return;
  await page.frames();
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}

const visibleRows = (page) => page.evaluate("[...document.querySelectorAll('.cv-row')].filter((r) => !r.closest('[hidden]')).map((r) => r.querySelector('.cv-label').textContent)");

test('/permissions: Directories comes right after the mode, each folder one row with its badge; the filter finds a folder by path or badge; a click opens it', { skip }, async () => {
  for (const [width, theme] of [[320, 'dark'], [700, 'dark'], [700, 'light']]) {
    const { page, sent } = await openThemed(width, theme);
    try {
      await page.post(permissionsView());
      await page.waitFor("document.querySelector('.cv-layer:not([hidden]) .cv-row')", { what: 'the view' });
      const facts = await page.evaluate(`(() => ({
        headings: [...document.querySelectorAll('.cv-section .cv-heading')].map((h) => h.firstChild.textContent + ' ' + h.querySelector('.cv-count').textContent),
        badges: [...document.querySelectorAll('.cv-section')][1].querySelectorAll('.cv-chip').length,
        picks: [...document.querySelectorAll('.cv-section')][1].querySelectorAll('button.cv-pick').length,
        wide: document.querySelector('.cv-dialog').scrollWidth > document.querySelector('.cv-dialog').clientWidth,
      }))()`);
      assert.deepEqual(facts, { headings: ['Directories 5', 'Allow 8'], badges: 5, picks: 5, wide: false }, `${width} ${theme}`);
      await shot(page, `permissions-dirs-${width}-${theme}`);
      await page.send('Input.insertText', { text: 'srv' });
      await page.frames();
      assert.deepEqual(await visibleRows(page), ['/srv/team-docs', '/srv/scratch'], 'by path');
      await page.evaluate("(() => { const i = document.querySelector('.cv-filter-input'); i.value = ''; i.dispatchEvent(new Event('input')); return true; })()");
      await page.send('Input.insertText', { text: 'working' });
      await page.frames();
      assert.deepEqual(await visibleRows(page), ['~/Developer/familiar-vscode'], 'by badge');
      await shot(page, `permissions-dirs-filter-${width}-${theme}`);
      await key(page, 'Enter');
      assert.deepEqual(sent.filter((m) => m.type === 'command.act').map((m) => [m.seq, m.id]), [[21, 0]], 'Enter in the filter opens the folder that matches');
    } finally {
      await page.close();
    }
  }
});

// ---------- editable views (docs/command-views.md, 2026-12-25): a field, next steps drawn in the open view ----------

const STEP = {
  type: 'command.view', seq: 21, title: '/permissions', heading: 'Permissions', icon: 'shield-check', note: 'A rule for Allow in User settings',
  input: { label: 'Rule', placeholder: 'Bash(npm run test *)', value: '<img src=x onerror=alert(1)>' },
  sections: [], buttons: [{ label: 'Back', action: 0, next: true }, { label: 'Add rule', primary: true, action: 1, next: true }],
};

test('a view with a field: the field takes the filter\'s place with its name; Enter posts the text with the primary action and keeps the dialog open on placeholders until the next step comes', { skip }, async () => {
  const { page, sent } = await open();
  await page.post(STEP);
  await page.waitFor("document.querySelector('.cv-layer') && !document.querySelector('.cv-layer').hidden", { what: 'the view' });
  assert.equal(await page.evaluate("document.activeElement && document.activeElement.getAttribute('aria-label')"), 'Rule', 'the field has focus and its name');
  assert.equal(await page.evaluate("document.activeElement.value"), '<img src=x onerror=alert(1)>', 'a value is text');
  assert.equal(await page.evaluate("document.querySelectorAll('.cv-layer img').length"), 0);
  assert.equal(await page.evaluate("document.getElementById('cv-note').textContent"), 'A rule for Allow in User settings');
  await page.evaluate("document.activeElement.value = 'Bash(npm test)', true");
  for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined });
  await page.frames();
  assert.deepEqual(sent.filter((m) => m.type === 'command.act').map((m) => [m.seq, m.id, m.text]), [[21, 1, 'Bash(npm test)']]);
  assert.equal(await page.evaluate("document.querySelector('.cv-layer').hidden"), false, 'a next step keeps the dialog');
  assert.equal(await page.evaluate("document.querySelector('.cv-body').getAttribute('aria-busy')"), 'true');
  assert.equal(await page.evaluate("document.querySelector('.cv-filter').hidden"), true, 'the field goes with its step');
  await page.post({ type: 'command.view', seq: 21, title: '/permissions', heading: 'Permissions', note: 'Saved in ~/.claude/settings.json', sections: [{ heading: 'Allow', rows: [{ label: 'Bash(npm test)', action: 0, next: true }] }], buttons: [] });
  await page.frames();
  assert.equal(await page.evaluate("document.querySelector('.cv-body').hasAttribute('aria-busy')"), false);
  assert.equal(await page.evaluate("document.querySelector('.cv-row .cv-label').textContent"), 'Bash(npm test)');
  await page.close();
});

test('a next step the user closed is not reopened by its answer; a row of a next step posts without closing', { skip }, async () => {
  const { page, sent } = await open();
  await page.post({ ...STEP, input: undefined, seq: 22, sections: [{ rows: [{ label: 'deploy', action: 0, next: true }] }], buttons: [] });
  await page.waitFor("document.querySelector('.cv-pick')", { what: 'the row' });
  await page.evaluate("document.querySelector('.cv-pick').click(), true");
  await page.frames();
  assert.deepEqual(sent.filter((m) => m.type === 'command.act').map((m) => [m.seq, m.id, 'text' in m]), [[22, 0, false]], 'no field, no text');
  assert.equal(await page.evaluate("document.querySelector('.cv-layer').hidden"), false);
  for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.frames();
  assert.equal(await page.evaluate("document.querySelector('.cv-layer').hidden"), true);
  await page.post({ type: 'command.view', seq: 22, title: '/skills', note: 'late', sections: [], buttons: [] });
  await page.frames();
  assert.equal(await page.evaluate("document.querySelector('.cv-layer').hidden"), true, 'the late answer stays closed');
  await page.close();
});
