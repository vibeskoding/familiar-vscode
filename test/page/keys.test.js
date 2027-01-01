'use strict';
// Keyboard rules of the composer page in a real browser (FC-SND-05, FC-MNU-05, FC-CMP): Enter and Shift+Enter, Ctrl or Cmd+K for the Command menu,
// Escape closing the top overlay first and stopping the turn once, Shift+Tab stepping the mode, and the keybinding messages from the host.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const { composerSession } = require('../support/composer-session');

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
});

const SESSION = (extra = {}) => ({ type: 'composer.session', ...composerSession(extra) });

async function open(session) {
  const page = await browser.openPage(chrome, server, { width: 700, height: 500, theme: 'vscode-dark' });
  page.sent = [];
  page.onMessage = (message) => page.sent.push(message);
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-box') && window.familiarComposerLogic", { what: 'the composer' });
  await page.post(SESSION(session));
  await page.frames();
  page.sent.length = 0;
  return page;
}

/** Dispatch a keydown on `target` (a selector, or `body`) with the given init; the page's own listeners run as for a real key. */
const press = (page, target, init) => page.evaluate(`(() => {
  const node = ${JSON.stringify(target)} === 'body' ? document.body : document.querySelector(${JSON.stringify(target)});
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...${JSON.stringify(init)} });
  node.dispatchEvent(event);
  return event.defaultPrevented;
})()`);
const popOpen = (page) => page.evaluate("!document.getElementById('cmp-pop').hidden");
const types = (page) => page.sent.map((m) => m.type);
/** Opening the Command menu asks the host for the current command list (G-06, slash-menu.test.js), and nothing else; the record is then cleared. */
function menuAsked(page) {
  assert.deepEqual(types(page), ['composer.commandsWanted'], 'opening the menu only asks for the command list');
  page.sent.length = 0;
}

test('Ctrl+K and Cmd+K open the Command menu from the box and from the page, and toggle it shut; other chords do not', { skip }, async () => {
  const page = await open();
  try {
    assert.equal(await press(page, '#cmp-text', { key: 'k', ctrlKey: true }), true);
    assert.equal(await popOpen(page), true);
    assert.equal(await page.evaluate("document.getElementById('cmp-pop').dataset.kind"), 'wide');
    assert.equal(await page.evaluate("document.activeElement.classList.contains('cmp-filter')"), true);
    await press(page, '.cmp-filter', { key: 'k', ctrlKey: true });
    assert.equal(await popOpen(page), false);
    await press(page, 'body', { key: 'K', metaKey: true });
    assert.equal(await popOpen(page), true);
    await press(page, '.cmp-filter', { key: 'Escape' });
    assert.equal(await popOpen(page), false);
    assert.equal(await page.evaluate("document.activeElement.id"), 'cmp-text');
    for (const init of [{ key: 'k' }, { key: 'k', ctrlKey: true, shiftKey: true }, { key: 'k', altKey: true }, { key: 'k', ctrlKey: true, metaKey: true }]) {
      assert.equal(await press(page, '#cmp-text', init), false, JSON.stringify(init));
      assert.equal(await popOpen(page), false);
    }
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

test('Esc while working stops once from the page and from the box; a held key and one idle press send nothing; a turn this tab cannot stop is said', { skip }, async () => {
  const page = await open({ working: true });
  try {
    await press(page, 'body', { key: 'Escape' });
    await press(page, '#cmp-text', { key: 'Escape' });
    assert.deepEqual(types(page).filter((x) => x === 'composer.stop'), ['composer.stop', 'composer.stop']);
    page.sent.length = 0;
    await press(page, 'body', { key: 'Escape', repeat: true });
    await press(page, '#cmp-text', { key: 'Escape', repeat: true });
    await press(page, 'body', { key: 'Escape', isComposing: true });
    assert.deepEqual(types(page), []);
    await page.post(SESSION({ working: false }));
    await page.frames();
    await press(page, 'body', { key: 'Escape' });
    await press(page, 'body', { key: 'a' });
    await press(page, '#cmp-text', { key: 'Escape' });
    assert.deepEqual(types(page), [], 'one idle press sends nothing (two in a row are the rewind pair, tested below)');
    await press(page, 'body', { key: 'a' });
    await page.post(SESSION({ working: true, readOnly: true }));
    await page.frames();
    await press(page, 'body', { key: 'Escape' });
    await press(page, '#cmp-text', { key: 'Escape' });
    assert.deepEqual(types(page), [], 'a turn this panel cannot stop is not written to');
    assert.match(await page.evaluate("document.getElementById('cmp-notice').hidden ? '' : document.getElementById('cmp-notice').textContent"), /cannot be stopped from here/, 'and the page says so');
  } finally {
    await page.close();
  }
});

test('Esc closes the top overlay first: an open popover, then nothing else; a dialog or an approval card keeps the key to itself', { skip }, async () => {
  const page = await open({ working: true });
  try {
    await press(page, '#cmp-text', { key: 'k', ctrlKey: true });
    menuAsked(page);
    await press(page, 'body', { key: 'Escape' });
    assert.equal(await popOpen(page), false);
    assert.deepEqual(types(page), [], 'the first Esc only closed the menu');
    await press(page, 'body', { key: 'Escape' });
    assert.deepEqual(types(page), ['composer.stop'], 'the second Esc stops the turn');
    page.sent.length = 0;
    await page.evaluate("(() => { const d = document.createElement('div'); d.setAttribute('role', 'dialog'); d.id = 'probe-dialog'; d.innerHTML = '<input id=\"probe-field\">'; document.body.append(d); const c = document.createElement('article'); c.className = 'crd-card'; c.innerHTML = '<button id=\"probe-card\">x</button>'; document.body.append(c); return true; })()");
    await press(page, '#probe-field', { key: 'Escape' });
    await press(page, '#probe-card', { key: 'Escape' });
    assert.deepEqual(types(page), []);
  } finally {
    await page.close();
  }
});

const typeIn = (page, value) => page.evaluate(`(() => { const t = document.getElementById('cmp-text'); t.focus(); t.value = ${JSON.stringify(value)}; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const boxValue = (page) => page.evaluate("document.getElementById('cmp-text').value");
const rewinds = (page) => page.sent.filter((m) => m.type === 'command.run' && m.name === 'rewind').length;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('idle, empty box: Esc twice within 0.8 s opens /rewind, from the box and from the page; once, far apart, held, composing or with a key between does not', { skip }, async () => {
  const page = await open();
  try {
    await press(page, '#cmp-text', { key: 'Escape' });
    assert.equal(rewinds(page), 0, 'one press only arms');
    await press(page, '#cmp-text', { key: 'Escape' });
    assert.equal(rewinds(page), 1);
    assert.deepEqual(types(page), ['command.run'], 'nothing is written to the session');
    page.sent.length = 0;
    await press(page, 'body', { key: 'Escape' });
    await press(page, 'body', { key: 'Escape' });
    assert.equal(rewinds(page), 1, 'from the page too');
    page.sent.length = 0;
    await press(page, 'body', { key: 'Escape' });
    await press(page, 'body', { key: 'Escape', repeat: true });
    await press(page, 'body', { key: 'Escape', repeat: true });
    assert.equal(rewinds(page), 0, 'a held key is one press');
    await wait(900);
    await press(page, 'body', { key: 'Escape' });
    assert.equal(rewinds(page), 0, 'two presses 0.9 s apart are two first presses');
    await press(page, 'body', { key: 'a' });
    await press(page, 'body', { key: 'Escape' });
    assert.equal(rewinds(page), 0, 'another key between ends the armed press');
    await press(page, 'body', { key: 'Escape', isComposing: true });
    assert.equal(rewinds(page), 0, 'an input method composing is ignored');
    await press(page, 'body', { key: 'Escape' });
    assert.equal(rewinds(page), 1, 'the press after the composing one is the second of the pair');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

test('idle with a draft: Esc twice clears the box as the CLI does; Up and Ctrl+Z-style undo bring it back; Shell state leaves first', { skip }, async () => {
  const page = await open();
  try {
    await typeIn(page, 'half a thought');
    await press(page, '#cmp-text', { key: 'Escape' });
    assert.equal(await boxValue(page), 'half a thought', 'one press keeps the draft');
    await press(page, '#cmp-text', { key: 'Escape' });
    assert.equal(await boxValue(page), '');
    assert.equal(rewinds(page), 0, 'a draft is cleared, rewind does not open');
    assert.equal(await press(page, '#cmp-text', { key: 'ArrowUp' }), true);
    assert.equal(await boxValue(page), 'half a thought', 'Up brings the cleared draft back');
    await typeIn(page, '!ls');
    await press(page, '#cmp-text', { key: 'Escape' });
    assert.equal(await boxValue(page), 'ls', 'the first Esc leaves Shell state');
    await press(page, '#cmp-text', { key: 'Escape' });
    assert.equal(await boxValue(page), 'ls', 'leaving Shell state does not arm the pair');
    assert.deepEqual(types(page).filter((x) => x === 'composer.stop'), []);
  } finally {
    await page.close();
  }
});

test('the Esc of VS Code\'s keybinding (composer.escape) is one press: it stops a running turn, arms and opens rewind when idle, and is ignored right after the page saw the same Esc', { skip }, async () => {
  const page = await open({ working: true });
  try {
    await page.post({ type: 'composer.escape' });
    await page.frames();
    assert.deepEqual(types(page), ['composer.stop']);
    page.sent.length = 0;
    await press(page, 'body', { key: 'Escape' });
    await page.post({ type: 'composer.escape' });
    await page.frames();
    assert.deepEqual(types(page), ['composer.stop'], 'the forwarded copy of a press the page handled is not a second press');
    page.sent.length = 0;
    await page.post(SESSION({ working: false }));
    await page.frames();
    await wait(600);
    await page.post({ type: 'composer.escape' });
    await page.post({ type: 'composer.escape' });
    await page.frames();
    assert.equal(rewinds(page), 1);
    assert.equal(await page.evaluate("document.getElementById('cmp-stop').title"), 'Stop (Esc)', 'the Stop button says its key');
  } finally {
    await page.close();
  }
});

test('a modal dialog owns Esc even with the focus on the page body: the turn is not stopped behind it', { skip }, async () => {
  const page = await open({ working: true });
  try {
    await page.evaluate("(() => { const d = document.createElement('div'); d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.style.cssText = 'width:10px;height:10px'; d.id = 'probe-modal'; document.body.append(d); return true; })()");
    await press(page, 'body', { key: 'Escape' });
    assert.deepEqual(types(page), []);
    await page.evaluate("(() => { document.getElementById('probe-modal').hidden = true; return true; })()");
    await press(page, 'body', { key: 'Escape' });
    assert.deepEqual(types(page), ['composer.stop'], 'a hidden dialog holds nothing');
  } finally {
    await page.close();
  }
});

test('Enter sends, Shift+Enter and an input method composing do not; Shift+Tab steps the mode once and keeps focus', { skip }, async () => {
  const page = await open();
  try {
    await page.evaluate("(() => { const t = document.getElementById('cmp-text'); t.value = 'hello'; t.dispatchEvent(new Event('input', { bubbles: true })); t.focus(); return true; })()");
    assert.equal(await press(page, '#cmp-text', { key: 'Enter', shiftKey: true }), false);
    assert.equal(await press(page, '#cmp-text', { key: 'Enter', isComposing: true }), false);
    assert.deepEqual(types(page), []);
    assert.equal(await press(page, '#cmp-text', { key: 'Tab', shiftKey: true }), true);
    assert.deepEqual(page.sent.map((m) => [m.type, m.mode]), [['composer.mode', 'plan']]);
    page.sent.length = 0;
    await press(page, '#cmp-text', { key: 'Enter' });
    assert.deepEqual(types(page), ['composer.send']);
    assert.equal(page.sent[0].text, 'hello');
    assert.equal(await page.evaluate("document.getElementById('cmp-text').value"), '');
    await page.post(SESSION({ modeNext: null }));
    await page.frames();
    page.sent.length = 0;
    assert.equal(await press(page, '#cmp-text', { key: 'Tab', shiftKey: true }), false, 'with no step possible Shift+Tab keeps its focus job');
    assert.deepEqual(types(page), []);
  } finally {
    await page.close();
  }
});

test('the host asks the page to toggle History and the page answers by opening and closing the popover', { skip }, async () => {
  const page = await open();
  try {
    await page.post({ type: 'history.toggle' });
    await page.frames();
    assert.equal(await page.evaluate("!document.getElementById('history-pop').hidden"), true);
    assert.equal(await page.evaluate("document.activeElement.id"), 'history-search');
    await page.post({ type: 'history.toggle' });
    await page.frames();
    assert.equal(await page.evaluate("document.getElementById('history-pop').hidden"), true);
  } finally {
    await page.close();
  }
});

test('Ctrl+F and Cmd+F, and any rebinding, reach VS Code from the box, the page and the History field: the page neither handles nor stops them', { skip }, async () => {
  const page = await open();
  try {
    // VS Code's webview forwards a keydown from a listener on the window, so a key stopped before the window never reaches a keybinding.
    await page.evaluate("window.__reached = 0, window.addEventListener('keydown', () => { window.__reached += 1; }), true");
    const chords = [{ key: 'f', ctrlKey: true }, { key: 'f', metaKey: true }, { key: 'h', ctrlKey: true, altKey: true }, { key: 'F3' }];
    for (const target of ['#cmp-text', 'body']) for (const init of chords) assert.equal(await press(page, target, init), false, `${target} ${JSON.stringify(init)}`);
    await page.post({ type: 'history.toggle' });
    await page.frames();
    for (const init of chords) assert.equal(await press(page, '#history-search', init), false, `search ${JSON.stringify(init)}`);
    assert.equal(await page.evaluate('window.__reached'), chords.length * 3);
    assert.equal(await page.evaluate("!document.getElementById('history-pop').hidden"), true, 'the page runs no toggle of its own');
  } finally {
    await page.close();
  }
});

test('History opened from the message box gives the focus back to the box, on a second toggle and on Esc', { skip }, async () => {
  const page = await open();
  try {
    const active = () => page.evaluate('document.activeElement.id');
    const shut = async () => page.evaluate("document.getElementById('history-pop').hidden");
    const toggle = async () => {
      await page.post({ type: 'history.toggle' });
      await page.frames();
    };
    await page.evaluate("document.getElementById('cmp-text').focus(), true");
    await toggle();
    assert.equal(await active(), 'history-search');
    await toggle();
    assert.equal(await shut(), true);
    assert.equal(await active(), 'cmp-text');
    await toggle();
    await press(page, '#history-search', { key: 'Escape' });
    assert.equal(await shut(), true);
    assert.equal(await active(), 'cmp-text');
    await page.evaluate("document.activeElement.blur(), true");
    await toggle();
    await toggle();
    assert.equal(await active(), 'history', 'with nothing focused before, the History button takes it');
  } finally {
    await page.close();
  }
});

test('History opened by its button gives the focus back to the button, whatever had the focus before (FC-HDR-10)', { skip }, async () => {
  const page = await open();
  try {
    const active = () => page.evaluate('document.activeElement.id');
    const click = () => page.evaluate("document.getElementById('history').click(), true");
    // A click that moves no focus itself (assistive technology, a script): the message box still has it when History opens.
    await page.evaluate("document.getElementById('cmp-text').focus(), true");
    await click();
    await press(page, '#history-search', { key: 'Escape' });
    assert.equal(await active(), 'history');
    // Opened by the button and closed by the key: the button still takes the focus.
    await page.evaluate("document.getElementById('cmp-text').focus(), true");
    await click();
    await page.post({ type: 'history.toggle' });
    await page.frames();
    assert.equal(await active(), 'history');
    // Opened by the key and closed by the button: the focus stays on the button the user just used.
    await page.evaluate("document.getElementById('cmp-text').focus(), true");
    await page.post({ type: 'history.toggle' });
    await page.frames();
    await click();
    assert.equal(await active(), 'history');
  } finally {
    await page.close();
  }
});

test('the History toggle does nothing while a modal popup keeps the page', { skip }, async () => {
  const page = await open();
  try {
    // What an open modal does to the rest of the panel (src/webview/modal.js): every other region goes inert.
    await page.evaluate("document.getElementById('header').inert = true, true");
    await page.post({ type: 'history.toggle' });
    await page.frames();
    assert.equal(await page.evaluate("document.getElementById('history-pop').hidden"), true);
    assert.deepEqual(types(page), []);
  } finally {
    await page.close();
  }
});

test('in a popover Space runs the highlighted row when focus is on a row, but types a space in the filter field', { skip }, async () => {
  const page = await open();
  try {
    await page.evaluate("document.getElementById('cmp-mode').click(), true");
    await press(page, '#cmp-pop', { key: 'ArrowDown' });
    await press(page, '#cmp-pop', { key: ' ' });
    assert.deepEqual(page.sent.map((m) => [m.type, m.mode]), [['composer.modeOpen', undefined], ['composer.mode', 'plan']]);
    assert.equal(await popOpen(page), false);
    page.sent.length = 0;
    await press(page, '#cmp-text', { key: 'k', ctrlKey: true });
    menuAsked(page);
    assert.equal(await press(page, '.cmp-filter', { key: ' ' }), false, 'the filter keeps its space');
    assert.deepEqual(types(page), []);
  } finally {
    await page.close();
  }
});
