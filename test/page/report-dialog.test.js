'use strict';
// The Report Issue dialog in a real browser, in the chat panel and in its own tab, at 320 and 600 px: ways in, what it posts,
// keyboard, images with a black box, and the off state. Skipped, with the reason, when no Chrome or Chromium is found.
// Set FAMILIAR_SHOTS=<folder> to also write screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const browser = require('./browser');
const { DARK } = require('./dark-theme');
const { reportHtml } = require('../../src/core/report-html');
const { parseInbound, message } = require('../../src/core/panel-protocol');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const SHOTS = process.env.FAMILIAR_SHOTS;
const THEME = { ...DARK, '--vscode-button-background': '#0078d4', '--vscode-button-foreground': '#ffffff', '--vscode-button-secondaryBackground': '#313131', '--vscode-button-secondaryForeground': '#cccccc', '--vscode-input-background': '#313131', '--vscode-input-foreground': '#cccccc', '--vscode-input-border': '#3c3c3c', '--vscode-editorWarning-foreground': '#cca700' };
const DIAGNOSTICS = 'Familiar: 2.0.0\nVisual Studio Code: 1.151.1\nPanel width: 320 px';
const PROBLEMS = [{ id: 'send.failed|working|', feature: 'composer', cause: 'Send clicked while the session was working', effect: 'The message was not delivered', time: '2026-12-22T10:00:00.000Z', count: 2 }];
let chrome;
let server;
let tabServer;

/** A server for the standalone tab's page, which the panel's test server does not serve. */
function startTabServer() {
  let origin;
  const listener = http.createServer((req, res) => {
    const file = req.url === '/' ? undefined : path.join(browser.REPO, path.normalize(req.url.split('?')[0]));
    if (!file) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(reportHtml({ cspSource: origin, nonce: 'abcdef0123456789abcdef0123456789', protocol: 1, styleUri: `${origin}/media/panel/panel.css`, reportStyleUri: `${origin}/media/panel/panel.css`, scriptUri: `${origin}/dist/webview/report.js` }));
      return;
    }
    res.writeHead(200, { 'content-type': file.endsWith('.css') ? 'text/css' : 'text/javascript' });
    fs.createReadStream(file).on('error', () => res.end()).pipe(res);
  });
  return new Promise((resolve) => listener.listen(0, '127.0.0.1', () => {
    origin = `http://127.0.0.1:${listener.address().port}`;
    resolve({ origin, close: () => new Promise((done) => { listener.closeAllConnections(); listener.close(done); }) });
  }));
}

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer({ composer: true, cards: true });
  tabServer = await startTabServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  if (tabServer) await tabServer.close();
});

const theme = (page) => page.evaluate(`Object.entries(${JSON.stringify(THEME)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
const post = (page, type, payload) => page.post(message(type, payload));
const of = (sent, type) => sent.filter((m) => m.type === type);
const shot = async (page, name) => {
  if (!SHOTS) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
};

async function open(width, { standalone = false, on = true } = {}) {
  const page = await browser.openPage(chrome, standalone ? tabServer : server, { width, height: 800, theme: 'vscode-dark' });
  const sent = [];
  page.onMessage = (m) => sent.push(m);
  page.sent = sent;
  if (standalone) {
    await page.send('Page.navigate', { url: `${tabServer.origin}/` });
    await page.waitFor('document.getElementById("panel")');
    const end = Date.now() + 10000;
    while (!of(sent, 'report.ready').length && Date.now() < end) await page.frames();
  } else await browser.load(page);
  await theme(page);
  if (!standalone) await post(page, 'init', { state: { title: 'A session' }, diff: null, controls: { addDir: 'enabled', newChat: 'enabled' } });
  await post(page, 'report.enabled', { on });
  await page.frames();
  return { page, sent };
}

async function show(page, extra = {}) {
  await post(page, 'report.show', extra);
  await page.waitFor('document.querySelector(".rpt-dialog") && !document.querySelector(".rpt-layer").hidden');
  await post(page, 'report.data', { problems: PROBLEMS, selected: PROBLEMS[0].id, feature: 'composer', diagnostics: DIAGNOSTICS });
  await answerPreview(page);
}

const PREVIEW = '# [Message box and sending] Send clicked while the session was working → The message was not delivered\n\n### Summary\n\n| Item | Value |';

/** Answer the newest preview request, as the host does. */
async function answerPreview(page) {
  const end = Date.now() + 5000;
  const asked = () => of(page.sent, 'report.preview');
  const before = page.answered || 0;
  while (asked().length <= before && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 300));
  page.answered = asked().length;
  await post(page, 'report.preview', { text: PREVIEW, seq: asked()[asked().length - 1].seq });
  await page.frames();
}

const submitState = (page) => page.evaluate("document.querySelector('.rpt-primary').getAttribute('aria-disabled')");
const click = (page, selector) => page.evaluate(`document.querySelector('${selector}').click(), true`);

/** Every posted message passes the host's own check. */
const accepted = (sent) => {
  for (const m of sent.filter((x) => x.type.startsWith('report.'))) assert.equal(parseInbound(m).ok, true, `${m.type}: ${parseInbound(m).reason}`);
};

for (const standalone of [false, true]) {
  for (const width of [320, 600]) {
    const where = standalone ? 'tab' : 'panel';
    test(`${where} at ${width} px: the dialog fits, has the problem preselected and submits with nothing typed`, { skip }, async () => {
      const { page, sent } = await open(width, { standalone });
      try {
        await show(page);
        assert.equal(of(sent, 'report.open')[0].width > 0, true);
        const state = await page.evaluate("(() => { const d = document.querySelector('.rpt-dialog').getBoundingClientRect(); const b = document.querySelector('.rpt-body'); return { left: d.left, right: d.right, bottom: d.bottom, overflowX: b.scrollWidth - b.clientWidth, problem: document.getElementById('rpt-problem').value, feature: document.getElementById('rpt-feature').value, submit: document.querySelector('.rpt-primary').getAttribute('aria-disabled'), label: document.querySelector('.rpt-dialog').getAttribute('aria-labelledby') }; })()");
        assert.ok(state.left >= 0 && state.right <= width && state.bottom <= 800, JSON.stringify(state));
        assert.ok(state.overflowX <= 1, `no sideways scroll: ${state.overflowX}`);
        assert.deepEqual([state.problem, state.feature, state.submit, state.label], [PROBLEMS[0].id, 'composer', 'true', 'rpt-title']);
        await click(page, '.rpt-primary');
        await page.frames();
        assert.equal(of(sent, 'report.submit').length, 0, 'not before the text is confirmed');
        await click(page, '#rpt-confirm');
        assert.equal(await submitState(page), 'false');
        assert.match(await page.evaluate("document.querySelector('.rpt-public').textContent"), /PUBLIC/);
        await shot(page, `${where}-${width}-top`);
        await page.evaluate("document.querySelector('.rpt-body').scrollTop = 1e6, true");
        await page.frames();
        await shot(page, `${where}-${width}-bottom`);
        await page.evaluate("document.querySelector('.rpt-primary').click(), true");
        await page.frames();
        const [submitted] = of(sent, 'report.submit');
        assert.deepEqual([submitted.notes, submitted.images, submitted.include, submitted.diagnostics, submitted.confirmed], ['', [], true, DIAGNOSTICS, true]);
        await post(page, 'report.done', { state: 'opened', files: ['screenshot-1.png'], folder: '~/reports/1' });
        await page.frames();
        assert.match(await page.evaluate("document.querySelector('.rpt-status').textContent"), /Drag these files into the issue: screenshot-1\.png/);
        await shot(page, `${where}-${width}-done`);
        accepted(sent);
        assert.deepEqual(await page.evaluate('window.__errors'), []);
        assert.deepEqual(await page.evaluate('window.__csp'), []);
      } finally {
        await page.close();
      }
    });
  }
}

test('typing takes the confirmation back until the new preview is shown; a late answer to an older request does not count', { skip }, async () => {
  const { page, sent } = await open(600);
  try {
    await show(page);
    await click(page, '#rpt-confirm');
    const old = of(sent, 'report.preview').at(-1).seq;
    await page.evaluate("(() => { const n = document.getElementById('rpt-notes'); n.value = 'more'; n.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.rpt-primary').click(); })()");
    await page.frames();
    assert.equal(of(sent, 'report.submit').length, 0);
    assert.equal(await submitState(page), 'true');
    await post(page, 'report.preview', { text: PREVIEW, seq: old });
    await page.frames();
    assert.equal(await page.evaluate("document.getElementById('rpt-confirm').disabled"), true);
    await answerPreview(page);
    await click(page, '#rpt-confirm');
    await click(page, '.rpt-primary');
    await page.frames();
    assert.equal(of(sent, 'report.submit')[0].notes, 'more');
  } finally {
    await page.close();
  }
});

test('images: added from a file, blacked out by a drag, saved as PNG; a preview is asked for', { skip }, async () => {
  const { page, sent } = await open(600);
  try {
    await show(page);
    await page.evaluate(`(async () => {
      const c = document.createElement('canvas'); c.width = 200; c.height = 100;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 200, 100);
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      const data = new DataTransfer(); data.items.add(new File([blob], 'private-name.png', { type: 'image/png' }));
      document.querySelector('.rpt-dialog').dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    })()`);
    await page.waitFor('document.querySelector(".rpt-canvas")');
    await page.evaluate("document.querySelector('.rpt-canvas').scrollIntoView(), true");
    await page.frames();
    const box = await page.evaluate("(() => { const r = document.querySelector('.rpt-canvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()");
    const mouse = (type, x, y) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    await mouse('mousePressed', box.x + 2, box.y + 2);
    await mouse('mouseMoved', box.x + box.w / 2, box.y + box.h / 2);
    await mouse('mouseReleased', box.x + box.w / 2, box.y + box.h / 2);
    await page.frames();
    const pixels = await page.evaluate("(() => { const g = document.querySelector('.rpt-canvas').getContext('2d'); return [g.getImageData(20, 20, 1, 1).data[0], g.getImageData(180, 80, 1, 1).data[0]]; })()");
    assert.deepEqual(pixels, [0, 255], 'black inside the box, the picture outside');
    assert.equal(await page.evaluate("document.querySelector('.rpt-image .rpt-warning').textContent"), 'Check before attaching.');
    await answerPreview(page);
    await shot(page, 'panel-600-image');
    await click(page, '#rpt-confirm');
    await click(page, '.rpt-primary');
    await page.frames();
    const [submitted] = of(sent, 'report.submit');
    assert.equal(submitted.images.length, 1);
    assert.equal(Buffer.from(submitted.images[0], 'base64').subarray(1, 4).toString(), 'PNG');
    assert.doesNotMatch(JSON.stringify(sent), /private-name/);
    accepted(sent);
  } finally {
    await page.close();
  }
});

test('keyboard and ways in: a Report button and the menu item open it, Tab stays inside, Escape closes and returns focus', { skip }, async () => {
  const { page, sent } = await open(320);
  try {
    await page.evaluate("document.getElementById('session-menu-button').click(), true");
    assert.equal(await page.evaluate("document.querySelector('[data-item=report]').hidden"), false);
    await page.evaluate("document.querySelector('[data-item=report]').click(), true");
    await page.waitFor('!document.querySelector(".rpt-layer").hidden');
    assert.equal(of(sent, 'report.open')[0].feature, 'other');
    assert.equal(of(sent, 'menu.run').length, 0);
    await post(page, 'report.data', { problems: [], selected: '', feature: 'other', diagnostics: DIAGNOSTICS });
    for (let i = 0; i < 20; i += 1) {
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      assert.equal(await page.evaluate("document.querySelector('.rpt-dialog').contains(document.activeElement)"), true, `Tab ${i}`);
    }
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.frames();
    assert.equal(await page.evaluate('document.querySelector(".rpt-layer").hidden'), true);
    await post(page, 'composer.notice', { text: 'Not sent.', tone: 'error' });
    await page.waitFor('document.querySelector(".cmp-notice .report-link, [data-report=composer]")');
    await shot(page, 'panel-320-error-note');
    await page.evaluate("document.querySelector('[data-report=composer]').click(), true");
    await page.frames();
    assert.equal(of(sent, 'report.open')[1].feature, 'composer');
    accepted(sent);
  } finally {
    await page.close();
  }
});

test('off: no menu item, no Report button, the dialog does not open and closes if open; on again live', { skip }, async () => {
  const { page, sent } = await open(600, { on: false });
  try {
    assert.equal(await page.evaluate("document.querySelector('[data-item=report]').hidden"), true);
    await post(page, 'composer.notice', { text: 'Not sent.', tone: 'error' });
    await page.frames();
    assert.equal(await page.evaluate("document.querySelectorAll('.report-link').length"), 0);
    await post(page, 'report.show', {});
    await page.evaluate("window.dispatchEvent(new ErrorEvent('error', { error: new Error('x') })), true");
    await page.frames();
    assert.equal(await page.evaluate('document.querySelector(".rpt-layer")'), null);
    assert.equal(sent.filter((m) => m.type.startsWith('report.')).length, 0);
    await post(page, 'report.enabled', { on: true });
    await show(page);
    await post(page, 'report.enabled', { on: false });
    await page.frames();
    assert.equal(await page.evaluate('document.querySelector(".rpt-layer").hidden'), true);
  } finally {
    await page.close();
  }
});
