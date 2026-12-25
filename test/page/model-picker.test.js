'use strict';
// The two-step model picker and the command menu's switches in the real page (LC-352 to LC-363, FC-CMP-04): families then versions, the check mark that
// follows the session, the price text, the effort slider and the Ultracode switch with their states, the version line, keyboard and mouse, narrow
// widths. A screenshot of each state is saved in `.cache/20261222_ui-model/shots/` (git-ignored). Skipped, with the reason, when no browser is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const browser = require('./browser');
const menu = require('../../src/core/composer-menu');
const caps = require('../../src/core/cli-capabilities');
const models = require('../../src/core/models');
const { composerSession } = require('../support/composer-session');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const SHOTS = path.join(browser.REPO, '.cache', '20261222_ui-model', 'shots');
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

const THEME = {
  '--vscode-foreground': '#bfbfbf', '--vscode-descriptionForeground': '#a1a2a2', '--vscode-editor-background': '#1d1e1f', '--vscode-quickInput-background': '#1d1e1f', '--vscode-widget-border': '#373839',
  '--vscode-list-hoverBackground': '#2a2b2c', '--vscode-focusBorder': '#3d8caf', '--vscode-button-background': '#3d8caf', '--vscode-button-foreground': '#ffffff', '--vscode-input-placeholderForeground': '#a1a2a2',
  '--vscode-menu-separatorBackground': '#2e2f30', '--vscode-font-family': 'Arial, sans-serif', '--vscode-font-size': '13px',
};
const sessionOf = (extra = {}) => ({ type: 'composer.session', ...composerSession({ model: 'Sonnet 5.6', modelKey: 'claude-sonnet-5-6', modelRaw: 'claude-sonnet-5-6', effort: 'high', ultracode: false, ...extra }) });

/** The `composer.capabilities` message of a snapshot (or the seed catalogue for none), as the host builds it. */
const capabilitiesOf = (snapshot) => {
  const { current, ...picker } = caps.pickerOf(snapshot, null);
  void current;
  return { type: 'composer.capabilities', picker, toggles: caps.togglesOf(snapshot, null) };
};

/** A page with a live session on Sonnet 5.6 at High effort and the catalogue the host sends; `posted` collects what the page posts. */
async function open(width = 900, height = 800, session = {}) {
  const page = await browser.openPage(chrome, server, { width, height });
  page.posted = [];
  page.onMessage = (message) => page.posted.push(message);
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-text')", { what: 'the composer' });
  await page.evaluate(`Object.entries(${JSON.stringify(THEME)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post(sessionOf(session));
  await page.post(capabilitiesOf(undefined));
  await page.post({ type: 'composer.menu', sections: menu.build({ handled: new Set(), facts: { model: 'Sonnet 5.6', effort: 'high', live: true, switches: { workflows: false } } }), version: 'v2.1.348' });
  return page;
}

async function shot(page, name) {
  await page.evaluate('new Promise((r) => setTimeout(r, 200))');
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}

const key = (page, k) => page.evaluate(`document.getElementById('cmp-pop').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true })), true`);
const rows = (page) => page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-model-row')].map((r) => ({ title: r.querySelector('.cmp-model-name').textContent, tag: (r.querySelector('.cmp-model-tag') || {}).textContent || '', hint: r.querySelector('.cmp-model-hint').textContent, checked: r.getAttribute('aria-checked') === 'true' }))");
const openPicker = async (page) => {
  await page.evaluate("document.getElementById('cmp-model').click(), true");
  await page.waitFor("document.querySelector('#cmp-pop[data-kind=\"model\"] .cmp-model-row')", { what: 'the picker' });
};
const sent = (page, type) => page.posted.filter((m) => m.type === type);

test('the footer chip says the family, the version and the effort word; an unknown model shows its raw id', { skip }, async () => {
  const page = await open();
  try {
    assert.equal(await page.evaluate("[document.getElementById('cmp-model-name').textContent, document.getElementById('cmp-model-effort').textContent].filter(Boolean).join(' ')"), 'Sonnet 5.6 High');
    await page.post(sessionOf({ model: 'opus-6-0', modelKey: null, modelRaw: 'claude-opus-6-0', effort: null }));
    assert.equal(await page.evaluate("document.getElementById('cmp-model-name').textContent"), 'opus-6-0');
  } finally {
    await page.close();
  }
});

test('the menus are built when they open: nothing of the picker is in the page before (DOM canary)', { skip }, async () => {
  const page = await open();
  try {
    assert.equal(await page.evaluate("document.querySelectorAll('.cmp-model-row, .cmp-slider, .cmp-switch').length"), 0);
    await openPicker(page);
    assert.ok(await page.evaluate("document.querySelectorAll('.cmp-model-row').length") > 0);
    await key(page, 'Escape');
    assert.equal(await page.evaluate("document.querySelectorAll('.cmp-model-row').length"), 0, 'closing removes it');
  } finally {
    await page.close();
  }
});

test('step 1 lists Default and the families with description and price; the current family is checked; Default is not', { skip }, async () => {
  const page = await open();
  try {
    await openPicker(page);
    const list = await rows(page);
    assert.deepEqual(list.map((r) => r.title), ['Default (recommended)', 'Opus', 'Fable', 'Sonnet', 'Haiku']);
    assert.deepEqual(list.map((r) => r.checked), [false, false, false, true, false]);
    assert.equal(list[0].hint, 'Use the default model (currently Opus 5.6) · $4/$20 per Mtok');
    assert.equal(list[1].hint, 'For long-running agentic coding and knowledge work · $4/$20 per Mtok');
    assert.equal(list[2].hint, 'For demanding reasoning and long-horizon agentic work · $8/$40 per Mtok');
    assert.equal(list[3].hint, 'The best combination of speed and intelligence · $2/$10 per Mtok');
    assert.match(list[4].hint, /\$0\.10\/\$0\.50 per Mtok, over 100k tokens \$0\.50\/\$2\.50$/);
    assert.equal(await page.evaluate("document.querySelector('#cmp-pop .cmp-model-row[data-current] svg use').getAttribute('href')"), '#ci-check');
    // The checked row says which model the session really runs; no other row, and not the Default row, claims one.
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-model-row')].map((r) => (r.querySelector('.cmp-model-now') || {}).textContent || '')"), ['', '', '', 'Currently Sonnet 5.6', '']);
    await page.post(sessionOf({ model: 'Opus 5.5', modelKey: 'claude-opus-5-5', modelRaw: 'claude-opus-5-5' }));
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-model-row')].map((r) => (r.querySelector('.cmp-model-now') || {}).textContent || '')"), ['', 'Currently Opus 5.5', '', '', ''], 'it follows the session: this session runs Opus 5.5 while the Default row still says Opus 5.6');
    await page.post(sessionOf());
    assert.equal(await page.evaluate("document.activeElement.className"), 'cmp-list cmp-model-list', 'the list owns the focus');
    await shot(page, 'picker-step1');
  } finally {
    await page.close();
  }
});

/** A mouse click on a footer button: a click with a pointer count, as a real click has (a key press on a button clicks with none). */
const mouseClick = (page, id) => page.evaluate(`document.getElementById('${id}').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })), true`);
/** The look of the highlighted row of the open picker once its hover fade has ended: its fill, edge and outline, and the open popover's key state. */
const highlighted = (page, sel = '[aria-selected="true"]') => page.evaluate(`(async () => { const r = document.querySelector('#cmp-pop ${sel}'); await Promise.all(r.getAnimations().map((a) => a.finished.catch(() => undefined))); const s = getComputedStyle(r); return { id: r.id, bg: s.backgroundColor, rail: s.boxShadow, outline: s.outlineStyle, keys: document.getElementById('cmp-pop').dataset.keys || '', check: Boolean(r.querySelector('use[href="#ci-check"]')) }; })()`);
const CLEAR = 'rgba(0, 0, 0, 0)';

test('owner 2026-12-24: the check alone marks the current model, centred on its two lines, with "Currently ..." small and muted on the title line; no highlight after a mouse open, a hover still shows, the focus shows once the keys move', { skip }, async () => {
  for (const width of [320, 900]) {
    const page = await open(width);
    try {
      await mouseClick(page, 'cmp-model');
      await page.waitFor("document.querySelector('#cmp-pop[data-kind=\"model\"] .cmp-model-row')", { what: 'the picker' });
      assert.deepEqual(await highlighted(page), { id: 'cmp-opt-model-sonnet', bg: CLEAR, rail: 'none', outline: 'none', keys: '', check: true }, `${width}: the current row is highlighted for the keys but shows nothing`);
      const g = await page.evaluate(`(() => {
        const row = document.querySelector('#cmp-pop .cmp-model-row[data-current]'); const r = row.getBoundingClientRect(); const c = row.querySelector('svg').getBoundingClientRect();
        const name = row.querySelector('.cmp-model-name'); const now = row.querySelector('.cmp-model-now'); const hint = row.querySelector('.cmp-model-hint');
        const n = name.getBoundingClientRect(); const w = now.getBoundingClientRect(); const h = hint.getBoundingClientRect();
        const other = document.querySelector('#cmp-pop .cmp-model-row:not([data-current]) .cmp-model-name');
        return { mid: (c.top + c.bottom) / 2 - (r.top + r.bottom) / 2, inTitle: now.parentElement.className, nowRight: w.left - n.right, nowAbove: h.top - w.bottom, nowSize: parseFloat(getComputedStyle(now).fontSize), nameSize: parseFloat(getComputedStyle(name).fontSize),
          nowColour: getComputedStyle(now).color, hintColour: getComputedStyle(hint).color, weight: getComputedStyle(name).fontWeight, otherWeight: getComputedStyle(other).fontWeight, over: document.getElementById('cmp-pop').scrollWidth - document.getElementById('cmp-pop').clientWidth };
      })()`);
      assert.ok(Math.abs(g.mid) <= 1, `${width}: the check sits at the row's vertical middle (${g.mid})`);
      assert.equal(g.inTitle, 'cmp-model-title', 'the session model is part of the title line');
      assert.ok(g.nowRight > 0 && g.nowAbove >= -0.5, `${width}: right of the name, above the description (${g.nowRight}, ${g.nowAbove})`);
      assert.ok(g.nowSize < g.nameSize, `smaller than the title (${g.nowSize} < ${g.nameSize})`);
      assert.equal(g.nowColour, g.hintColour, 'muted like the description');
      assert.equal(g.weight, g.otherWeight, 'the name of the current model is not bolder than the others');
      assert.equal(g.over, 0, `${width}: nothing scrolls sideways`);
      await shot(page, `picker-current-${width}`);
      // A hover still shows: a real pointer over the current row.
      const at = await page.evaluate("(() => { const r = document.querySelector('#cmp-pop .cmp-model-row[data-current]').getBoundingClientRect(); return { x: r.left + 20, y: r.top + 5 }; })()");
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
      assert.notEqual((await highlighted(page, '.cmp-model-row[data-current]')).bg, CLEAR, 'a hover fills the row');
      await key(page, 'Escape');
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      // A key open (Enter on the chip clicks it with no pointer count) shows nothing either; the focus shows once the keys move (owner, 2026-12-25).
      await page.evaluate("document.getElementById('cmp-model').click(), true");
      assert.deepEqual(await highlighted(page), { id: 'cmp-opt-model-sonnet', bg: CLEAR, rail: 'none', outline: 'none', keys: '', check: true }, `${width}: no highlight on a key open`);
      await key(page, 'Shift');
      assert.equal((await highlighted(page)).keys, '', 'a key that does not move shows nothing');
      await key(page, 'ArrowDown');
      const k = await highlighted(page);
      assert.deepEqual([k.id, k.keys, k.outline, k.bg !== CLEAR], ['cmp-opt-model-haiku', 'true', 'solid', true], 'an arrow key shows the focus ring and the fill on the row it moved to');
    } finally {
      await page.close();
    }
  }
});

test('owner 2026-12-24: the mode and cache lifetime pickers follow the same rule: the check marks the current choice, nothing else after a mouse open; the keys show the focus', { skip }, async () => {
  const page = await open(400, 800, { ttlSetting: '1h' });
  try {
    await mouseClick(page, 'cmp-mode');
    await page.waitFor("document.querySelector('#cmp-pop[data-kind=\"mode\"] .cmp-row')", { what: 'the mode picker' });
    assert.deepEqual(await highlighted(page), { id: 'cmp-opt-mode-default', bg: CLEAR, rail: 'none', outline: 'none', keys: '', check: true });
    await key(page, 'ArrowDown');
    const moved = await highlighted(page);
    assert.equal(moved.keys, 'true');
    assert.notEqual(moved.bg, CLEAR, 'a key move fills the highlighted row');
    assert.equal(moved.outline, 'solid');
    await key(page, 'Escape');
    await mouseClick(page, 'cmp-clock');
    await page.waitFor("document.querySelector('#cmp-pop[data-kind=\"ttl\"] .cmp-ttl-option')", { what: 'the cache lifetime picker' });
    assert.deepEqual(await highlighted(page, '.cmp-ttl-option[data-current]'), { id: 'cmp-opt-ttl-1h', bg: CLEAR, rail: 'none', outline: 'none', keys: '', check: true }, 'no fill and no edge on the current lifetime');
    await key(page, 'ArrowLeft');
    const ttl = await highlighted(page);
    assert.deepEqual([ttl.keys, ttl.bg !== CLEAR, ttl.outline], ['true', true, 'solid'], 'the keys show where they are');
  } finally {
    await page.close();
  }
});

test('a family opens its versions in the same surface (title with a back arrow); the current version is checked, the newest tagged Latest; a version switches and closes', { skip }, async () => {
  const page = await open();
  try {
    await openPicker(page);
    await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-model-row')].find((r) => r.textContent.startsWith('Sonnet')).click(), true");
    assert.equal(await page.evaluate("document.querySelector('#cmp-pop .cmp-model-family').textContent"), 'Sonnet');
    assert.equal(await page.evaluate("document.querySelectorAll('#cmp-pop').length"), 1, 'the same surface');
    const list = await rows(page);
    assert.deepEqual(list.map((r) => [r.title, r.tag, r.checked]), [['Sonnet 5.6', 'Latest', true], ['Sonnet 5.5', '', false], ['Sonnet 5', '', false]]);
    assert.equal(list[0].hint, 'The best combination of speed and intelligence · $2/$10 per Mtok');
    await shot(page, 'picker-step2');
    await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-model-row')].find((r) => r.textContent.startsWith('Sonnet 5.5')).click(), true");
    assert.deepEqual(sent(page, 'composer.model').map((m) => m.model), ['claude-sonnet-5-5']);
    assert.equal(await page.evaluate("document.getElementById('cmp-pop').hidden"), true, 'the choice closes the picker');
    // The Default row sends `default`, never an argument of the page's own.
    await openPicker(page);
    await page.evaluate("document.querySelector('#cmp-pop .cmp-model-row').click(), true");
    assert.deepEqual(sent(page, 'composer.model').map((m) => m.model), ['claude-sonnet-5-5', 'default']);
  } finally {
    await page.close();
  }
});

test('the back arrow, Left and Backspace return to the families; Right and Enter open a family; Escape closes; the arrows wrap', { skip }, async () => {
  const page = await open();
  try {
    await openPicker(page);
    const title = () => page.evaluate("(document.querySelector('#cmp-pop .cmp-model-family') || { textContent: '' }).textContent");
    const selected = () => page.evaluate("document.querySelector('#cmp-pop [aria-selected=\"true\"]').id");
    assert.equal(await selected(), 'cmp-opt-model-sonnet', 'the current family is the highlighted row');
    await key(page, 'ArrowDown');
    assert.equal(await selected(), 'cmp-opt-model-haiku');
    await key(page, 'ArrowDown');
    assert.equal(await selected(), 'cmp-opt-effort', 'the effort row follows the families');
    await key(page, 'ArrowDown');
    assert.equal(await selected(), 'cmp-opt-ultracode');
    await key(page, 'ArrowDown');
    assert.equal(await selected(), 'cmp-opt-model-default', 'wraps to the first row');
    await key(page, 'ArrowDown');
    await key(page, 'Enter');
    assert.equal(await title(), 'Opus');
    await key(page, 'ArrowLeft');
    assert.equal(await title(), '');
    await key(page, 'ArrowDown');
    await key(page, 'ArrowRight');
    assert.equal(await title(), 'Haiku');
    await key(page, 'Backspace');
    assert.equal(await title(), '');
    await key(page, 'ArrowDown');
    await key(page, 'ArrowRight');
    await page.evaluate("document.querySelector('#cmp-pop .cmp-back').click(), true");
    assert.equal(await title(), '');
    assert.equal(sent(page, 'composer.model').length, 0, 'navigating chooses nothing');
    await key(page, 'Escape');
    assert.equal(await page.evaluate("document.getElementById('cmp-pop').hidden"), true);
  } finally {
    await page.close();
  }
});

test('the checked model follows the session in real time, also while the picker is open: a switch made in the terminal moves the check', { skip }, async () => {
  const page = await open();
  try {
    await openPicker(page);
    assert.deepEqual((await rows(page)).map((r) => r.checked), [false, false, false, true, false]);
    await page.post(sessionOf({ model: 'Haiku 5.5', modelKey: 'claude-haiku-5-5', modelRaw: 'claude-haiku-5-5' }));
    assert.deepEqual((await rows(page)).map((r) => r.checked), [false, false, false, false, true]);
    await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-model-row')].find((r) => r.textContent.startsWith('Haiku')).click(), true");
    assert.deepEqual((await rows(page)).map((r) => [r.title, r.checked]), [['Haiku 5.5', true]]);
    await page.post(sessionOf({ model: 'Opus 5.6', modelKey: 'claude-opus-5-6', modelRaw: 'claude-opus-5-6' }));
    assert.deepEqual((await rows(page)).map((r) => [r.title, r.checked]), [['Haiku 5.5', false]], 'the open step stays; its check follows the session');
  } finally {
    await page.close();
  }
});

test('a model the catalogue does not list is the checked first row under its raw id; no family is checked; its family still opens', { skip }, async () => {
  const page = await open(900, 800, { model: 'opus-6-0', modelKey: null, modelRaw: 'claude-opus-6-0' });
  try {
    await openPicker(page);
    const list = await rows(page);
    assert.deepEqual([list[0].title, list[0].checked, list[0].hint], ['claude-opus-6-0', true, 'Not in the list']);
    assert.equal(list.filter((r) => r.checked).length, 1, 'only the raw id is checked');
    assert.equal(await page.evaluate("document.querySelector('#cmp-pop .cmp-model-row').getAttribute('aria-selected')"), 'true', 'and it is the highlighted row');
    await shot(page, 'picker-unknown');
  } finally {
    await page.close();
  }
});

/** The text of the slider's row and where its thumb is, as a step 0 to 4. */
const EFFORT_ROW = "(() => { const row = document.getElementById('cmp-opt-effort'); const s = row.querySelector('.cmp-slider').getBoundingClientRect(); const t = row.querySelector('.cmp-slider-thumb').getBoundingClientRect(); return [row.querySelector('.cmp-model-name').textContent, Math.round((t.left + t.width / 2 - s.left - 9) / 14)]; })()";
const stepAt = (page, step) => page.evaluate(`(() => { const s = document.querySelector('#cmp-opt-effort .cmp-slider').getBoundingClientRect(); return { x: s.left + (${step} + 0.5) * s.width / 5, y: s.top + s.height / 2 }; })()`);
const mouse = (page, type, at, buttons) => page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', buttons, clickCount: 1 });
const footerEffort = (page) => page.evaluate("document.getElementById('cmp-model-effort').textContent");

test('a drag on the effort slider moves the thumb with the pointer, survives a footer update and asks for the level it is dropped on, also outside the track', { skip }, async () => {
  const page = await open();
  try {
    await openPicker(page);
    await mouse(page, 'mousePressed', await stepAt(page, 2), 1);
    await mouse(page, 'mouseMoved', await stepAt(page, 0), 1);
    assert.deepEqual((await page.evaluate(EFFORT_ROW))[1], 0, 'the thumb follows the pointer');
    // The session reports something else while the button is down (a poll, a token count): the drag goes on.
    await page.post(sessionOf({ agents: 1 }));
    const over = await stepAt(page, 4);
    await mouse(page, 'mouseMoved', { x: over.x, y: over.y - 60 }, 1);
    assert.deepEqual((await page.evaluate(EFFORT_ROW))[1], 4);
    await mouse(page, 'mouseReleased', { x: over.x, y: over.y - 60 }, 0);
    await page.frames();
    assert.deepEqual(sent(page, 'composer.effort').map((m) => m.effort), ['max'], 'one choice, the level under the release');
    assert.deepEqual(await page.evaluate(EFFORT_ROW), ['Effort (Max, applying…)', 4]);
  } finally {
    await page.close();
  }
});

test('the chosen effort stays through footer updates that do not know it yet, shows as pending until the host confirms, and falls back when the host drops it', { skip }, async () => {
  const page = await open();
  try {
    await openPicker(page);
    await key(page, 'ArrowDown');
    await mouse(page, 'mousePressed', await stepAt(page, 0), 1);
    await mouse(page, 'mouseReleased', await stepAt(page, 0), 0);
    await page.frames();
    // A read that began before the choice reached the host still says High: nothing snaps back.
    await page.post(sessionOf({ agents: 2 }));
    assert.deepEqual(await page.evaluate(EFFORT_ROW), ['Effort (Low, applying…)', 0]);
    assert.equal(await footerEffort(page), 'Low, applying…');
    await page.post(sessionOf({ effortAsk: { level: 'low', state: 'queued' } }));
    assert.deepEqual(await page.evaluate(EFFORT_ROW), ['Effort (Low, queued)', 0]);
    assert.equal(await footerEffort(page), 'Low, queued');
    await page.post(sessionOf({ effort: 'low', effortAsk: null }));
    assert.deepEqual(await page.evaluate(EFFORT_ROW), ['Effort (Low)', 0]);
    // A choice the host could not apply: pending, then the level the session has.
    await mouse(page, 'mousePressed', await stepAt(page, 3), 1);
    await mouse(page, 'mouseReleased', await stepAt(page, 3), 0);
    await page.post(sessionOf({ effort: 'low', effortAsk: { level: 'xhigh', state: 'applying' } }));
    await page.post(sessionOf({ effort: 'low' }));
    await page.frames();
    assert.deepEqual(await page.evaluate(EFFORT_ROW), ['Effort (Low)', 0]);
    assert.equal(await footerEffort(page), 'Low');
  } finally {
    await page.close();
  }
});

test('the effort slider shows the level (five dots, a thumb), a click on a step and Left or Right ask for /effort through an enumerated level; the thumb moves at once', { skip }, async () => {
  const page = await open();
  try {
    await openPicker(page);
    assert.equal(await page.evaluate("document.querySelector('#cmp-opt-effort .cmp-model-name').textContent"), 'Effort (High)');
    assert.equal(await page.evaluate("document.querySelectorAll('#cmp-opt-effort .cmp-slider-dot').length"), 5);
    const geometry = await page.evaluate("(() => { const s = document.querySelector('#cmp-opt-effort .cmp-slider').getBoundingClientRect(); const t = document.querySelector('#cmp-opt-effort .cmp-slider-thumb').getBoundingClientRect(); const d = [...document.querySelectorAll('#cmp-opt-effort .cmp-slider-dot')].map((n) => n.getBoundingClientRect().left + n.getBoundingClientRect().width / 2 - s.left); return { w: s.width, h: s.height, thumb: t.width, dots: d, thumbAt: t.left + t.width / 2 - s.left }; })()");
    assert.deepEqual([geometry.w, Math.round(geometry.h * 10) / 10, geometry.thumb], [76, 17.8, 14]);
    assert.ok(Math.abs(geometry.dots[0] - 9) < 0.6 && Math.abs(geometry.dots[1] - geometry.dots[0] - 14) < 0.6, `dots from 9, 14 apart: ${geometry.dots}`);
    assert.ok(Math.abs(geometry.thumbAt - geometry.dots[2]) < 0.6, 'the thumb sits on the third step (High)');
    await shot(page, 'picker-effort-high');
    await page.evaluate("(() => { const s = document.querySelector('#cmp-opt-effort .cmp-slider').getBoundingClientRect(); document.querySelector('#cmp-opt-effort .cmp-slider').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: s.left + 66, clientY: s.top + 9 })); })(), true");
    assert.deepEqual(sent(page, 'composer.effort').map((m) => m.effort), ['max']);
    assert.equal(await page.evaluate("document.querySelector('#cmp-opt-effort .cmp-model-name').textContent"), 'Effort (Max, applying…)', 'the thumb moves before the CLI confirms');
    assert.equal(await page.evaluate("document.getElementById('cmp-pop').hidden"), false, 'the picker stays open');
    assert.equal(await page.evaluate("document.querySelector('#cmp-pop [aria-selected=\"true\"]').id"), 'cmp-opt-effort', 'the row of the slider stays highlighted after a click');
    await key(page, 'ArrowLeft');
    await key(page, 'ArrowLeft');
    assert.deepEqual(sent(page, 'composer.effort').map((m) => m.effort), ['max', 'xhigh', 'high']);
    await key(page, 'ArrowRight');
    assert.equal(sent(page, 'composer.effort').at(-1).effort, 'xhigh');
    // The host takes the choice over (pending), and the CLI's confirmation replaces what was drawn.
    await page.post(sessionOf({ effort: 'high', effortAsk: { level: 'xhigh', state: 'applying' } }));
    await page.post(sessionOf({ effort: 'medium' }));
    assert.equal(await page.evaluate("document.querySelector('#cmp-opt-effort .cmp-model-name').textContent"), 'Effort (Medium)');
    assert.equal(await page.evaluate("[document.getElementById('cmp-model-name').textContent, document.getElementById('cmp-model-effort').textContent].filter(Boolean).join(' ')"), 'Sonnet 5.6 Medium');
  } finally {
    await page.close();
  }
});

test('the Ultracode switch shows its state (white knob on a blue track when on); Enter or a click asks for the other state; an unknown state is drawn unknown', { skip }, async () => {
  const page = await open();
  try {
    await openPicker(page);
    const state = () => page.evaluate("[document.querySelector('#cmp-opt-ultracode .cmp-switch').dataset.on, document.getElementById('cmp-opt-ultracode').getAttribute('aria-checked')]");
    assert.deepEqual(await state(), ['false', 'false']);
    await page.evaluate("document.getElementById('cmp-opt-ultracode').click(), true");
    assert.deepEqual(sent(page, 'composer.ultracode').map((m) => m.on), [true]);
    assert.deepEqual(await state(), ['true', 'true'], 'drawn on at once');
    const look = await page.evaluate("(() => { const s = document.querySelector('#cmp-opt-ultracode .cmp-switch'); const r = s.getBoundingClientRect(); return { w: r.width, h: r.height, bg: getComputedStyle(s).backgroundColor, dashed: getComputedStyle(s).borderTopStyle }; })()");
    assert.deepEqual([look.w, look.h, look.bg], [32, 18, 'rgb(61, 140, 175)']);
    await shot(page, 'picker-ultracode-on');
    await page.post(sessionOf({ ultracode: false }));
    assert.deepEqual(await state(), ['false', 'false'], 'the session\'s state replaces what was drawn');
    await page.post(sessionOf({ ultracode: null }));
    assert.deepEqual(await state(), ['unknown', 'mixed']);
    await key(page, 'Enter');
    assert.deepEqual(sent(page, 'composer.ultracode').map((m) => m.on), [true, true], 'unknown is asked to turn on');
  } finally {
    await page.close();
  }
});

test('the commands menu: the version line is the CLI version at the bottom right; the Model rows show the value, the slider and the switches; Focus view and Bookmarks act in the page', { skip }, async () => {
  const page = await open();
  try {
    await page.evaluate("document.getElementById('cmp-cmds').click(), true");
    await page.waitFor("document.querySelector('#cmp-pop .cmp-row')", { what: 'the menu' });
    assert.equal(await page.evaluate("document.querySelector('#cmp-pop .cmp-version').textContent"), 'v2.1.348');
    const align = await page.evaluate("(() => { const v = document.querySelector('#cmp-pop .cmp-version'); return getComputedStyle(v).textAlign; })()");
    assert.ok(['end', 'right'].includes(align));
    assert.equal(await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-row')].find((r) => r.textContent.startsWith('Switch model')).querySelector('.cmp-row-value').textContent"), 'Sonnet 5.6');
    assert.equal(await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-row')].some((r) => r.textContent.startsWith('Workflow runs'))"), false, 'the placeholder row is gone');
    // Focus view: a page switch that collapses the tool-call groups and is remembered.
    assert.equal(await page.evaluate("document.body.dataset.focus"), 'false');
    await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-row')].find((r) => r.textContent.startsWith('Focus view')).click(), true");
    assert.equal(await page.evaluate("document.body.dataset.focus"), 'true');
    assert.equal(await page.evaluate("window.__saved && window.__saved.focusView"), true);
    await page.evaluate("document.getElementById('cmp-cmds').click(), true");
    await page.waitFor("document.querySelector('#cmp-pop .cmp-row')", { what: 'the menu again' });
    assert.equal(await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-row')].find((r) => r.textContent.startsWith('Focus view')).querySelector('.cmp-switch').dataset.on"), 'true');
    assert.equal(sent(page, 'composer.command').length, 0, 'Focus view asks nothing of the host');
    await shot(page, 'commands-menu');
  } finally {
    await page.close();
  }
});

test('narrow widths: at 320 and 480 px the picker stays inside the panel, rows wrap their hint instead of being cut, and nothing scrolls sideways', { skip }, async () => {
  for (const width of [320, 480, 900]) {
    const page = await open(width, 700);
    try {
      await openPicker(page);
      const check = async (what) => {
        const pop = await page.evaluate("(() => { const r = document.getElementById('cmp-pop').getBoundingClientRect(); return { left: r.left, right: r.right }; })()");
        assert.ok(pop.left >= -1 && pop.right <= width + 1, `${what} at ${width}: ${pop.left} to ${pop.right}`);
        assert.equal(await page.evaluate(`document.documentElement.scrollWidth <= ${width}`), true, `${what} at ${width}: no sideways scroll`);
        assert.equal(await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-model-hint, #cmp-pop .cmp-model-name')].every((n) => n.scrollWidth <= n.clientWidth + 1)"), true, `${what} at ${width}: no cut text`);
      };
      await check('families');
      await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-model-row')].find((r) => r.textContent.startsWith('Haiku')).click(), true");
      await check('versions');
      await shot(page, `picker-${width}`);
    } finally {
      await page.close();
    }
  }
});

// ---------- the page follows the CLI's snapshot ----------

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'cli-capabilities');
const loadFixture = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES, `${name}.json`), 'utf8'));

/** Post what the host posts for fixture `name`: the capabilities, the commands and the session of its current model. */
async function useSnapshot(page, name) {
  const f = loadFixture(name);
  const snapshot = caps.normalize(f.response, { probes: f.probes, takenAt: 1 });
  const picker = caps.pickerOf(snapshot, f.current);
  await page.post(capabilitiesOf(snapshot));
  await page.post({ type: 'composer.menu', sections: menu.build({ handled: new Set(), facts: { live: true, caps: caps.togglesOf(snapshot, f.current), efforts: caps.effortsFor(snapshot, f.current) } }), version: `v${snapshot.cliVersion}` });
  await page.post({ type: 'composer.commands', names: snapshot.commands.map((c) => c.name), info: snapshot.commands.map((c) => ({ name: c.name, description: c.description, hint: c.hint })) });
  await page.post(sessionOf({ model: models.chipName(f.current), modelKey: picker.current.key, modelRaw: f.current, efforts: caps.effortsFor(snapshot, f.current), effort: caps.effortsFor(snapshot, f.current)[0] || null, ultracode: false }));
  return snapshot;
}

test('ACCEPTANCE in the page: the same page code shows a different picker for each recorded snapshot, with no code change', { skip }, async () => {
  const page = await open();
  try {
    await useSnapshot(page, 'real-cli-2.1.348');
    await openPicker(page);
    const real = await rows(page);
    assert.deepEqual(real.map((r) => r.title), ['Default (recommended)', 'Opus', 'Fable', 'Sonnet', 'Haiku']);
    assert.equal(real[0].hint, 'Use the default model (currently Opus 5.5) · $4/$20 per Mtok', 'the Default row says what the CLI says');
    assert.equal(real[3].hint, 'Most efficient for simpler tasks · $2/$10 per Mtok', 'the family row is the CLI\'s description without its version prefix');
    assert.deepEqual(real.map((r) => r.checked), [false, false, false, true, false]);
    await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-model-row')].find((r) => r.textContent.startsWith('Sonnet')).click(), true");
    assert.deepEqual((await rows(page)).map((r) => [r.title, r.tag, r.checked]), [['Sonnet 5.6', 'Latest', false], ['Sonnet 5.5', '', true]]);
    await page.evaluate("document.querySelector('#cmp-pop .cmp-back').click(), true");
    assert.equal(await page.evaluate("document.querySelectorAll('#cmp-opt-effort .cmp-slider-dot').length"), 5);
    await shot(page, 'snapshot-real');

    await useSnapshot(page, 'new-family-and-version');
    assert.deepEqual((await rows(page)).map((r) => r.title), ['Default (recommended)', 'Opus', 'Fable', 'Sonnet', 'Haiku', 'Mythos'], 'a new family appears with the picker open');
    assert.equal(await page.evaluate("document.querySelectorAll('#cmp-opt-effort .cmp-slider-dot').length"), 3, 'the slider has the levels of this model: three');
    assert.equal(await page.evaluate("document.querySelector('#cmp-opt-effort .cmp-model-name').textContent"), 'Effort (Medium)');
    await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-model-row')].find((r) => r.textContent.startsWith('Sonnet')).click(), true");
    assert.deepEqual((await rows(page)).map((r) => r.title), ['Sonnet 5.7', 'Sonnet 5.6', 'Sonnet 5.5']);
    await shot(page, 'snapshot-new-family');
    await key(page, 'Escape');

    await useSnapshot(page, 'model-without-effort');
    await openPicker(page);
    assert.equal(await page.evaluate("Boolean(document.getElementById('cmp-opt-effort'))"), false, 'a model without effort has no slider');
    assert.equal(await page.evaluate("Boolean(document.getElementById('cmp-opt-ultracode'))"), true);
    await key(page, 'Escape');

    await useSnapshot(page, 'older-cli');
    await openPicker(page);
    const older = await rows(page);
    assert.deepEqual(older.map((r) => r.title), ['claude-sonnet-5-5', 'Default (recommended)', 'Opus', 'Fable', 'Sonnet', 'Haiku'], 'rows the CLI did not describe by version are rows of their own, never hidden; the current model, which no row names, is checked under its raw id rather than guessed');
    assert.equal(await page.evaluate("Boolean(document.getElementById('cmp-opt-ultracode')) || Boolean(document.getElementById('cmp-opt-effort'))"), false, 'an older CLI offers neither');
    await shot(page, 'snapshot-older-cli');
    await key(page, 'Escape');

    await useSnapshot(page, 'model-taken-down');
    await openPicker(page);
    const gone = await rows(page);
    assert.deepEqual([gone[0].title, gone[0].checked, gone[0].hint], ['claude-sonnet-5-6', true, 'Not offered by this CLI any more'], 'the current model that the CLI no longer offers is shown, checked, with its raw id');
    assert.equal(gone.filter((r) => r.checked).length, 1);
    await shot(page, 'snapshot-taken-down');
  } finally {
    await page.close();
  }
});

test('models that do not parse are rows of their own and type the value the CLI reported; the / menu shows the CLI\'s descriptions', { skip }, async () => {
  const page = await open();
  try {
    await useSnapshot(page, 'unparseable-ids');
    await openPicker(page);
    const list = await rows(page);
    assert.deepEqual(list.slice(-2).map((r) => [r.title, r.hint]), [['Team model', 'Hosted by your gateway'], ['Opus plan', 'Opus in plan mode, else Sonnet']]);
    assert.equal(list.filter((r) => r.checked).length, 1, 'the current model (a gateway model) is the one checked row');
    assert.equal(list.find((r) => r.checked).title, 'Team model');
    await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-model-row')].find((r) => r.textContent.startsWith('Opus plan')).click(), true");
    assert.deepEqual(sent(page, 'composer.model').map((m) => m.model), ['opusplan']);
    await page.evaluate("(() => { const t = document.getElementById('cmp-text'); t.focus(); t.value = '/comp'; t.setSelectionRange(5, 5); t.dispatchEvent(new Event('input', { bubbles: true })); })(), true");
    await page.waitFor("document.querySelector('#cmp-pop .cmp-row')", { what: 'the slash list' });
    const compact = await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-row')].filter((r) => r.querySelector('.cmp-row-label').textContent === '/compact').map((r) => r.querySelector('.cmp-row-hint').textContent)");
    assert.deepEqual(compact, ['Free up context by summarizing the conversation so far']);
  } finally {
    await page.close();
  }
});

// ---------- menu polish (spec-diff3 N-95 to N-99, 2026-12-22) ----------

test('N-95: the effort track is a pill 76 x 17.8 holding the dots and the thumb; the check mark ends as far from the right edge of the menu as the name starts from the left (owner, 2026-12-25; was N-99, 14.4)', { skip }, async () => {
  const page = await open();
  try {
    await openPicker(page);
    const slider = await page.evaluate("(() => { const s = document.querySelector('#cmp-opt-effort .cmp-slider'); const c = getComputedStyle(s); const f = getComputedStyle(document.querySelector('#cmp-opt-effort .cmp-slider-fill')); const b = getComputedStyle(s, '::before'); return { radius: parseFloat(c.borderTopLeftRadius), overflow: c.overflow, h: s.getBoundingClientRect().height, fillH: document.querySelector('#cmp-opt-effort .cmp-slider-fill').getBoundingClientRect().height, trackH: parseFloat(b.height), fillRadius: f.borderRadius }; })()");
    assert.equal(slider.overflow, 'hidden');
    assert.ok(slider.radius >= slider.h / 2 - 0.5, `a pill, not a thin line: radius ${slider.radius}`);
    assert.ok(Math.abs(slider.trackH - 17.8) < 0.3 && Math.abs(slider.fillH - 17.8) < 0.3, `the track and its fill are as high as the pill (${slider.trackH}, ${slider.fillH})`);
    const edge = await page.evaluate("(() => { const pop = document.getElementById('cmp-pop').getBoundingClientRect(); const row = document.querySelector('#cmp-pop .cmp-model-row[data-current]'); const c = row.querySelector('svg').getBoundingClientRect(); return { right: pop.right - c.right, left: row.querySelector('.cmp-model-name').getBoundingClientRect().left - pop.left }; })()");
    assert.ok(Math.abs(edge.right - edge.left) <= 1, `the check mark ends ${edge.right} from the right edge, the name starts ${edge.left} from the left`);
  } finally {
    await page.close();
  }
});

test('N-96: the off switch knob is #989899, 10.6 across, 3.9 from the left end, also when the state is unknown; N-97: the hint column starts at 142.8 or past the longest label, which is whole and never touches its hint; N-98: the footer line is only the CLI version with Familiar in its tooltip', { skip }, async () => {
  const page = await open();
  try {
    await page.evaluate("document.body.classList.add('vscode-dark'), true");
    await page.post({ type: 'composer.menu', sections: menu.build({ handled: new Set(), facts: { live: true, switches: { workflows: false } } }), version: 'v2.1.354', versionTitle: 'Familiar 2.0.0' });
    await page.evaluate("document.getElementById('cmp-cmds').click(), true");
    await page.waitFor("document.querySelector('#cmp-pop .cmp-row')", { what: 'the menu' });
    const knob = await page.evaluate("(() => [...document.querySelectorAll('#cmp-pop .cmp-switch')].map((s) => { const k = getComputedStyle(s, '::before'); const r = s.getBoundingClientRect(); return { on: s.dataset.on, color: k.backgroundColor, w: parseFloat(k.width), opacity: k.opacity, left: parseFloat(getComputedStyle(s).paddingLeft) + parseFloat(getComputedStyle(s).borderLeftWidth) }; }))()");
    for (const k of knob.filter((x) => x.on !== 'true')) {
      assert.equal(k.color, 'rgb(152, 152, 153)', `the ${k.on} knob is #989899`);
      assert.equal(k.opacity, '1', `${k.on}: not dimmed`);
      assert.ok(Math.abs(k.w - 10.6) < 0.2 && Math.abs(k.left - 3.9) < 0.2, `${k.on}: ${k.w} across, ${k.left} from the left`);
    }
    assert.ok(knob.some((x) => x.on === 'unknown') && knob.some((x) => x.on === 'false'), 'both states are drawn');
    const columns = await page.evaluate("(() => { const pop = document.getElementById('cmp-pop').getBoundingClientRect(); const row = [...document.querySelectorAll('#cmp-pop .cmp-row')].find((r) => r.textContent.startsWith('Compact conversation')); const label = row.querySelector('.cmp-row-label'); const hint = row.querySelector('.cmp-row-hint'); const other = [...document.querySelectorAll('#cmp-pop .cmp-row')].find((r) => r.textContent.startsWith('Shell command')).querySelector('.cmp-row-hint'); const lr = label.getBoundingClientRect(); return { hintX: other.getBoundingClientRect().left - pop.left, gap: parseFloat(getComputedStyle(label).paddingRight) + (hint.getBoundingClientRect().left - lr.right), cut: label.scrollWidth > label.clientWidth, ellipsis: getComputedStyle(label).textOverflow }; })()");
    assert.ok(columns.hintX >= 142.8 - 1, `the hint column starts at ${columns.hintX}: 142.8, or further so the longest label is whole (UI overhaul)`);
    assert.equal(columns.cut, false, 'the longest label is not cut');
    assert.ok(columns.gap >= 11.5, `at least 12 between a label and its hint: ${columns.gap}`);
    assert.equal(columns.ellipsis, 'ellipsis');
    const version = await page.evaluate("(() => { const v = document.querySelector('#cmp-pop .cmp-version'); return [v.textContent, v.title, getComputedStyle(v).textAlign]; })()");
    assert.deepEqual(version.slice(0, 2), ['v2.1.354', 'Familiar 2.0.0']);
    assert.ok(['end', 'right'].includes(version[2]));
    await shot(page, 'menu-polish');
  } finally {
    await page.close();
  }
});

test('N-101, N-103 to N-106: Effort (High) with the level muted; Open Claude in Terminal with a 12.2 glyph at the right; Connected tools; a header to its first row; every row a 32 pitch, the toggle rows too', { skip }, async () => {
  const page = await open();
  try {
    await page.evaluate("document.body.classList.add('vscode-dark'), true");
    await page.post({ type: 'composer.menu', sections: menu.build({ handled: new Set(), facts: { live: true, effort: 'high', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], caps: { ultracode: true, fallback: true, effort: true, fast: { available: true, reason: '', listed: false } } } }), version: 'v2.1.354' });
    await page.evaluate("document.getElementById('cmp-cmds').click(), true");
    await page.waitFor("document.querySelector('#cmp-pop .cmp-row')", { what: 'the menu' });
    const info = await page.evaluate(`(() => {
      const rows = [...document.querySelectorAll('#cmp-pop .cmp-list > li')];
      const centre = (n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2; };
      const byText = (t) => rows.find((r) => r.textContent.startsWith(t));
      const effort = byText('Effort');
      const term = byText('Open Claude in Terminal');
      const glyph = term.querySelector('.cmp-row-value svg').getBoundingClientRect();
      const pop = document.getElementById('cmp-pop').getBoundingClientRect();
      const heights = rows.filter((r) => r.classList.contains('cmp-row')).map((r) => [r.querySelector('.cmp-row-label').textContent, Math.round(r.getBoundingClientRect().height * 10) / 10]);
      const pitches = [];
      for (let i = 1; i < rows.length; i += 1) if (rows[i].classList.contains('cmp-row') && rows[i - 1].classList.contains('cmp-row')) pitches.push([rows[i].querySelector('.cmp-row-label').textContent, Math.round((centre(rows[i]) - centre(rows[i - 1])) * 10) / 10]);
      const header = rows.find((r) => r.classList.contains('cmp-section'));
      return {
        effortLabel: effort.querySelector('.cmp-row-label').textContent, levelColor: getComputedStyle(effort.querySelector('.cmp-level')).color, labelColor: getComputedStyle(effort.querySelector('.cmp-row-label')).color,
        glyphW: glyph.width, glyphRight: pop.right - glyph.right, labelLeft: (() => { const r = document.createRange(); r.selectNodeContents(effort.querySelector('.cmp-row-label')); return r.getBoundingClientRect().left - pop.left; })(), hint: byText('MCP servers').querySelector('.cmp-row-hint').textContent, memory: byText('Memory').querySelector('.cmp-row-hint').textContent,
        headerToFirst: centre(rows[rows.indexOf(header) + 1]) - centre(header), pitches, heights, hasFast: Boolean(byText('Fast mode')),
      };
    })()`);
    assert.equal(info.effortLabel, 'Effort (High)');
    assert.equal(info.levelColor, 'rgb(161, 162, 162)', 'the level is muted');
    assert.notEqual(info.levelColor, info.labelColor);
    // Owner 2026-12-25: the glyph ends as far from the right edge as the labels start from the left (was 17.2, N-104).
    assert.ok(Math.abs(info.glyphW - 12.2) < 0.3 && Math.abs(info.glyphRight - info.labelLeft) <= 1, `glyph ${info.glyphW} wide, ${info.glyphRight} from the right edge, labels ${info.labelLeft} from the left`);
    assert.deepEqual([info.hint, info.memory], ['Connected tools', 'What Claude remembers']);
    // Box centres: header 26 high (centre 13) + the 2.4 N-105 adds + half a 32 row = 31.4 (rows 28 to 32, UI overhaul).
    assert.ok(Math.abs(info.headerToFirst - 31.4) <= 0.6, `header to first row ${info.headerToFirst}`);
    for (const [label, pitch] of info.pitches) assert.ok(Math.abs(pitch - 32) <= 0.6, `${label}: pitch ${pitch}`);
    for (const [label, height] of info.heights) assert.ok(Math.abs(height - 32) <= 0.6, `${label}: height ${height}`);
    assert.equal(info.hasFast, false, 'Fast mode is shown only when the CLI offers it');
  } finally {
    await page.close();
  }
});
