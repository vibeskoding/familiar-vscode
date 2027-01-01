'use strict';
// The popovers of the composer in the real page against layout-contract.md LC-090 to LC-100 and FC-CMP-04: the command menu (filter pinned
// on top, rows 32, headers 26, one hint column, the version line at the bottom right), the @ list, the centred mode picker with an effect
// on every row, and the model picker with its switches. Geometry is read from the layout; a screenshot of each is saved for design review
// in `.cache/20261222_polish/menus-*.png` (the folder is git-ignored). Skipped, with the reason, when no browser is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const browser = require('./browser');
const menu = require('../../src/core/composer-menu');
const { composerSession } = require('../support/composer-session');
const { ROWS } = menu;

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const SHOTS = path.join(browser.REPO, '.cache', '20261222_polish');
const TOLERANCE = 1;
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
});

const EVENTS = new Set(Object.values(ROWS).flat().map((r) => r.action.event).filter(Boolean));
const SESSION = {
  type: 'composer.session',
  ...composerSession({ modes: ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'], modeNext: 'acceptEdits', model: 'opus-5', agents: 2 }),
};

/** Values of a light Visual Studio Code theme, so that a screenshot shows borders, fills and switches as the editor draws them (the test page has no theme). */
const THEME = {
  '--vscode-foreground': '#3b3b3b', '--vscode-descriptionForeground': '#717171', '--vscode-editor-background': '#ffffff', '--vscode-quickInput-background': '#f8f8f8', '--vscode-widget-border': '#c8c8c8',
  '--vscode-list-hoverBackground': '#e8e8e8', '--vscode-focusBorder': '#005fb8', '--vscode-button-background': '#005fb8', '--vscode-button-foreground': '#ffffff', '--vscode-input-placeholderForeground': '#767676',
  '--vscode-menu-separatorBackground': '#d4d4d4', '--vscode-font-family': 'system-ui, sans-serif', '--vscode-font-size': '13px',
};

/** A page with the composer, a live session and the menu the host builds. */
async function open(width = 900, height = 800) {
  const page = await browser.openPage(chrome, server, { width, height });
  page.onMessage = () => {};
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-text')", { what: 'the composer' });
  await page.evaluate(`Object.entries(${JSON.stringify(THEME)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post(SESSION);
  await page.post({ type: 'composer.menu', sections: menu.build({ handled: EVENTS, facts: { agents: 2, runs: 1, model: 'Opus', effort: 'high', live: true, switches: { workflows: true } } }), version: 'Familiar 2.0.0 · agent 2.1.353' });
  await page.post({ type: 'composer.commands', names: ['review', 'init'] });
  return page;
}

const rect = (page, selector, index = 0) => page.evaluate(`(() => { const r = document.querySelectorAll(${JSON.stringify(selector)})[${index}].getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; })()`);
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) <= TOLERANCE, `${what}: ${actual} is not within ${TOLERANCE} of ${expected}`);

async function shot(page, name) {
  await page.evaluate("new Promise((r) => setTimeout(r, 200))");
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, `menus-${name}.png`), Buffer.from(data, 'base64'));
}

test('LC-090 to LC-100: the command menu is a popover above the box with the filter on top, rows 32, headers 26, one hint column and the version line at the bottom right', { skip }, async () => {
  const page = await open();
  try {
    await page.evaluate("document.getElementById('cmp-cmds').click(), true");
    await page.waitFor("!document.getElementById('cmp-pop').hidden && document.querySelector('.cmp-row')", { what: 'the menu' });
    const pop = await rect(page, '#cmp-pop');
    const box = await rect(page, '#cmp-box');
    assert.ok(pop.bottom <= box.top, 'above the composer');
    assert.ok(pop.width <= 612 + TOLERANCE && pop.height <= 447 + TOLERANCE, `the box is at most 612 x 447 (${pop.width} x ${pop.height})`);
    const filter = await rect(page, '.cmp-filter');
    near(filter.height, 36, 'filter height');
    near(filter.top - pop.top, 1, 'the filter is pinned at the top');
    near((await rect(page, '.cmp-row')).height, 32, 'row height');
    near((await rect(page, '.cmp-section')).height, 26, 'header height');
    const hints = await page.evaluate("[...document.querySelectorAll('.cmp-row .cmp-row-hint')].filter((h) => h.textContent).map((h) => Math.round(h.getBoundingClientRect().left - document.getElementById('cmp-pop').getBoundingClientRect().left))");
    assert.ok(hints.length >= 10, 'rows with a hint');
    assert.equal(new Set(hints).size, 1, `hints start in one column (${[...new Set(hints)]})`);
    assert.ok(hints[0] >= 143 - TOLERANCE, `the hint column starts at 143 or later (${hints[0]})`);
    const sections = await page.evaluate("[...document.querySelectorAll('.cmp-section')].map((n) => n.textContent)");
    assert.deepEqual(sections, ['Context', 'Session', 'Model', 'Customize', 'Settings', 'Account', 'Support']);
    assert.equal(await page.evaluate("document.querySelectorAll('.cmp-sep').length"), 6);
    const version = await rect(page, '.cmp-version');
    const list = await rect(page, '.cmp-list');
    assert.ok(version.top >= list.bottom - TOLERANCE, 'the version line is below the list');
    const versionText = await page.evaluate("(() => { const n = document.querySelector('.cmp-version'); const r = document.createRange(); r.selectNodeContents(n); const b = r.getBoundingClientRect(); return n.getBoundingClientRect().right - b.right; })()");
    // Owner 2026-12-25: equal insets; the version line ends as far from the right edge as the labels start from the left (was 19, LC-100).
    near(versionText, 12, 'the version line ends 12 from the right edge');
    const switches = await page.evaluate("[...document.querySelectorAll('.cmp-switch')].map((s) => [Math.round(s.getBoundingClientRect().width), Math.round(s.getBoundingClientRect().height), s.dataset.on])");
    assert.deepEqual(switches.slice(0, 1), [[32, 18, 'true']], 'the Workflows switch is on, 32 x 18');
    await page.evaluate("document.querySelector('.cmp-slider').scrollIntoView({ block: 'center' }), true");
    const slider = await rect(page, '.cmp-slider');
    const popNow = await rect(page, '#cmp-pop');
    assert.deepEqual([Math.round(slider.width), Math.round(slider.height * 10) / 10], [76, 17.8], 'the effort track is 76 x 17.8 (LC-358)');
    // Owner 2026-12-25: controls end as far from the right edge as the labels start from the left (was 17.2, LC-355).
    const labelStart = await page.evaluate("(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('#cmp-pop .cmp-row-label')); return r.getBoundingClientRect().left - document.getElementById('cmp-pop').getBoundingClientRect().left; })()");
    near(popNow.right - slider.right, labelStart, `controls end ${labelStart} from the right edge, where the labels start from the left`);
    const ends = await page.evaluate("[...document.querySelectorAll('.cmp-switch, .cmp-slider')].map((n) => document.getElementById('cmp-pop').getBoundingClientRect().right - n.getBoundingClientRect().right)");
    assert.ok(ends.length >= 2 && ends.every((e) => Math.abs(e - labelStart) <= TOLERANCE), `switches and the track end ${labelStart} from the right (${ends})`);
    await page.evaluate("document.querySelector('.cmp-list').scrollTop = 0, true");
    await shot(page, 'command-menu');
  } finally {
    await page.close();
  }
});

test('the command menu: the keyboard moves the outline through the rows, Enter runs, Escape closes and returns the focus', { skip }, async () => {
  const page = await open();
  try {
    await page.evaluate("document.getElementById('cmp-cmds').click(), true");
    await page.waitFor("document.querySelector('.cmp-row')", { what: 'the menu' });
    const selected = () => page.evaluate("document.querySelector('.cmp-row[aria-selected=\"true\"] .cmp-row-label')?.textContent ?? null");
    assert.equal(await selected(), null, 'no row before a key moves');
    const key = (k) => page.evaluate(`document.getElementById('cmp-pop').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true })), true`);
    await key('ArrowDown');
    assert.equal(await selected(), 'Attach file');
    await key('ArrowDown');
    assert.equal(await selected(), 'Mention file from this project');
    await key('ArrowUp');
    await key('ArrowUp');
    assert.equal(await selected(), 'Report a problem', 'Up from the first row wraps to the last');
    const outline = await page.evaluate("getComputedStyle(document.querySelector('.cmp-row[aria-selected=\"true\"]')).outlineStyle");
    assert.equal(outline, 'solid', 'the focused row has a 1 px outline');
    await key('Escape');
    assert.equal(await page.evaluate("document.getElementById('cmp-pop').hidden"), true);
    assert.equal(await page.evaluate("document.activeElement.id"), 'cmp-text');
  } finally {
    await page.close();
  }
});

test('the filter narrows the menu, and typing a slash filters live; a name of the session commands is offered', { skip }, async () => {
  const page = await open();
  try {
    await page.evaluate("(() => { const t = document.getElementById('cmp-text'); t.focus(); t.value = '/rev'; t.setSelectionRange(4, 4); t.dispatchEvent(new Event('input', { bubbles: true })); })(), true");
    await page.waitFor("document.querySelector('.cmp-row')", { what: 'the filtered rows' });
    const labels = await page.evaluate("[...document.querySelectorAll('.cmp-row-label')].map((n) => n.textContent)");
    assert.ok(labels.includes('/review'), `the session command is listed: ${labels}`);
    await shot(page, 'slash-filter');
  } finally {
    await page.close();
  }
});

test('the @ list: the file name is the label, its folder the muted hint, a folder and a picture have their own glyph, and the box is above the composer', { skip }, async () => {
  const page = await open();
  try {
    await page.evaluate("(() => { const t = document.getElementById('cmp-text'); t.focus(); t.value = '@p'; t.setSelectionRange(2, 2); t.dispatchEvent(new Event('input', { bubbles: true })); })(), true");
    await page.post({ type: 'composer.mentions', seq: 1, items: [{ path: 'src/parser.js', dir: false, name: 'parser.js', hint: 'src' }, { path: 'media/pic.png', dir: false, name: 'pic.png', hint: 'media' }, { path: 'src', dir: true, name: 'src', hint: '' }, { path: 'README.md', dir: false, name: 'README.md', hint: '' }] });
    await page.waitFor("document.querySelector('#cmp-pop .cmp-row')", { what: 'the file list' });
    const rows = await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-row')].map((r) => [r.children[1].textContent, r.children[2].textContent, r.querySelector('use').getAttribute('href')])");
    assert.deepEqual(rows, [['parser.js', 'src', '#ci-file'], ['pic.png', 'media', '#ci-file-media'], ['src', '', '#ci-folder'], ['README.md', '', '#ci-file']]);
    const pop = await rect(page, '#cmp-pop');
    const box = await rect(page, '#cmp-box');
    assert.ok(pop.bottom <= box.top);
    await shot(page, 'mention-list');
  } finally {
    await page.close();
  }
});

test('the mode picker is a list above its button: every mode has its one-line effect, the current one is checked, only the next step can be picked', { skip }, async () => {
  const page = await open();
  try {
    await page.evaluate("document.getElementById('cmp-mode').click(), true");
    await page.waitFor("document.querySelector('#cmp-pop[data-kind=\"mode\"] .cmp-row')", { what: 'the mode picker' });
    const pop = await rect(page, '#cmp-pop');
    const box = await rect(page, '#cmp-box');
    const button = await rect(page, '#cmp-mode');
    const rightHalf = (button.left + button.right) / 2 > (box.left + box.right) / 2;
    if (rightHalf) near(pop.right, button.right, 'its right edge on the button');
    else near(pop.left, button.left, 'its left edge on the button');
    assert.ok(pop.left >= box.left - 1 && pop.right <= box.right + 1, 'inside the composer');
    assert.ok(pop.bottom <= box.top);
    const rows = await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-row')].map((r) => [r.children[1].textContent, r.children[2].textContent, r.getAttribute('aria-disabled'), Math.round(r.getBoundingClientRect().height)])");
    assert.deepEqual(rows.map((r) => r[0]), ['Ask first', 'Edit freely', 'Plan only', 'Auto', 'Bypass']);
    assert.ok(rows.every((r) => r[1].length > 10), 'an effect on every row');
    // The current mode is checked and can be picked (it closes the menu); without a readable screen only the next step is offered besides it.
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-row')].map((r) => r.getAttribute('aria-checked'))"), ['true', 'false', 'false', 'false', 'false']);
    assert.deepEqual(rows.map((r) => r[2]), ['false', 'false', 'true', 'true', 'true']);
    for (const row of rows) near(row[3], 44, 'a two-line row');
    for (const [selector, what] of [['#cmp-pop .cmp-row-hint', 'the effect'], ['#cmp-pop .cmp-row-label', 'the label']]) {
      assert.equal(await page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].every((n) => n.scrollWidth <= n.clientWidth)`), true, `${what} is not cut off`);
    }
    await shot(page, 'mode-picker');
  } finally {
    await page.close();
  }
});

/** The host's session as the CLI orders it (Bypass between Plan and Auto), with `extra` over it. */
const CYCLE = (extra) => ({ ...SESSION, modes: ['default', 'acceptEdits', 'plan', 'bypassPermissions', 'auto'], mode: 'bypassPermissions', modeNext: 'auto', modeAny: true, ...extra });
const MODE_ROWS = "[...document.querySelectorAll('#cmp-pop .cmp-row')].map((r) => [r.children[1].textContent, r.children[2].textContent, r.getAttribute('aria-disabled'), r.getAttribute('aria-selected')])";

test('the mode picker lists Bypass last, opens on the current row and the arrows follow the order drawn', { skip }, async () => {
  const page = await open();
  try {
    await page.post(CYCLE());
    await page.evaluate("document.getElementById('cmp-mode').click(), true");
    await page.waitFor("document.querySelector('#cmp-pop[data-kind=\"mode\"] .cmp-row')", { what: 'the mode picker' });
    const rows = await page.evaluate(MODE_ROWS);
    assert.deepEqual(rows.map((r) => r[0]), ['Ask first', 'Edit freely', 'Plan only', 'Auto', 'Bypass']);
    const selected = () => page.evaluate("document.querySelector('#cmp-pop .cmp-row[aria-selected=\"true\"] .cmp-mode-title')?.textContent ?? null");
    assert.equal(await selected(), 'Bypass', 'the current mode, the last row');
    const key = (k) => page.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true })), true`);
    await key('ArrowDown');
    assert.equal(await selected(), 'Ask first', 'down from the last wraps to the first');
    await key('ArrowUp');
    await key('ArrowUp');
    assert.equal(await selected(), 'Auto');
    await shot(page, 'mode-picker-order');
  } finally {
    await page.close();
  }
});

for (const [what, extra, reason] of [
  ['not running', { live: false, modeAny: false }, 'Only while the session runs'],
  ['open elsewhere', { readOnly: true, holder: 'a terminal' }, 'Open in a terminal. You can read it here.'],
]) {
  test(`at 320 px a session ${what} draws every other mode off, its reason whole`, { skip }, async () => {
    const page = await open(320, 700);
    try {
      await page.post(CYCLE({ mode: 'default', ...extra }));
      await page.evaluate("document.getElementById('cmp-mode').click(), true");
      await page.waitFor("document.querySelector('#cmp-pop[data-kind=\"mode\"] .cmp-row')", { what: 'the mode picker' });
      const rows = await page.evaluate(MODE_ROWS);
      assert.deepEqual(rows.map((r) => r[2]), ['false', 'true', 'true', 'true', 'true']);
      assert.deepEqual(rows.slice(1).map((r) => r[1]), Array(4).fill(reason));
      assert.equal(await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-mode-line')].every((n) => n.scrollWidth <= n.clientWidth)"), true, 'no reason is cut off');
      assert.equal(await page.evaluate('document.documentElement.scrollWidth <= 320'), true, 'no horizontal scroll');
      await shot(page, `mode-picker-${what.replace(/ /g, '-')}`);
    } finally {
      await page.close();
    }
  });
}

for (const [width, height] of [[900, 800], [320, 700]]) {
  test(`at ${width} px a switch that waits for the turn is on the mode button and its row, and the hook line is whole`, { skip }, async () => {
    const page = await open(width, height);
    try {
      await page.post(CYCLE({ mode: 'acceptEdits', modeAfterTurn: 'default', hookAnswers: true }));
      const button = "document.getElementById('cmp-mode')";
      await page.waitFor(`${button}.getAttribute('aria-label').includes('Ask first after this turn')`, { what: 'the waiting switch' });
      assert.equal(await page.evaluate(`${button}.title`), 'Ask first after this turn');
      assert.equal(await page.evaluate(`document.documentElement.scrollWidth <= ${width} && document.getElementById('cmp-footer').scrollWidth <= document.getElementById('cmp-footer').clientWidth`), true, 'the footer does not run over');
      if (width > 320) assert.equal(await page.evaluate("document.getElementById('cmp-mode-name').innerText"), 'Ask first after this turn');
      await shot(page, `mode-waiting-${width}`);
      await page.evaluate(`${button}.click(), true`);
      await page.waitFor("document.querySelector('#cmp-pop[data-kind=\\\"mode\\\"] .cmp-mode-note')", { what: 'the mode picker with its note' });
      const rows = await page.evaluate(MODE_ROWS);
      assert.equal(rows[0][1], 'After this turn');
      assert.equal(await page.evaluate("document.querySelector('.cmp-mode-note').textContent"), 'A hook on this computer answers requests for you');
      assert.equal(await page.evaluate("document.querySelector('#cmp-pop [role=\\\"listbox\\\"]').getAttribute('aria-describedby')"), 'cmp-mode-note');
      assert.equal(await page.evaluate("[...document.querySelectorAll('.cmp-mode-note, .cmp-mode-line')].every((n) => n.scrollWidth <= n.clientWidth)"), true, 'no line is cut off');
      const pop = await rect(page, '#cmp-pop');
      assert.ok(pop.left >= -TOLERANCE && pop.right <= width + TOLERANCE && pop.top >= -TOLERANCE, 'inside the panel');
      await shot(page, `mode-waiting-menu-${width}`);
    } finally {
      await page.close();
    }
  });
}

// The model picker (two steps, the effort slider, the Ultracode switch) is covered by test/page/model-picker.test.js.

test('at 320 px the popovers stay inside the panel and the rows do not wrap', { skip }, async () => {
  const page = await open(320, 700);
  try {
    for (const [button, kind] of [['cmp-cmds', 'wide'], ['cmp-mode', 'mode'], ['cmp-model', 'model']]) {
      await page.evaluate(`document.getElementById(${JSON.stringify(button)}).click(), true`);
      await page.waitFor(`document.querySelector('#cmp-pop .cmp-row')`, { what: `the ${kind} popover` });
      const pop = await rect(page, '#cmp-pop');
      assert.ok(pop.left >= -TOLERANCE && pop.right <= 320 + TOLERANCE, `${kind}: ${pop.left} to ${pop.right} stays in 320`);
      assert.equal(await page.evaluate('document.documentElement.scrollWidth <= 320'), true, `${kind}: no horizontal scroll`);
      await page.evaluate("document.getElementById('cmp-text').focus(), document.getElementById('cmp-text').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true");
    }
    await shot(page, 'narrow');
  } finally {
    await page.close();
  }
});
