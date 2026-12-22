'use strict';
// The working line, the last reply's action row and the banner above the composer in a real browser (layout rows LC-048, LC-060, LC-144;
// the card notice of FC-CRD-12): the icons never sit on the working line, the line does not move while its timer ticks, the keycap and the
// word share one centre line, the dots are visible, and the banner keeps its padding at every width. Skipped, with the reason, when no
// Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const { buildHtml } = require('../../src/core/panel-html');
const browser = require('./browser');
const { StandIn } = require('./stand-in');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;
const WIDTHS = [320, 400, 600, 900];
const SLACK = 0.5;

const DARK = {
  '--vscode-foreground': '#cccccc', '--vscode-editor-background': '#1f1f1f', '--vscode-panel-border': '#2b2b2b', '--vscode-editorWidget-background': '#202122',
  '--vscode-editorWidget-border': '#454545', '--vscode-icon-foreground': '#cccccc', '--vscode-descriptionForeground': '#9d9d9d', '--vscode-textCodeBlock-background': '#2b2b2b',
  '--vscode-input-background': '#313131', '--vscode-input-foreground': '#cccccc', '--vscode-progressBar-background': '#0e70c0',
  '--vscode-keybindingLabel-background': '#8080802b', '--vscode-keybindingLabel-border': '#33333399', '--vscode-keybindingLabel-foreground': '#cccccc',
  '--vscode-font-family': 'sans-serif', '--vscode-font-size': '13px', '--vscode-editor-font-family': 'monospace',
};

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  const nonce = 'abcdef0123456789abcdef0123456789';
  let origin;
  const http1 = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/') {
      const m = (name) => `${origin}/media/panel/${name}`;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(buildHtml({
        cspSource: origin, nonce, title: 'Session', scriptUri: m('panel.js'), styleUri: m('panel.css'), historyUri: m('history.js'), csp: { 'img-src': ['data:'] },
        cardUris: { logic: m('card-logic.js'), script: m('cards.js'), style: m('cards.css') },
        composerUris: { logic: m('composer-logic.js'), script: m('composer.js'), style: m('composer.css') },
        transcript: { scriptUri: `${origin}/dist/webview/transcript.js`, styleUri: m('transcript.css'), assetBase: `${origin}/dist/webview` },
      }));
      return;
    }
    const hit = /^\/(media\/panel|dist\/webview)\/([A-Za-z0-9_./-]+)$/.exec(url.pathname);
    const file = hit && path.join(browser.REPO, hit[1], hit[2]);
    if (!file || hit[2].includes('..') || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => http1.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${http1.address().port}`;
  server = { origin, close: () => new Promise((done) => { http1.closeAllConnections?.(); http1.close(done); }) };
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

/** A turn that ends with a reply (its action row is in the flow), after a shell line whose output margin used to leak out of its item. */
function transcript() {
  const t = new Transcript();
  t.user('Check the repository state');
  t.user('<bash-input>git status --short</bash-input>');
  t.user('<bash-stdout> M src/parser.js\n?? test/parser-depth.test.js</bash-stdout><bash-stderr></bash-stderr>');
  t.text('Waiting on the background work now.');
  return t;
}

async function open(width) {
  const file = path.join(tempDir('test-working-'), 's.jsonl');
  fs.writeFileSync(file, transcript().text_());
  const stand = new StandIn({ file, scroll: null, working: { since: Date.now() - 76000, phase: 'run' }, bookmarks: [], live: true });
  const page = await browser.openPage(chrome, server, { width, height: 900, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.evaluate(`(() => { const v = ${JSON.stringify(DARK)}; for (const k in v) document.documentElement.style.setProperty(k, v[k]); document.body.style.background = '#1f1f1f'; return true; })()`);
  await page.waitFor("document.querySelector('.working') && document.querySelector('.actions-row.always')", { what: 'the working line and the reply row' });
  await page.post({ type: 'card.init', notice: 'bypass' });
  await page.frames();
  return page;
}

const GEOMETRY = `(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height, mid: (b.top + b.bottom) / 2 }; };
  const q = (s) => document.querySelector(s);
  const items = [...document.querySelectorAll('.tx-rows > .tx-item')].map(r);
  const dots = q('.working .dots i');
  return {
    row: r(q('.actions-row.always')), working: r(q('.working')), verb: r(q('.working .verb')), elapsed: r(q('.working .elapsed')),
    tail: r(q('.tx-tail')), items, stopHint: document.querySelectorAll('.working kbd, .stop-hint').length,
    elapsedStyle: { numeric: getComputedStyle(q('.working .elapsed')).fontVariantNumeric, minWidth: getComputedStyle(q('.working .elapsed')).minWidth },
    dot: { width: parseFloat(getComputedStyle(dots).width), dim: getComputedStyle(document.documentElement).getPropertyValue('--familiar-tx-working-dot-dim').trim() },
    notice: r(q('#crd-notice')), noticeStyle: { padLeft: parseFloat(getComputedStyle(q('#crd-notice')).paddingLeft), padTop: parseFloat(getComputedStyle(q('#crd-notice')).paddingTop), color: getComputedStyle(q('#crd-notice')).color },
    box: r(q('#cmp-box')), noticeHidden: q('#crd-notice').hidden, boxPad: parseFloat(getComputedStyle(q('#cmp-text')).paddingLeft), text: r(q('#cmp-text')), viewport: window.innerWidth,
  };
})()`;

for (const width of WIDTHS) {
  test(`working line at ${width} px: the reply's icons keep a gap above it and the list leaves no overlap`, { skip }, async () => {
    const page = await open(width);
    try {
      const g = await page.evaluate(GEOMETRY);
      const last = g.items.at(-1);
      assert.ok(last.bottom <= g.tail.top + SLACK, `the last item ends at ${last.bottom}, the working line's block starts at ${g.tail.top}`);
      assert.ok(g.verb.top - g.row.bottom >= 10, `the verb starts ${g.verb.top - g.row.bottom} under the icon row`);
      g.items.slice(1).forEach((item, i) => assert.ok(Math.abs(item.top - g.items[i].bottom) <= SLACK, `item ${i + 1} starts ${item.top - g.items[i].bottom} off the end of the one above`));
    } finally {
      await page.close();
    }
  });

  test(`working line at ${width} px: dots, verb and timer share one centre line; there is no keycap; the dots are 4 wide`, { skip }, async () => {
    const page = await open(width);
    try {
      const g = await page.evaluate(GEOMETRY);
      assert.equal(g.stopHint, 0, 'no keycap and no "to stop" text');
      assert.ok(Math.abs(g.elapsed.mid - g.verb.mid) <= 1, `timer centre ${g.elapsed.mid} against verb centre ${g.verb.mid}`);
      assert.equal(g.working.height, 39, 'the line is the 10 px block gap, one 21 px text line and its 8 px gap');
      assert.equal(g.dot.width, 4);
      assert.ok(Number(g.dot.dim) >= 0.5, `the dots dim to ${g.dot.dim} at most`);
      assert.ok(g.elapsed.right <= g.working.right + SLACK, 'the timer stays inside the line');
    } finally {
      await page.close();
    }
  });
}

test('working line: the dots and the agents chip dots are the activity amber in a dark theme; the verb and the timer stay text colours', { skip }, async () => {
  const page = await open(400);
  try {
    const c = await page.evaluate(`(() => { const css = (s, p) => getComputedStyle(document.querySelector(s))[p]; return { dots: css('.working .dots i', 'backgroundColor'), chip: css('.cmp-dots i', 'backgroundColor'), verb: css('.working .verb', 'color'), elapsed: css('.working .elapsed', 'color') }; })()`);
    assert.equal(c.dots, 'rgb(255, 154, 31)', 'the working-line dots');
    assert.equal(c.chip, 'rgb(255, 154, 31)', 'the agents chip dots');
    assert.notEqual(c.verb, 'rgb(255, 154, 31)', 'ordinary text is never amber');
    assert.notEqual(c.elapsed, 'rgb(255, 154, 31)');
  } finally {
    await page.close();
  }
});

test('working line: the timer has equal-width digits and a fixed slot, so a longer time moves nothing', { skip }, async () => {
  const page = await open(400);
  try {
    const before = await page.evaluate(GEOMETRY);
    assert.equal(before.elapsedStyle.numeric, 'tabular-nums');
    const widths = [];
    for (const label of ['9s', '1m 16s', '11m 11s']) {
      await page.evaluate(`document.querySelector('.working .elapsed').textContent = ${JSON.stringify(label)}, true`);
      const g = await page.evaluate(GEOMETRY);
      widths.push([g.elapsed.width, g.verb.left, g.working.top, g.working.height]);
    }
    for (const w of widths) assert.deepEqual(w, widths[0], 'the slot, the verb and the line height stay where they were');
  } finally {
    await page.close();
  }
});

for (const width of WIDTHS) {
  test(`banner above the composer at ${width} px: 12 padded (LC-245), 6 clear of the border, inside the width`, { skip }, async () => {
    const page = await open(width);
    try {
      const g = await page.evaluate(GEOMETRY);
      assert.equal(g.noticeHidden, false);
      assert.ok(Math.abs(g.notice.left - g.box.left) <= SLACK, 'the banner starts on the composer left edge');
      assert.ok(g.notice.right <= g.box.right + SLACK, 'the banner stays inside the composer width');
      assert.equal(g.noticeStyle.padLeft, 12, 'the glyph starts 12 inside the box left edge');
      assert.ok(Math.abs(g.box.top - g.notice.bottom - 6) <= SLACK, `${g.box.top - g.notice.bottom} between the banner and the composer border (LC-245: 6)`);
      assert.ok(g.notice.right <= g.viewport, 'no sideways overflow');
      assert.notEqual(g.noticeStyle.color, 'rgb(204, 204, 204)', 'the banner is muted, not foreground');
    } finally {
      await page.close();
    }
  });
}

test('the Stop button keeps its name and announces Esc; Esc in the box still stops the turn; no keycap is drawn', { skip }, async () => {
  const page = await browser.openPage(chrome, server, { width: 400, height: 600, theme: 'vscode-dark' });
  const posted = [];
  page.onMessage = (msg) => posted.push(msg.type);
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-box') && window.familiarComposerLogic", { what: 'the composer' });
  try {
    await page.post({ type: 'composer.session', live: true, working: true, readOnly: false, holder: null, mode: 'default', modes: ['default', 'plan'], modePending: false, modeNext: 'plan', modeNeedsConfirm: false, model: 'claude-opus-5-5', effort: 'medium', tokens: null, agents: 0, clock: { visible: false, state: 'hidden', minutes: null }, drift: false, version: '2.0.0', agentVersion: '2.1.353', testedVersion: '2.1.353' });
    await page.frames();
    const stop = JSON.parse(await page.evaluate(`JSON.stringify((() => { const b = document.getElementById('cmp-stop'); return { hidden: b.hidden, name: b.getAttribute('aria-label'), keys: b.getAttribute('aria-keyshortcuts'), kbd: document.querySelectorAll('kbd').length, text: b.textContent.trim() }; })())`));
    assert.equal(stop.hidden, false);
    assert.equal(stop.name, 'Stop');
    assert.equal(stop.keys, 'Escape');
    assert.equal(stop.text, '', 'no visible text on the button');
    assert.equal(stop.kbd, 0, 'no keycap element in the panel');
    await page.evaluate("(() => { const t = document.getElementById('cmp-text'); t.focus(); t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); })(), true");
    await page.frames();
    assert.ok(posted.some((type) => /stop|interrupt/i.test(type)), `Esc asks the host to stop the turn: ${posted.join(', ')}`);
  } finally {
    await page.close();
  }
});
