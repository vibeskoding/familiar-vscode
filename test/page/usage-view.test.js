'use strict';
// The /usage and /status views in the real page, built by the same code the host uses: narrow and wide, light, dark and high contrast.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const browser = require('./browser');
const { DARK } = require('./dark-theme');
const { tempDir, cleanup } = require('../core/helpers');
const { composerSession } = require('../support/composer-session');
const { usageView, accountSection } = require('../../src/vscode/command-views/usage');
const { normalizeReport } = require('../../src/core/plan-usage');
const { parseStatus } = require('../../src/core/account-status');

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'account');
const shapes = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'status-shapes.json'), 'utf8'));
const REPORT = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'usage-report.json'), 'utf8')).usage_report;

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer({ composer: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

const THEMES = {
  light: ['vscode-light', {
    '--vscode-foreground': '#3B3B3B', '--vscode-descriptionForeground': '#3B3B3B', '--vscode-editor-background': '#FFFFFF', '--vscode-quickInput-background': '#F8F8F8', '--vscode-editorWidget-background': '#F8F8F8',
    '--vscode-button-background': '#005FB8', '--vscode-button-foreground': '#FFFFFF', '--vscode-focusBorder': '#005FB8', '--vscode-errorForeground': '#E51400', '--vscode-editorWarning-foreground': '#BF8803',
  }],
  dark: ['vscode-dark', { ...DARK, '--vscode-editorWarning-foreground': '#CCA700' }],
  contrast: ['vscode-high-contrast', {
    '--vscode-foreground': '#FFFFFF', '--vscode-descriptionForeground': '#FFFFFF', '--vscode-editor-background': '#000000', '--vscode-quickInput-background': '#0C141F', '--vscode-editorWidget-background': '#0C141F',
    '--vscode-button-background': '#000000', '--vscode-button-foreground': '#FFFFFF', '--vscode-contrastBorder': '#6FC3DF', '--vscode-focusBorder': '#F38518', '--vscode-errorForeground': '#F48771', '--vscode-editorWarning-foreground': '#CCA700',
  }],
};

const limit = (kind, percent, extra = {}) => ({ kind, group: 'x', percent, resets_at: new Date(Date.now() + 3600000).toISOString(), severity: 'normal', is_active: false, ...extra });
/** A report with a full limit, one past 100 percent, a reset in the past and a kind this version does not know. */
const HARD = { rate_limits: { limits: [limit('session', 85), limit('weekly_all', 130), limit('weekly_scoped', 3, { scope: { model: { display_name: 'A model with a very long display name that has to wrap' } } }), limit('monthly_things', 1, { resets_at: '2020-01-01T00:00:00Z' })] } };

/** The two messages the host would post for the account `who`: the usage view as it ends, and the status view. */
async function messages(who, report = REPORT) {
  const account = parseStatus(shapes[who].json, shapes[who].text);
  const answer = { takenAt: Date.now(), ...normalizeReport(report) };
  const service = { load: async () => undefined, cached: () => answer, clock: Date.now, account: async () => account, refresh: async () => ({ why: '' }) };
  const session = () => [{ label: 'Model', value: 'Opus' }];
  const terminal = () => ({ label: 'Open /usage in a terminal', run: () => undefined });
  const first = await usageView(service, { session, terminal });
  const done = await first.later();
  const keep = (b, action) => ({ label: b.label, action });
  const usage = { type: 'command.view', seq: 5, title: '/usage', note: done.note, sections: done.sections, buttons: done.buttons.filter(Boolean).map(keep) };
  const status = { type: 'command.view', seq: 6, title: '/status', sections: [await accountSection(service), { heading: 'This session', rows: session() }], buttons: [] };
  return { usage, status, loading: { ...usage, note: first.note, more: true } };
}

async function open(width, theme) {
  const [body, vars] = THEMES[theme];
  const page = await browser.openPage(chrome, server, { width, height: 700, theme: body });
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-text')", { what: 'the composer' });
  await page.post({ type: 'composer.session', ...composerSession({ model: 'Opus' }) });
  await page.evaluate(`document.body.className = ${JSON.stringify(body)}; Object.entries(${JSON.stringify(vars)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.frames();
  return page;
}

/** What is drawn: the rows, the meters, whether anything leaves the panel sideways, and the lowest text contrast. */
const FACTS = `(() => {
  const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const parse = (c) => { g.clearRect(0, 0, 1, 1); g.fillStyle = c; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3])).concat(1);
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const surface = (el) => { let bg = parse(getComputedStyle(document.documentElement).getPropertyValue('--vscode-editor-background') || '#fff'); const chain = []; for (let e = el; e; e = e.parentElement) chain.push(e); for (const e of chain.reverse()) { const c = parse(getComputedStyle(e).backgroundColor); if (c[3] > 0) bg = over(c, bg); } return bg; };
  const ratio = (el) => { const bg = surface(el); const [a, b] = [lum(over(parse(getComputedStyle(el).color), bg)), lum(bg)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };
  const dialog = document.querySelector('.cv-dialog').getBoundingClientRect();
  const body = document.querySelector('.cv-body');
  const texts = [...document.querySelectorAll('.cv-dialog .cv-label, .cv-dialog .cv-value, .cv-dialog .cv-hint, .cv-dialog .cv-sub')].filter((e) => e.textContent && e.offsetParent);
  return {
    rows: [...document.querySelectorAll('.cv-row')].length,
    meters: [...document.querySelectorAll('.cv-meter')].map((m) => [m.dataset.level || '', m.querySelector('.cv-meter-fill').style.width]),
    inside: dialog.left >= 0 && dialog.right <= innerWidth && body.scrollWidth <= body.clientWidth,
    contrast: Math.min(...texts.map(ratio)),
    text: body.textContent,
  };
})()`;

const drawn = (page) => page.waitFor("document.querySelector('.cv-layer:not([hidden]) .cv-row')", { what: 'the view' });

for (const theme of Object.keys(THEMES)) {
  test(`${theme} at 320 and 600 px: both views stay inside the panel, each limit has its meter, every text reaches 4.5:1`, { skip }, async () => {
    const { usage, status } = await messages('claude', HARD);
    for (const width of [320, 600]) {
      const page = await open(width, theme);
      try {
        await page.post(usage);
        await drawn(page);
        const facts = await page.evaluate(FACTS);
        assert.deepEqual(facts.meters, [['warn', '85%'], ['warn', '100%'], ['', '3%'], ['', '1%']], `${theme} ${width}`);
        assert.match(facts.text, /130%/);
        assert.match(facts.text, /Monthly things/);
        assert.match(facts.text, /Was due to reset \w{3} /);
        assert.doesNotMatch(facts.text, /\{when\}/);
        assert.equal(facts.inside, true, `${theme} ${width}: /usage`);
        assert.ok(facts.contrast >= 4.5, `${theme} ${width}: /usage ${facts.contrast}:1`);
        await page.post(status);
        await page.waitFor("document.getElementById('cv-title').textContent === '/status'", { what: 'the status view' });
        const account = await page.evaluate(FACTS);
        assert.match(account.text, /person@example\.test/);
        assert.equal(account.inside, true, `${theme} ${width}: /status`);
        assert.ok(account.contrast >= 4.5, `${theme} ${width}: /status ${account.contrast}:1`);
      } finally {
        await page.close();
      }
    }
  });
}

test('a newer body of the open view is drawn over it and keeps the focus; a view the user closed stays closed', { skip }, async () => {
  const { usage, loading } = await messages('claude');
  const page = await open(600, 'dark');
  try {
    await page.post(loading);
    await drawn(page);
    await page.evaluate("[...document.querySelectorAll('.cv-dialog button')].find((b) => b.textContent === 'Open /usage in a terminal').focus(), true");
    await page.post(usage);
    await page.waitFor("document.getElementById('cv-note').textContent === 'Checked just now'", { what: 'the newer body' });
    assert.equal(await page.evaluate('document.activeElement.textContent'), 'Open /usage in a terminal');
    await page.post(loading);
    for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.frames();
    await page.post(usage);
    await page.frames();
    assert.equal(await page.evaluate("document.querySelector('.cv-layer').hidden"), true);
  } finally {
    await page.close();
  }
});

test('a login without limits shows the reason and no meter', { skip }, async () => {
  const account = parseStatus(shapes.gateway.json, shapes.gateway.text);
  const service = { load: async () => undefined, cached: () => undefined, clock: Date.now, account: async () => account, refresh: async () => ({ why: 'gateway', none: true }) };
  const first = await usageView(service, { session: () => [{ label: 'Model', value: 'Opus' }], terminal: () => undefined });
  const done = await first.later();
  const page = await open(320, 'light');
  try {
    await page.post({ type: 'command.view', seq: 8, title: '/usage', note: done.note, sections: done.sections, buttons: [] });
    await drawn(page);
    assert.equal(await page.evaluate("document.getElementById('cv-note').textContent"), 'Plan limits come with a subscription login. This session uses a gateway token');
    assert.equal(await page.evaluate("document.querySelectorAll('.cv-meter').length"), 0);
  } finally {
    await page.close();
  }
});
