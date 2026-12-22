'use strict';
// The preview panel's own page in a real browser (viewerHtml with dist/webview/preview.js): a drawn picture or node, zoom, fit and pan,
// Show source, Copy, a live update, the theme, a narrow tab, and hostile content; and the chat box that keeps the panel up to date.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const browser = require('./browser');
const { viewerHtml } = require('../../src/core/diagram-viewer');
const { previewCopy } = require('../../src/core/panel-copy');
const { renderCsp } = require('../../src/core/render-csp');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const NONCE = 'abcdef0123456789abcdef0123456789';
const MIME = { '.js': 'text/javascript', '.css': 'text/css' };
const SHOTS = process.env.FAMILIAR_SHOTS;
let chrome;
let server;

/** A server of the preview page and the built files, like the webview's own resources. */
function startPreviewServer() {
  let origin;
  const served = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(viewerHtml({
        cspSource: origin, nonce: NONCE, copy: previewCopy(), csp: renderCsp(), scriptUri: `${origin}/dist/webview/preview.js`,
        styleUri: `${origin}/media/panel/diagram-viewer.css`, extraStyleUris: [`${origin}/dist/webview/renderers.css`], assetBase: `${origin}/dist/webview`,
      }));
      return;
    }
    const m = /^\/(dist\/webview|media\/panel)\/([A-Za-z0-9_.-]+)$/.exec(url.pathname);
    const file = m && path.join(browser.REPO, m[1], m[2]);
    if (!file || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => served.listen(0, '127.0.0.1', () => {
    origin = `http://127.0.0.1:${served.address().port}`;
    resolve({ origin, close: () => new Promise((done) => { served.closeAllConnections?.(); served.close(done); }) });
  }));
}

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await startPreviewServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
});

const FLOW = 'flowchart LR\n  A[Read the request] --> B{Valid?}\n  B -->|yes| C[Run]\n  B -->|no| D[Refuse]';
const message = (over = {}) => ({ type: 'show', id: 'a', lang: 'mermaid', name: '', source: FLOW, title: 'Flowchart', ...over });

async function open({ width = 900, height = 700, theme = 'vscode-dark' } = {}) {
  const posted = [];
  const page = await browser.openPage(chrome, server, { width, height, theme });
  page.onMessage = (m) => posted.push(m);
  await page.send('Page.navigate', { url: `${server.origin}/` });
  await page.waitFor('document.querySelector(".dgv-stage")', { what: 'the preview page' });
  const post = (msg) => page.evaluate(`window.postMessage(${JSON.stringify(msg)}, '*'), true`).then(() => page.frames());
  const show = async (over) => {
    await post(message(over));
    await page.waitFor("document.querySelector('.dgv-stage img') || document.querySelector('.dgv-note').textContent.startsWith('Could not')", { what: 'the drawing', ms: 30000 });
    await page.frames();
  };
  return { page, posted, post, show };
}

const widthOf = (page) => page.evaluate("document.querySelector('.dgv-stage img').getBoundingClientRect().width");
const press = (page, label) => page.evaluate(`[...document.querySelectorAll('.dgv-bar button')].find((b) => b.textContent === ${JSON.stringify(label)}).click(), true`);
const clean = async (page) => {
  assert.deepEqual(await page.evaluate('window.__errors'), []);
  // The diagram library asks for inline styles while it measures; the policy refuses them, as on the chat page (mermaid-page.test.js).
  assert.deepEqual((await page.evaluate('window.__csp')).filter((v) => !/dist\/webview\/mermaid\.js/.test(v)), []);
};
const shot = async (page, name) => {
  if (!SHOTS) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
};

test('a diagram is drawn by the chat page\'s renderer, fitted, zoomed by buttons and keys, and dragged', { skip }, async () => {
  const { page, posted, show } = await open();
  try {
    assert.deepEqual(posted, [{ type: 'ready' }]);
    await show();
    assert.match(await page.evaluate("document.querySelector('.dgv-stage img').src"), /^data:image\/svg\+xml/);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.dgv-bar button')].filter((b) => !b.hidden).map((b) => b.textContent)"), ['Zoom out', 'Zoom in', 'Fit', '100%', 'Show source', 'Copy source']);
    const fit = await widthOf(page);
    const room = await page.evaluate("document.querySelector('.dgv-stage').clientWidth - 32");
    await press(page, '100%');
    const natural = await widthOf(page);
    assert.ok(Math.abs(fit - Math.min(natural, room)) <= 2, `fitted, never above its natural size: ${fit} of ${natural} in ${room}`);
    await press(page, 'Zoom in');
    assert.ok(Math.abs((await widthOf(page)) - natural * 1.25) < 1);
    await page.evaluate("document.querySelector('.dgv-stage').dispatchEvent(new KeyboardEvent('keydown', { key: '0', bubbles: true })), true");
    assert.ok(Math.abs((await widthOf(page)) - fit) < 1);
    for (let i = 0; i < 8; i += 1) await press(page, 'Zoom in');
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 400, y: 300, button: 'left', clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 300, y: 260, button: 'left' });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 300, y: 260, button: 'left', clickCount: 1 });
    assert.ok((await page.evaluate("document.querySelector('.dgv-stage').scrollLeft")) > 0);
    await clean(page);
  } finally {
    await page.close();
  }
});

test('Show source and back, Copy without a text of its own, and Open in editor only for a file', { skip }, async () => {
  const { page, posted, show } = await open();
  try {
    await show();
    await press(page, 'Show source');
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage').hidden"), true);
    assert.equal(await page.evaluate("document.querySelector('.dgv-source').textContent"), FLOW);
    assert.equal(await page.evaluate("[...document.querySelectorAll('.dgv-bar button')].slice(0, 4).every((b) => b.disabled)"), true);
    await press(page, 'Show preview');
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage').hidden"), false);
    await press(page, 'Copy source');
    assert.deepEqual(posted.filter((m) => m.type === 'copy'), [{ type: 'copy' }]);
    await show({ id: '/w/a.mmd', lang: '', name: 'a.mmd', file: '/w/a.mmd', title: 'a.mmd' });
    await press(page, 'Open in editor');
    assert.deepEqual(posted.filter((m) => m.type === 'edit'), [{ type: 'edit' }]);
    await clean(page);
  } finally {
    await page.close();
  }
});

test('a live update redraws and keeps a chosen zoom; a broken source shows itself, then draws again; a removed file is said', { skip }, async () => {
  const { page, post, show } = await open();
  try {
    await show();
    await press(page, '100%');
    await press(page, 'Zoom in');
    const before = await page.evaluate("document.querySelector('.dgv-stage img').src");
    await post(message({ source: `${FLOW}\n  C --> E[Done]` }));
    await page.waitFor(`document.querySelector('.dgv-stage img') && document.querySelector('.dgv-stage img').src !== ${JSON.stringify(before)}`, { what: 'the new drawing', ms: 30000 });
    assert.equal(await page.evaluate("document.querySelector('.dgv-level').textContent"), '125%');
    await post(message({ source: 'flowchart LR\n A-->' }));
    await page.waitFor("document.querySelector('.dgv-note').textContent.startsWith('Could not render')", { what: 'the error', ms: 30000 });
    assert.equal(await page.evaluate("document.querySelector('.dgv-source').hidden"), false);
    assert.equal(await page.evaluate("document.querySelector('.dgv-source').textContent"), 'flowchart LR\n A-->');
    await post(message());
    await page.waitFor("!document.querySelector('.dgv-stage').hidden && document.querySelector('.dgv-stage img')", { what: 'the drawing again', ms: 30000 });
    assert.equal(await page.evaluate("document.querySelector('.dgv-note').textContent"), '');
    await post({ type: 'gone' });
    assert.match(await page.evaluate("document.querySelector('.dgv-note').textContent"), /no longer there/);
    await clean(page);
  } finally {
    await page.close();
  }
});

for (const [theme, width] of [['vscode-dark', 320], ['vscode-light', 320], ['vscode-high-contrast', 320], ['vscode-light', 900], ['vscode-dark', 1190]]) {
  test(`${theme} at ${width} px: the controls wrap without a sideways scroll of the page and the drawing fits`, { skip }, async () => {
    const { page, show } = await open({ width, height: 640, theme });
    try {
      await show();
      assert.equal(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
      assert.equal(await page.evaluate("[...document.querySelectorAll('.dgv-bar button')].filter((b) => !b.hidden).every((b) => { const r = b.getBoundingClientRect(); return r.right <= window.innerWidth && r.left >= 0; })"), true);
      assert.ok((await widthOf(page)) <= width);
      await shot(page, `${theme}-${width}`);
      await clean(page);
    } finally {
      await page.close();
    }
  });
}

test('a theme change redraws a themed drawing', { skip }, async () => {
  const { page, show } = await open();
  try {
    await show();
    const dark = await page.evaluate("document.querySelector('.dgv-stage img').src");
    await page.evaluate("(() => { document.body.classList.remove('vscode-dark'); document.body.classList.add('vscode-light'); return true; })()");
    await page.waitFor(`document.querySelector('.dgv-stage img').src !== ${JSON.stringify(dark)}`, { what: 'a redraw', ms: 30000 });
    await clean(page);
  } finally {
    await page.close();
  }
});

test('hostile content: source-only types never render, and a hostile diagram runs and fetches nothing', { skip }, async () => {
  const { page, post, show } = await open();
  try {
    const html = '<img src="https://evil.test/x.png" onerror="window.__xss=1"><script>window.__xss=2</script>';
    for (const [lang, name] of [['html', ''], ['', 'a.html'], ['js', ''], ['', 'x.py']]) {
      await post(message({ id: `s${lang}${name}`, lang, name, source: html }));
      await page.waitFor("document.querySelector('.dgv-note').textContent.includes('source only')", { what: 'the refusal' });
      assert.equal(await page.evaluate("document.querySelector('.dgv-source').textContent"), html);
    }
    await show({ id: 'h', source: 'flowchart LR\n A["<img src=https://evil.test/p.png onerror=window.__xss=3>"] --> B\n click A href "javascript:window.__xss=4"' });
    assert.equal(await page.evaluate("Object.keys(window).filter((k) => k.startsWith('__xss')).length"), 0);
    assert.equal(await page.evaluate("document.querySelectorAll('.dgv-stage script, .dgv-stage a, .dgv-stage svg, .dgv-source *').length"), 0);
    assert.equal(await page.evaluate("performance.getEntriesByType('resource').filter((r) => !r.name.startsWith(location.origin) && !r.name.startsWith('data:')).length"), 0);
    await clean(page);
  } finally {
    await page.close();
  }
});

test('a drawn node keeps its own width, is only made smaller to fit, is selected rather than dragged, runs its own actions and keeps the place on a live update', { skip }, async () => {
  // The preview script with one format that draws a node (no format of this branch does yet).
  const registry = `
    const format = { name: 'data', trust: 'inline', preview: { render: async (source) => {
      const node = document.createElement('table');
      for (const line of source.split('\\n')) node.insertRow().insertCell().textContent = line;
      node.style.whiteSpace = 'nowrap';
      const more = document.createElement('button');
      more.dataset.act = 'data-more';
      more.textContent = 'Show all';
      const box = document.createElement('div');
      box.append(node, more);
      return { node: box };
    } } };
    exports.formatFor = () => ({ format, kind: 'csv' });
    exports.createPage = () => ({ actions: { 'data-more': (target) => { target.textContent = 'all'; } }, themeChanged() {}, message() {} });`;
  const { outputFiles } = await require('esbuild').build({
    entryPoints: [path.join(browser.REPO, 'src/webview/preview.js')], bundle: true, format: 'iife', write: false, logLevel: 'silent',
    plugins: [{ name: 'stub', setup: (build) => {
      build.onResolve({ filter: /renderers\/registry$/ }, () => ({ path: 'registry', namespace: 'stub' }));
      build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: registry }));
    } }],
  });
  const { page, post } = await open({ width: 400, height: 300 });
  try {
    await page.evaluate(`(() => {
      const root = document.getElementById('dgv');
      root.replaceChildren();
      window.__sent = [];
      window.acquireVsCodeApi = () => ({ postMessage: (m) => window.__sent.push(m), setState: () => {} });
      Object.defineProperty(document, 'currentScript', { configurable: true, value: { nonce: '${NONCE}' } });
      return true;
    })()`);
    await page.evaluate(`${outputFiles[0].text}; true`);
    const rows = Array.from({ length: 80 }, (_, i) => `row ${i} ${'wide '.repeat(30)}`).join('\n');
    await post(message({ lang: 'csv', source: rows }));
    await page.waitFor("document.querySelector('.prv-node table')", { what: 'the node' });
    const zoomOf = () => page.evaluate("Number(document.querySelector('.prv-node').style.zoom)");
    assert.ok((await zoomOf()) < 1, 'made smaller to fit the width');
    assert.equal(await page.evaluate("(() => { const s = document.querySelector('.dgv-stage'); return s.scrollWidth <= s.clientWidth + 1; })()"), true);
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage').classList.contains('dgv-picture')"), false);
    await press(page, '100%');
    await page.evaluate("document.querySelector('[data-act=data-more]').click(), true");
    assert.equal(await page.evaluate("document.querySelector('[data-act=data-more]').textContent"), 'all');
    await page.evaluate("document.querySelector('.dgv-stage').scrollTop = 200, true");
    await post(message({ lang: 'csv', source: `${rows}\nlast` }));
    await page.waitFor("document.querySelector('.prv-node').textContent.includes('last')", { what: 'the update' });
    assert.equal(await zoomOf(), 1);
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage').scrollTop"), 200);
    await press(page, 'Fit');
    await page.evaluate("document.querySelector('.dgv-stage').scrollTop = 150, true");
    await post(message({ lang: 'csv', source: `${rows}\nmore` }));
    await page.waitFor("document.querySelector('.prv-node').textContent.includes('more')", { what: 'the second update' });
    await page.frames();
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage').scrollTop"), 150, 'a fitted node keeps the place too');
  } finally {
    await page.close();
  }
});

/** The shared preview box alone, with a format whose "drawing" is a text node, and the messages it posts. */
async function boxPage() {
  const { outputFiles } = require('esbuild').buildSync({
    stdin: { contents: "globalThis.box = require('./src/webview/renderers/shell');", resolveDir: browser.REPO }, bundle: true, format: 'iife', write: false, logLevel: 'silent',
  });
  const page = await browser.openPage(chrome, server, { width: 600, height: 400, theme: 'vscode-dark' });
  await page.evaluate(`${outputFiles[0].text}; true`);
  return page;
}

test('the chat box asks for the preview panel, and a changed source of the block on show follows it there', { skip }, async () => {
  const page = await boxPage();
  try {
    const sent = await page.evaluate(`(async () => {
      const posted = [];
      const env = { t: (k) => k, post: (type, body) => posted.push({ type, ...body }), resized: () => {}, queue: { run: (job) => Promise.resolve().then(job), whenVisible: (el, fn) => fn() } };
      const shell = box.createShell({ spec: { render: async (source) => ({ node: document.createTextNode(source) }) }, env });
      const draw = async (source, key) => {
        const host = document.createElement('div');
        host.innerHTML = box.shellFigure({ text: source, lang: 'csv', closed: true, format: 'data', kind: 'csv', escapeHtml: (v) => v });
        document.body.append(host);
        shell.enhance(host.firstChild, key);
        await new Promise((r) => setTimeout(r, 20));
        return host;
      };
      const first = await draw('a,b', 'm1:0');
      await draw('c,d', 'm2:0');
      first.querySelectorAll('button')[1].click();
      await draw('a,b\\n1,2', 'm1:0');
      await draw('c,d\\n3,4', 'm2:0');
      await draw('a,b\\n1,2', 'm1:0');
      return posted;
    })()`);
    assert.deepEqual(sent, [
      { type: 'preview.open', key: 'data:m1:0', lang: 'csv', source: 'a,b' },
      { type: 'preview.update', key: 'data:m1:0', source: 'a,b\n1,2' },
    ]);
  } finally {
    await page.close();
  }
});
