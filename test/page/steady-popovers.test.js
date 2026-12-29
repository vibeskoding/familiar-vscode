'use strict';
// A popover that fills or changes while it is open keeps still under the pointer (panel.js `steady`), with real mouse events in the real page: facts that
// arrive between the press and the release never lose the click, rows that come or go wait until the pointer leaves, a change that moves no row shows at
// once, and the highlighted row stays the same row. The menu of a tab opened a moment ago gets its rows and commands late, so each kind is driven that way.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const menu = require('../../src/core/composer-menu');
const { composerSession } = require('../support/composer-session');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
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

const EVENTS = new Set(Object.values(menu.ROWS).flat().map((r) => r.action.event).filter(Boolean));
const CAPS = { ultracode: true, fallback: true, effort: true, fast: { listed: true, available: true } };
const menuOf = (facts = {}) => ({ type: 'composer.menu', sections: menu.build({ handled: EVENTS, facts: { live: true, model: 'Opus', effort: 'high', ...facts } }), version: 'v1' });
const COMMANDS = { type: 'composer.commands', names: ['compact', 'famspike-ping'] };
const sessionOf = (extra) => ({ type: 'composer.session', ...composerSession({ model: 'Opus', effort: 'high', efforts: ['low', 'medium', 'high'], ...extra }) });

async function withPage(run, { height = 700 } = {}) {
  const page = await browser.openPage(chrome, server, { width: 600, height });
  page.posted = [];
  page.onMessage = (message) => page.posted.push(message);
  try {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await browser.load(page);
    await page.waitFor("window.familiarComposer && document.getElementById('cmp-text')", { what: 'the composer' });
    await page.post(sessionOf());
    await page.post(menuOf());
    await page.frames();
    await run(page);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
}

const tell = async (page, message) => {
  await page.post(message);
  await page.frames();
};
const press = async (page, selector) => {
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
  await page.frames();
};
const mouse = (page, type, at, buttons = 0) => page.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
const middle = (page, selector) => page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 }; })()`);

/** The pointer moves onto the element, scrolled into view; resolves where it is. */
async function aim(page, selector) {
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'nearest' }), true`);
  await page.frames();
  const at = await middle(page, selector);
  await mouse(page, 'mouseMoved', at);
  await page.frames();
  return at;
}
const release = async (page, at) => {
  await mouse(page, 'mouseReleased', at);
  await page.frames();
};
const has = (page, selector) => page.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
const posted = (page, type) => page.posted.filter((m) => m.type === type);
const AWAY = { x: 5, y: 60 };

for (const [name, late] of [['the command list', COMMANDS], ['new rows', menuOf({ caps: CAPS })]]) {
  test(`the / menu: ${name} arriving between the press and the release does not lose the click`, { skip }, () => withPage(async (page) => {
    await press(page, '#cmp-cmds');
    const at = await aim(page, '#cmp-opt-usage');
    await mouse(page, 'mousePressed', at, 1);
    await tell(page, late);
    await release(page, at);
    assert.deepEqual(posted(page, 'composer.command').map((m) => m.id), ['usage']);
  }));
}

test('the / menu: rows that come wait for the pointer on the menu, which clicks what it points at, and show once it leaves', { skip }, () => withPage(async (page) => {
  await press(page, '#cmp-cmds');
  const at = await aim(page, '#cmp-opt-usage');
  await tell(page, menuOf({ caps: CAPS }));
  assert.deepEqual(await middle(page, '#cmp-opt-usage'), at, 'the row is where it was');
  assert.equal(await has(page, '#cmp-opt-fast'), false);
  await mouse(page, 'mouseMoved', AWAY);
  await page.frames();
  assert.equal(await has(page, '#cmp-opt-fast'), true, 'the new row shows once the pointer left');
}));

test('the / menu: without the pointer on it new rows show at once, and with it a value that moves no row does too', { skip }, () => withPage(async (page) => {
  await press(page, '#cmp-cmds');
  await tell(page, menuOf({ caps: CAPS }));
  assert.equal(await has(page, '#cmp-opt-fast'), true);
  const at = await aim(page, '#cmp-opt-usage');
  await tell(page, menuOf({ caps: CAPS, model: 'Sonnet' }));
  assert.equal(await page.evaluate("document.querySelector('#cmp-opt-model .cmp-row-value').textContent"), 'Sonnet');
  assert.deepEqual(await middle(page, '#cmp-opt-usage'), at);
}));

test('the / menu: the row the keys highlighted stays highlighted when rows come above it', { skip }, () => withPage(async (page) => {
  await press(page, '#cmp-cmds');
  await page.evaluate("document.querySelector('.cmp-filter').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })), true");
  const highlighted = () => page.evaluate("document.querySelector('#cmp-pop [aria-selected=true]').id");
  const before = await highlighted();
  await tell(page, menuOf({ caps: CAPS }));
  assert.equal(await has(page, '#cmp-opt-fast'), true);
  assert.equal(await highlighted(), before);
}));

test('the / menu typed in the box: the command list arriving leaves it scrolled where the wheel put it', { skip }, () => withPage(async (page) => {
  await page.evaluate("document.getElementById('cmp-text').focus(), true");
  await page.send('Input.insertText', { text: '/' });
  await page.frames();
  await page.evaluate("document.querySelector('.cmp-list').scrollTop = 200, true");
  await tell(page, COMMANDS);
  assert.equal(await has(page, '#cmp-opt-cmd-compact'), true);
  assert.equal(await page.evaluate("document.querySelector('.cmp-list').scrollTop"), 200);
}));

test('the mode menu: a session update between the press and the release does not lose the click', { skip }, () => withPage(async (page) => {
  const modes = { mode: 'default', modes: ['default', 'acceptEdits', 'plan'], modeNext: 'acceptEdits', modeAny: true };
  await tell(page, sessionOf(modes));
  await press(page, '#cmp-mode');
  const at = await aim(page, '#cmp-opt-mode-plan');
  await mouse(page, 'mousePressed', at, 1);
  await tell(page, sessionOf({ ...modes, agents: 1 }));
  await release(page, at);
  assert.deepEqual(posted(page, 'composer.mode').map((m) => m.mode), ['plan']);
}));

test('the @ list: files found later wait for the pointer on the list; the answer to newly typed words does not', { skip }, () => withPage(async (page) => {
  const file = (name) => ({ path: `src/${name}`, dir: false, name, hint: 'src' });
  const names = () => page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-row-label')].map((n) => n.textContent)");
  const answer = (items, pending) => tell(page, { type: 'composer.mentions', seq: posted(page, 'composer.mention').at(-1).seq, items, pending });
  await page.evaluate("document.getElementById('cmp-text').focus(), true");
  await page.send('Input.insertText', { text: '@' });
  await page.frames();
  await answer([file('b.js')], true);
  const at = await aim(page, '#cmp-pop .cmp-row');
  await answer([file('a.js'), file('b.js')], false);
  assert.deepEqual(await names(), ['b.js']);
  await page.send('Input.insertText', { text: 'c' });
  await page.frames();
  await answer([file('c.js')], false);
  assert.deepEqual(await names(), ['c.js']);
  await mouse(page, 'mousePressed', at, 1);
  await release(page, at);
  assert.equal(await page.evaluate("document.getElementById('cmp-text').value"), '@src/c.js ');
}));

const messageRow = (i, n) => ({ n, i, role: 'you', label: `Message ${i}`, time: '10:00', tip: '', pics: 0, marks: [] });
const historyOf = (ids, extra = {}) => ({ type: 'history', query: '', state: 'ready', mode: 'recent', more: false, rows: ids.map(messageRow), ...extra });
const historyRows = (page) => page.evaluate("[...document.querySelectorAll('.history-option')].map((n) => Number(n.dataset.i))");

test('History: a new message on top waits for the pointer, older ones added below do not, and the click opens the row pointed at', { skip }, () => withPage(async (page) => {
  await press(page, '#history');
  await tell(page, historyOf([3, 2]));
  const at = await aim(page, '.history-option[data-i="2"]');
  await tell(page, historyOf([3, 2, 1]));
  assert.deepEqual(await historyRows(page), [3, 2, 1]);
  await tell(page, historyOf([4, 3, 2, 1]));
  assert.deepEqual(await historyRows(page), [3, 2, 1]);
  await mouse(page, 'mouseMoved', { x: 5, y: 600 });
  await page.frames();
  assert.deepEqual(await historyRows(page), [4, 3, 2, 1]);
  await aim(page, '.history-option[data-i="3"]');
  await mouse(page, 'mousePressed', at, 1);
  await tell(page, historyOf([5, 4, 3, 2, 1]));
  await release(page, at);
  assert.deepEqual(posted(page, 'history.choose').map((m) => m.i), [3]);
}));

test('Approvals: an update between the press and the release does not lose the click on its button', { skip }, () => withPage(async (page) => {
  const state = { type: 'card.approvals', state: 'off', route: 'terminalsOff', keys: true };
  await tell(page, state);
  await press(page, '#approvals');
  const at = await aim(page, '.appr-actions .crd-btn');
  await mouse(page, 'mousePressed', at, 1);
  await tell(page, state);
  await release(page, at);
  assert.equal(posted(page, 'approvals.turnOn').length, 1);
}));

test('Approvals: an update waits for the pointer on the popup, whose button stays where it is, and shows once it leaves', { skip }, () => withPage(async (page) => {
  const state = (route) => ({ type: 'card.approvals', state: 'off', route, keys: true });
  const lines = () => page.evaluate("document.getElementById('approvals-text').textContent");
  await tell(page, state('terminalsOff'));
  await press(page, '#approvals');
  const before = await lines();
  await aim(page, '.appr-actions .crd-btn');
  await tell(page, state('bypass'));
  assert.equal(await lines(), before);
  await mouse(page, 'mouseMoved', { x: 5, y: 600 });
  await page.frames();
  assert.notEqual(await lines(), before);
}));

test('a finger: rows arriving during the touch do not lose the tap', { skip }, () => withPage(async (page) => {
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await press(page, '#cmp-cmds');
  await page.evaluate("document.querySelector('#cmp-opt-usage').scrollIntoView({ block: 'nearest' }), true");
  const at = await middle(page, '#cmp-opt-usage');
  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await tell(page, menuOf({ caps: CAPS }));
  assert.equal(await has(page, '#cmp-opt-fast'), false);
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitFor("document.getElementById('cmp-pop').hidden", { what: 'the tap to run its row' });
  assert.deepEqual(posted(page, 'composer.command').map((m) => m.id), ['usage']);
}));

const pressKey = async (page, key, virtual) => {
  for (const type of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: virtual });
  await page.frames();
};

test('a key while rows wait shows them although the mouse still rests on the menu, and moves from the row it saw', { skip }, () => withPage(async (page) => {
  await press(page, '#cmp-cmds');
  await aim(page, '#cmp-opt-usage');
  await tell(page, menuOf({ caps: CAPS }));
  assert.equal(await has(page, '#cmp-opt-fast'), false);
  await pressKey(page, 'ArrowUp', 38);
  await page.waitFor("document.querySelector('#cmp-opt-fast')", { what: 'the rows that waited' });
  assert.equal(await page.evaluate("document.querySelector('#cmp-pop [aria-selected=true]').id"), 'cmp-opt-report');
}));

test('a key while the button is down does not draw under the press', { skip }, () => withPage(async (page) => {
  await press(page, '#cmp-cmds');
  const at = await aim(page, '#cmp-opt-usage');
  await mouse(page, 'mousePressed', at, 1);
  await tell(page, menuOf({ caps: CAPS }));
  await pressKey(page, 'Shift', 16);
  assert.equal(await has(page, '#cmp-opt-fast'), false);
  await release(page, at);
  assert.deepEqual(posted(page, 'composer.command').map((m) => m.id), ['usage']);
}));

test('a menu closed while rows wait stays closed, and opens again with them', { skip }, () => withPage(async (page) => {
  await press(page, '#cmp-cmds');
  await aim(page, '#cmp-opt-usage');
  await tell(page, menuOf({ caps: CAPS }));
  await pressKey(page, 'Escape', 27);
  await mouse(page, 'mouseMoved', AWAY);
  await page.frames();
  assert.equal(await page.evaluate("document.getElementById('cmp-pop').hidden && !document.querySelector('#cmp-pop .cmp-row')"), true);
  await press(page, '#cmp-cmds');
  assert.equal(await has(page, '#cmp-opt-fast'), true);
}));
