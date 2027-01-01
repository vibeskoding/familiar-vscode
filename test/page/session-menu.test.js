'use strict';
// The session menu (the three dots of the header) and the Manage Directory dialog in a real browser: order and separators, the
// error-coloured Delete item, keyboard behaviour, disabled items with their reasons, geometry at 320 and 600 px and the dialog.
// Skipped, with the reason, when no Chrome or Chromium is found. Set FAMILIAR_SHOTS=<folder> to also write screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const browser = require('./browser');
const { DARK } = require('./dark-theme');
const { composerSession } = require('../support/composer-session');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const SHOTS = process.env.FAMILIAR_SHOTS;
const SESSION_MESSAGE = { type: 'composer.session', ...composerSession() };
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
});

const LABELS = ['Open Claude TUI', 'Open Terminal', 'Rename Session', 'Fork', 'Dismiss Background', 'Change Directory', 'Add Directory', 'Manage Directory', 'Wide Chat', 'Full Width', '—', 'Compact Conversation', '—', 'Copy Title', 'Copy Session ID', 'Copy Directory', '—', 'Report Issue', 'Delete Session'];
const KEYS = { Enter: 13, Escape: 27, Tab: 9, Home: 36, End: 35, ArrowUp: 38, ArrowDown: 40, ' ': 32 };
const CONTROLS = { addDir: 'enabled', newChat: 'enabled', session: 'enabled', dismiss: 'enabled', terminal: 'enabled', move: 'enabled', compact: 'enabled', fork: 'enabled' };

async function open(width, controls = CONTROLS, platform) {
  const page = await browser.openPage(chrome, server, { width, height: 700, theme: 'vscode-dark' });
  const sent = [];
  page.onMessage = (m) => sent.push(m);
  if (platform) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(navigator, 'platform', { get: () => ${JSON.stringify(platform)} });` });
  await browser.load(page);
  await page.evaluate(`Object.entries(${JSON.stringify({ ...DARK, '--vscode-errorForeground': '#f85149' })}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post({ type: 'init', state: { title: 'A very long session title that has to be cut with an ellipsis' }, diff: null, controls });
  await page.frames();
  return { page, sent };
}

async function press(page, key) {
  const base = { key, windowsVirtualKeyCode: KEYS[key], code: key === ' ' ? 'Space' : key };
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(key === 'Enter' ? { text: '\r' } : key === ' ' ? { text: ' ' } : {}) });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await page.frames();
}

const focused = (page) => page.evaluate('document.activeElement.dataset.item || document.activeElement.id');
const hidden = (page, id) => page.evaluate(`document.getElementById('${id}').hidden`);
const items = (sent) => sent.filter((m) => !['ready', 'menu.open'].includes(m.type) && /^(menu|addDir|dirs)\./.test(m.type)).map((m) => (m.item ? `${m.type}:${m.item}` : m.type));
const shot = async (page, name) => {
  if (!SHOTS) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
};

test('the menu has exactly the asked items in order with three separators, menu roles, and Delete in the error colour', { skip }, async () => {
  const { page } = await open(600);
  try {
    assert.equal(await hidden(page, 'session-menu'), true);
    await page.evaluate("document.getElementById('session-menu-button').click(), true");
    // The label is the item's own text; the shortcut beside one is not part of it.
    const got = await page.evaluate("[...document.getElementById('session-menu').children].map((e) => e.getAttribute('role') === 'separator' ? '—' : e.firstChild.textContent)");
    assert.deepEqual(got, LABELS);
    const roles = await page.evaluate("[document.getElementById('session-menu').getAttribute('role'), document.getElementById('session-menu-button').getAttribute('aria-expanded'), [...document.querySelectorAll('#session-menu button')].every((b) => b.getAttribute('role') === (b.dataset.choice ? 'menuitemcheckbox' : 'menuitem'))]");
    assert.deepEqual(roles, ['menu', 'true', true]);
    const colours = await page.evaluate("(() => { const c = (i) => getComputedStyle(document.querySelector(`[data-item=${i}]`)).color; return [c('delete'), c('copyId')]; })()");
    assert.notEqual(colours[0], colours[1]);
    const [r, g, b] = colours[0].match(/[\d.]+/g).map(Number);
    const scale = colours[0].startsWith('color(') ? 255 : 1;
    assert.ok(r * scale > 180 && g * scale < 140 && b * scale < 140, `delete is red: ${colours[0]}`);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

test('keyboard: Enter and Space open on the first item, arrows wrap, Home and End jump, Escape returns to the button, Tab closes', { skip }, async () => {
  const { page } = await open(600);
  try {
    await page.evaluate("document.getElementById('session-menu-button').focus(), true");
    await press(page, 'Enter');
    assert.equal(await focused(page), 'terminal');
    await press(page, 'ArrowUp');
    assert.equal(await focused(page), 'delete', 'wraps upward');
    await press(page, 'ArrowDown');
    assert.equal(await focused(page), 'terminal', 'wraps downward');
    await press(page, 'End');
    assert.equal(await focused(page), 'delete');
    await press(page, 'Home');
    assert.equal(await focused(page), 'terminal');
    await press(page, 'Escape');
    assert.equal(await hidden(page, 'session-menu'), true);
    assert.equal(await focused(page), 'session-menu-button');
    await press(page, ' ');
    assert.equal(await focused(page), 'terminal', 'Space opens');
    await press(page, 'Tab');
    assert.equal(await hidden(page, 'session-menu'), true, 'Tab closes');
    await page.evaluate("document.getElementById('session-menu-button').focus(), true");
    await press(page, 'ArrowUp');
    assert.equal(await focused(page), 'delete', 'ArrowUp on the button opens on the last item');
    await page.evaluate("document.getElementById('title').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), true");
    assert.equal(await hidden(page, 'session-menu'), true, 'a press outside closes');
  } finally {
    await page.close();
  }
});

test('choosing an item posts its name only and closes the menu; a switched-off item says why and posts nothing', { skip }, async () => {
  const { page, sent } = await open(600, { ...CONTROLS, dismiss: 'notBackground', terminal: 'off' });
  try {
    const choose = async (name) => {
      await page.evaluate(`document.getElementById('session-menu-button').click(), document.querySelector('[data-item=${name}]').click(), true`);
      await page.frames();
    };
    for (const name of ['rename', 'fork', 'changeDir', 'copyTitle', 'copyId', 'copyDir', 'delete', 'addDir']) await choose(name);
    const off = await page.evaluate("['dismiss', 'terminal'].map((i) => { const b = document.querySelector(`[data-item=${i}]`); return [b.getAttribute('aria-disabled'), b.title]; })");
    assert.deepEqual(off, [['true', 'Not a background session'], ['true', 'Open Claude TUI is turned off in settings']]);
    await choose('dismiss');
    await choose('terminal');
    await page.frames();
    assert.deepEqual(items(sent), ['menu.run:rename', 'menu.run:fork', 'menu.run:changeDir', 'menu.run:copyTitle', 'menu.run:copyId', 'menu.run:copyDir', 'menu.run:delete', 'addDir.pick']);
    assert.ok(sent.every((m) => m.sessionId === undefined && m.path === undefined), 'no id and no path leaves the page');
    await page.post({ type: 'controls', addDir: 'noLive', newChat: 'enabled', dismiss: 'enabled' });
    await page.frames();
    const after = await page.evaluate("['addDir', 'dismiss'].map((i) => document.querySelector(`[data-item=${i}]`).getAttribute('aria-disabled'))");
    assert.deepEqual(after, ['true', 'false'], 'the menu follows the host');
    await page.post({ type: 'menu.copied' });
    await page.waitFor("document.getElementById('smn-toast').textContent === 'Copied'", { what: 'the toast' });
  } finally {
    await page.close();
  }
});

test('Fork is off with its reason without a saved conversation, in Restricted Mode, outside the open folders and while a fork is made: a click posts nothing', { skip }, async () => {
  const { page, sent } = await open(600, { ...CONTROLS, fork: 'none' });
  try {
    const tryFork = async () => {
      await page.evaluate("document.getElementById('session-menu-button').click(), document.querySelector('[data-item=fork]').click(), true");
      const got = await page.evaluate("(() => { const b = document.querySelector('[data-item=fork]'); return [b.getAttribute('aria-disabled'), b.title]; })()");
      await page.evaluate("document.getElementById('session-menu').hidden || document.getElementById('session-menu-button').click(), true");
      return got;
    };
    const set = async (fork) => {
      await page.post({ type: 'controls', addDir: 'enabled', newChat: 'enabled', fork });
      await page.frames();
    };
    assert.deepEqual(await tryFork(), ['true', 'Nothing to fork yet: this session has no saved conversation']);
    await set('untrusted');
    assert.deepEqual(await tryFork(), ['true', 'Not available in Restricted Mode: trust this workspace first']);
    await set('outside');
    assert.deepEqual(await tryFork(), ['true', 'Not available: open the folder of this session in this window first']);
    await set('busy');
    assert.deepEqual(await tryFork(), ['true', 'A fork of this session is being made']);
    assert.deepEqual(items(sent), []);
    await set('enabled');
    assert.deepEqual(await tryFork(), ['false', '']);
    await page.frames();
    assert.deepEqual(items(sent), ['menu.run:fork']);
  } finally {
    await page.close();
  }
});

for (const width of [320, 600]) {
  test(`${width} px: the button is the last of the header actions and the menu and dialog stay inside the panel`, { skip }, async () => {
    const { page } = await open(width);
    try {
      const last = await page.evaluate("[...document.querySelectorAll('.header .actions > button')].pop().id");
      assert.equal(last, 'session-menu-button');
      await page.evaluate("document.getElementById('session-menu-button').click(), true");
      const fits = (id) => page.evaluate(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom, scroll: document.documentElement.scrollWidth, view: window.innerWidth, height: window.innerHeight }; })()`);
      const menu = await fits('session-menu');
      assert.ok(menu.left >= 0 && menu.right <= width && menu.bottom <= menu.height && menu.scroll <= menu.view, JSON.stringify(menu));
      await shot(page, `menu-${width}`);
      await page.evaluate("document.querySelector('[data-item=manageDir]').click(), true");
      await page.post({ type: 'dirs', primary: '/home/someone/a-very-long-directory-name/that-goes-on-and-on/and-on/ünï dir', rows: [{ path: '/home/someone/another/very-long-added-directory-name-without-a-break-in-it-at-all', source: 'session' }] });
      await page.frames();
      const dialog = await fits('dirs-dialog');
      assert.ok(dialog.left >= 0 && dialog.right <= width && dialog.bottom <= dialog.height && dialog.scroll <= dialog.view, JSON.stringify(dialog));
      await shot(page, `dirs-${width}`);
    } finally {
      await page.close();
    }
  });
}

test('Manage Directory: a dialog with the primary and added directories, live, with Add and Open Claude TUI; Escape closes and returns the focus', { skip }, async () => {
  const { page, sent } = await open(600);
  try {
    await page.evaluate("document.getElementById('session-menu-button').click(), document.querySelector('[data-item=manageDir]').click(), true");
    await page.frames();
    assert.equal(await hidden(page, 'dirs-layer'), false);
    assert.match(await page.evaluate("document.getElementById('dirs-list').textContent"), /Reading directories/);
    const rows = () => page.evaluate("[...document.querySelectorAll('#dirs-list li')].map((li) => [...li.children].map((c) => c.textContent))");
    await page.post({ type: 'dirs', primary: '/work/app', rows: [] });
    await page.frames();
    assert.deepEqual(await rows(), [['/work/app', 'Primary'], ['No added directories']]);
    await page.post({ type: 'dirs', primary: '/work/app', rows: [{ path: '/x <img>', source: 'session' }, { path: '/home/u/y', short: '~/y', source: 'settings' }] });
    await page.frames();
    assert.deepEqual((await rows()).slice(1), [['/x <img>', 'This session'], ['~/y', 'From settings']]);
    assert.equal(await page.evaluate("document.querySelectorAll('#dirs-list img').length"), 0, 'a path is text');
    assert.match(await page.evaluate("document.getElementById('dirs-hint').textContent"), /\/permissions.*Workspace/);
    assert.equal(await page.evaluate("document.getElementById('cmp-text').closest('[inert]') !== null"), true, 'the rest of the panel is inert while it is open');
    await page.evaluate("document.getElementById('dirs-add').click(), document.getElementById('dirs-terminal').click(), true");
    await press(page, 'Escape');
    assert.equal(await hidden(page, 'dirs-layer'), true);
    assert.equal(await focused(page), 'session-menu-button');
    assert.equal(await page.evaluate("document.getElementById('cmp-text').closest('[inert]') === null"), true);
    assert.deepEqual(items(sent), ['dirs.open', 'addDir.pick', 'menu.run:terminal', 'dirs.close']);
    await page.post({ type: 'dirs.show' });
    await page.frames();
    assert.equal(await hidden(page, 'dirs-layer'), false, 'the sidebar can open it');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

/** The shortcut on the Open Claude TUI item as a user and a screen reader get it: what is shown, and what is announced. */
const shortcut = (page) => page.evaluate("(() => { const item = document.querySelector('[data-item=terminal]'); const key = item.querySelector('.smn-key'); return { shown: key.getClientRects().length > 0, text: key.textContent, hidden: key.getAttribute('aria-hidden'), announced: item.getAttribute('aria-keyshortcuts') }; })()");

for (const [platform, text, announced] of [['Linux x86_64', 'Ctrl+Shift+T', 'Control+Shift+T'], ['Win32', 'Ctrl+Shift+T', 'Control+Shift+T'], ['MacIntel', 'Cmd+Shift+T', 'Meta+Shift+T']]) {
  test(`Open Claude TUI names its shortcut on ${platform} on one row at 320 px, and none while the setting is off`, { skip }, async () => {
    const { page } = await open(320, CONTROLS, platform);
    try {
      await page.evaluate("document.getElementById('session-menu-button').click(), true");
      assert.deepEqual(await shortcut(page), { shown: true, text, hidden: 'true', announced });
      const [first, second] = await page.evaluate("['terminal', 'rename'].map((i) => document.querySelector(`[data-item=${i}]`).getBoundingClientRect().height)");
      assert.equal(first, second, 'the shortcut does not wrap the row');
      assert.equal(await page.evaluate("document.querySelectorAll('#session-menu .smn-key').length"), 1, 'no other item has one');
      await shot(page, `session-menu-shortcut-${platform.split(' ')[0]}`);
      await page.post({ type: 'controls', terminal: 'off' });
      await page.frames();
      assert.deepEqual(await shortcut(page), { shown: false, text, hidden: 'true', announced: null });
      // Off for another reason (open somewhere else) the key is still bound, and pressing it says that reason.
      await page.post({ type: 'controls', terminal: 'none' });
      await page.frames();
      assert.deepEqual(await shortcut(page), { shown: true, text, hidden: 'true', announced });
      assert.deepEqual(await page.evaluate('window.__errors'), []);
    } finally {
      await page.close();
    }
  });
}

test('Ctrl+Shift+T and Cmd+Shift+T in the message box are left to the window: no handler of the page takes them and nothing is posted', { skip }, async () => {
  const { page, sent } = await open(600);
  try {
    await page.post(SESSION_MESSAGE);
    await page.frames();
    await page.evaluate("window.__taken = [], window.addEventListener('keydown', (e) => window.__taken.push([e.key, e.defaultPrevented])), document.getElementById('cmp-text').focus(), true");
    sent.length = 0;
    // Ctrl+Shift and Meta+Shift.
    for (const modifiers of [10, 12]) {
      for (const type of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'T', code: 'KeyT', windowsVirtualKeyCode: 84, modifiers });
    }
    await page.frames();
    assert.deepEqual(await page.evaluate('window.__taken'), [['T', false], ['T', false]]);
    assert.deepEqual(sent, []);
    assert.equal(await page.evaluate('document.activeElement.id'), 'cmp-text');
  } finally {
    await page.close();
  }
});
