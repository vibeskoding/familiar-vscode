'use strict';
// Error and recovery rows in a real browser: the waiting strip above the composer (FC-SND-10, LC-245, G-12: one muted 12 px line, a 12 glyph 6
// before the text, the terminal step as a link, never the danger colour), and the muted "Interrupted" row for a stop marker.
const test = require('node:test');
const { composerSession } = require('../support/composer-session');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { MAX_PARSED_PROMPT_BYTES } = require('../../src/core/transcript-session');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let plain;
let withComposer;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  plain = await browser.startServer();
  withComposer = await browser.startServer({ composer: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (plain) await plain.close();
  if (withComposer) await withComposer.close();
  cleanup();
});

const COLOURS = { '--vscode-descriptionForeground': '#9d9d9d', '--vscode-errorForeground': '#f85149', '--vscode-foreground': '#cccccc', '--vscode-font-family': 'sans-serif', '--vscode-font-size': '13px' };
/** The colour the muted token resolves to on this page (the FIXED table decides it, not the theme variable). */
const muted = (page) => page.evaluate("(() => { const p = document.createElement('span'); p.style.color = 'var(--familiar-muted)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; })()");
const paint = (page) => page.evaluate(`Object.entries(${JSON.stringify(COLOURS)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);

test('the waiting strip is muted, 12 px, 12 glyph, with the terminal step; a plain error note keeps the danger colour', { skip }, async () => {
  const page = await browser.openPage(chrome, withComposer, { width: 600, height: 300, theme: 'vscode-dark' });
  const posted = [];
  page.onMessage = (msg) => posted.push(msg.type);
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-box') && window.familiarComposerLogic", { what: 'the composer' });
  await paint(page);
  try {
    await page.post({ type: 'composer.notice', text: 'Answer the request first', tone: 'wait', action: 'terminal' });
    await page.frames();
    const m = JSON.parse(await page.evaluate(`JSON.stringify((() => {
      const n = document.getElementById('cmp-notice');
      const s = getComputedStyle(n);
      const icon = n.querySelector('.icon').getBoundingClientRect();
      return { hidden: n.hidden, size: s.fontSize, color: s.color, glyph: [icon.width, icon.height], action: n.querySelector('.link-button').textContent,
        gap: document.getElementById('cmp-box').getBoundingClientRect().top - n.getBoundingClientRect().bottom, text: n.querySelector('.cmp-notice-text').textContent };
    })())`));
    assert.equal(m.hidden, false);
    assert.equal(m.size, '12px');
    assert.equal(m.color, await muted(page), 'muted, not the danger colour');
    assert.deepEqual(m.glyph, [12, 12]);
    assert.equal(m.gap, 6);
    assert.equal(m.action, 'Open terminal');
    assert.match(m.text, /Answer the request first/);
    await page.evaluate("document.querySelector('#cmp-notice .link-button').click(), true");
    await page.frames();
    assert.ok(posted.includes('composer.terminal'), 'the link asks the host for the terminal');
    await page.post({ type: 'composer.notice', text: 'The message could not be sent', tone: 'error' });
    await page.frames();
    assert.equal(await page.evaluate("getComputedStyle(document.getElementById('cmp-notice')).color"), 'rgb(248, 81, 73)');
    assert.equal(await page.evaluate("document.querySelectorAll('#cmp-notice .link-button').length"), 0, 'no stale action');
  } finally {
    await page.close();
  }
});

test('a stop marker draws a muted Interrupted row, not a prompt bubble', { skip }, async () => {
  const t = new Transcript();
  t.user('Run the build');
  t.text('Running it now.');
  t.user('[Request interrupted by user]');
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, plain, { width: 600, height: 500, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the items' });
  await paint(page);
  try {
    await page.frames();
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.tx-item.note.interrupted .note-text')].map((e) => e.textContent)"), ['Interrupted']);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.tx-item.user .bubble-text')].map((e) => e.textContent)"), ['Run the build']);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.tx-item.note.interrupted .glyph')).color"), await muted(page), 'muted, not the error colour');
  } finally {
    await page.close();
  }
});

test('every note row kind (error, interrupted, large, unsupported) draws with its glyph and no page error (the note glyph comes from glyph.js)', { skip }, async () => {
  const t = new Transcript();
  t.user('Run the build');
  t.raw({ type: 'assistant', isApiErrorMessage: true, error: 'invalid_request', message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'Prompt is too long' }] } });
  t.user('[Request interrupted by user]');
  t.raw({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'brand-new-block' }] } });
  t.text('x'.repeat(MAX_PARSED_PROMPT_BYTES));
  t.text('after the notes');
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, plain, { width: 600, height: 900, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  try {
    await page.waitFor("['error', 'interrupted', 'large', 'unsupported'].every((k) => document.querySelector(`.tx-item.note.${k}`))", { what: 'the four note rows', ms: 15000 });
    const kinds = await page.evaluate("['error', 'interrupted', 'large', 'unsupported'].map((k) => { const n = document.querySelector(`.tx-item.note.${k}`); const g = n.querySelector(':scope > .glyph'); return [k, Boolean(g && g.querySelector('svg')), g && (g.getAttribute('role') || g.getAttribute('aria-hidden')), n.querySelector('.note-text').textContent.length > 0]; })");
    // The error row names its glyph for a screen reader (role img); the others hide theirs.
    assert.deepEqual(kinds, [['error', true, 'img', true], ['interrupted', true, 'true', true], ['large', true, 'true', true], ['unsupported', true, 'true', true]]);
    assert.deepEqual(await page.evaluate('window.__errors'), [], 'no page error');
  } finally {
    await page.close();
  }
});

for (const width of [320, 400, 600, 900]) {
  test(`the waiting strip at ${width} px: its box is 6 above the composer and as high as its 12 px line, so its text reads 6 to 8 above it (LC-245)`, { skip }, async () => {
    const page = await browser.openPage(chrome, withComposer, { width, height: 400, theme: 'vscode-dark' });
    page.onMessage = () => undefined;
    await browser.load(page);
    await page.waitFor("document.getElementById('cmp-box') && window.familiarComposerLogic", { what: 'the composer' });
    await paint(page);
    try {
      await page.post({ type: 'composer.session', live: true, working: false, readOnly: false, holder: null, mode: 'default', modes: ['default', 'plan'], modePending: false, modeNext: 'plan', model: 'claude-opus-5-5', effort: 'medium', tokens: null, agents: 0, clock: { visible: false, state: 'hidden', minutes: null }, drift: false, version: '2.0.0', agentVersion: '2.1.353', testedVersion: '2.1.353', waiting: true });
      await page.frames();
      const m = JSON.parse(await page.evaluate(`JSON.stringify((() => {
        const n = document.getElementById('cmp-notice');
        const box = document.getElementById('cmp-box').getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(n.querySelector('.cmp-notice-text'));
        const link = n.querySelector('.link-button').getBoundingClientRect();
        return { hidden: n.hidden, tone: n.dataset.tone, gap: box.top - n.getBoundingClientRect().bottom, height: n.getBoundingClientRect().height, textGap: box.top - range.getBoundingClientRect().bottom, link: link.height, wide: n.scrollWidth <= n.clientWidth };
      })())`));
      assert.equal(m.hidden, false);
      assert.equal(m.tone, 'wait');
      assert.equal(m.gap, 6, 'the strip box is 6 above the composer box');
      assert.equal(m.height, 16, 'one 16 px line: the link must not make the row taller');
      assert.ok(m.textGap >= 6 && m.textGap <= 8, `the text bottom is ${m.textGap} above the box`);
      assert.ok(m.link >= 24, 'the link keeps its 24 px target');
      assert.equal(m.wide, true, 'no sideways overflow');
    } finally {
      await page.close();
    }
  });
}

test('the lines about the login: a copy that stays until it is answered or closed, and Retry until it is used; at 320 px', { skip }, async () => {
  const page = await browser.openPage(chrome, withComposer, { width: 320, height: 300, theme: 'vscode-dark' });
  const posted = [];
  page.onMessage = (msg) => posted.push(msg.type === 'menu.run' ? `${msg.type} ${msg.item}` : msg.type);
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-box') && window.familiarComposerLogic", { what: 'the composer' });
  const note = async (text, tone, action) => {
    await page.post({ type: 'composer.notice', text, tone, ...(action ? { action } : {}) });
    await page.frames();
  };
  const session = async (waiting) => {
    await page.post({ type: 'composer.session', ...composerSession({ waiting }) });
    await page.frames();
  };
  const shown = () => page.evaluate("document.getElementById('cmp-notice').hidden ? '' : (document.querySelector('#cmp-notice .cmp-notice-text') || document.getElementById('cmp-notice')).textContent");
  const press = async (selector) => {
    assert.ok(await page.evaluate(`document.querySelector('#cmp-notice ${selector}').getBoundingClientRect().right <= innerWidth`), `${selector} is in view`);
    await page.evaluate(`document.querySelector('#cmp-notice ${selector}').click(), true`);
    await page.frames();
  };
  const line = 'This session still uses the old login';
  try {
    await note(line, 'info', 'fork');
    assert.equal(await page.evaluate("document.querySelector('#cmp-notice .link-button').textContent"), 'Continue in a copy');
    await note('Something else', 'error');
    assert.equal(await shown(), 'Something else');
    await note('', 'info');
    assert.equal(await shown(), line, 'back after the other note went');
    await session(true);
    assert.notEqual(await shown(), line, 'the reason the session waits stays in front');
    await session(false);
    assert.equal(await shown(), line, 'back when it waits no more');
    await press('.cmp-btn[aria-label="Close"]');
    await note('', 'info');
    assert.deepEqual([await shown(), posted.filter((type) => type === 'login.seen').length], ['', 1], 'closed, it stays away');

    await note(line, 'info', 'fork');
    await press('.link-button');
    assert.deepEqual(posted.filter((type) => type === 'menu.run fork' || type === 'login.seen'), ['login.seen', 'menu.run fork', 'login.seen']);
    assert.equal(await shown(), '', 'answered');

    await note(line, 'info', 'fork');
    await note('', 'info', 'fork');
    assert.equal(await shown(), '', 'the host takes it away');
    await note(line, 'info', 'fork');
    await page.post({ type: 'init', state: { sessionId: '00000000-0000-4000-8000-000000000002', title: 'Another' } });
    await page.frames();
    assert.notEqual(await shown(), line, 'another session starts without it');

    await note('The login changed', 'info', 'retry');
    assert.equal(await page.evaluate("document.querySelectorAll('#cmp-notice button').length"), 1);
    await press('.link-button');
    assert.deepEqual([posted.includes('login.retry'), await shown()], [true, '']);
  } finally {
    await page.close();
  }
});

test('a turn refused for the login has Sign in on its row; another API error does not', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.raw({ type: 'assistant', isApiErrorMessage: true, error: 'invalid_request', message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'API Error: 400' }] } });
  t.user('again');
  t.raw({ type: 'assistant', isApiErrorMessage: true, error: 'authentication_failed', message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in. Please run /login' }] } });
  const file = path.join(tempDir('test-sign-in-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const page = await browser.openPage(chrome, plain, { width: 320, height: 500, theme: 'vscode-dark' });
  const posted = [];
  const host = new StandIn({ file }).attach(page);
  page.onMessage = (msg) => { posted.push(msg.type); host(msg); };
  await browser.load(page);
  try {
    await page.waitFor("document.querySelector('[data-act=\"sign-in\"]')", { what: 'the button' });
    assert.equal(await page.evaluate("document.querySelectorAll('[data-act=\"sign-in\"]').length"), 1);
    assert.equal(await page.evaluate("document.querySelector('[data-act=\"sign-in\"]').textContent"), 'Sign in');
    await page.evaluate("document.querySelector('[data-act=\"sign-in\"]').click(), true");
    await page.frames();
    assert.ok(posted.includes('login.signIn'), JSON.stringify(posted));
  } finally {
    await page.close();
  }
});
