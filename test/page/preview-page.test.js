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
        styleUri: `${origin}/media/panel/diagram-viewer.css`, extraStyleUris: [`${origin}/dist/webview/renderers.css`, `${origin}/media/panel/transcript.css`], assetBase: `${origin}/dist/webview`,
      }));
      return;
    }
    const m = /^\/(dist\/webview|dist\/webview\/lang|media\/panel)\/([A-Za-z0-9_.-]+)$/.exec(url.pathname);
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
/** The percentage is the button for actual size. */
const actualSize = (page) => page.evaluate("document.querySelector('.dgv-bar .dgv-level').click(), true").then(() => page.frames());
const press = (page, label) => page.evaluate(`[...document.querySelectorAll('.dgv-bar button')].find((b) => b.getAttribute('aria-label') === ${JSON.stringify(label)}).click(), true`);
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
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.dgv-bar button')].filter((b) => b.getClientRects().length).map((b) => b.getAttribute('aria-label'))"), ['Zoom out', '100%, actual size', 'Zoom in', 'Fit', 'Show source', 'Copy source']);
    const fit = await widthOf(page);
    const room = await page.evaluate("document.querySelector('.dgv-stage').clientWidth - 32");
    await actualSize(page);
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

test('Wrap is on the source view only, on by default; the drawing has none', { skip }, async () => {
  const { page, show } = await open({ width: 420 });
  try {
    await show({ source: `flowchart LR\n  A[${'a long label '.repeat(12)}] --> B` });
    const wrap = "[...document.querySelectorAll('.dgv-bar button')].find((b) => b.getAttribute('aria-label') === 'Wrap lines')";
    const source = "(() => { const p = document.querySelector('.dgv-source'); return p.scrollWidth > p.clientWidth + 1; })()";
    assert.equal(await page.evaluate(`${wrap}.checkVisibility()`), false);
    await press(page, 'Show source');
    assert.deepEqual([await page.evaluate(`${wrap}.checkVisibility()`), await page.evaluate(`${wrap}.getAttribute('aria-pressed')`), await page.evaluate(source)], [true, 'true', false]);
    await press(page, 'Wrap lines');
    assert.deepEqual([await page.evaluate(`${wrap}.getAttribute('aria-pressed')`), await page.evaluate(source)], ['false', true]);
    await clean(page);
  } finally {
    await page.close();
  }
});

const NOTEBOOK = JSON.stringify({
  nbformat: 4, nbformat_minor: 5, metadata: {},
  cells: [{ cell_type: 'markdown', metadata: {}, source: '```js\nconst a = 1;\n```\n\n| Plan | Price |\n|---|---|\n| Free | 0 |\n\n```email\nSubject: Hi\n\nWe **did** it.\n```' }],
});

test('a notebook shown in the panel: the Copy buttons of its markdown cells work and say so, and so do Wrap and Show source', { skip }, async () => {
  const { page, posted, post } = await open({ width: 600 });
  try {
    await page.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
    await post(message({ lang: 'ipynb', source: NOTEBOOK, title: 'Notebook' }));
    await page.waitFor("document.querySelector('.dgv-stage figure.doc') && document.querySelector('.dgv-stage .table')", { what: 'the cells' });
    const enter = async (selector) => {
      await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).focus(), true`);
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    };
    const ok = (selector) => page.waitFor(`document.querySelector(${JSON.stringify(selector)}).dataset.state === 'ok'`, { what: `the check on ${selector}` });
    const read = () => page.evaluate("navigator.clipboard.read().then(async (items) => { const out = {}; for (const item of items) for (const type of item.types) out[type] = await (await item.getType(type)).text(); return out; })");
    const names = await page.evaluate("[...document.querySelectorAll('.dgv-stage button')].map((b) => b.getAttribute('aria-label') || b.textContent)");
    assert.equal(names.every(Boolean), true, `every button has a name: ${JSON.stringify(names)}`);

    // Code goes through the host's clipboard: the check waits for its answer.
    await enter('.dgv-stage figure.code [data-act="code-copy"]');
    await page.frames();
    assert.deepEqual(posted.filter((m) => m.type === 'clip').map((m) => m.text), ['const a = 1;']);
    await post({ type: 'clipped', ok: true });
    await ok('.dgv-stage figure.code [data-act="code-copy"]');

    await enter('.dgv-stage .table [data-act="table-copy"]');
    await ok('.dgv-stage .table [data-act="table-copy"]');
    assert.match((await read())['text/html'], /<table[^>]*><thead>/);
    await enter('.dgv-stage .table [data-act="copy-menu"]');
    await page.waitFor("document.activeElement.getAttribute('role') === 'menuitem'", { what: 'the menu' });
    const menu = await page.evaluate("(() => { const m = document.querySelector('.copy-menu'); const r = m.getBoundingClientRect(); return { fixed: getComputedStyle(m).position, inside: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight }; })()");
    assert.deepEqual(menu, { fixed: 'fixed', inside: true });
    await enter('.copy-menu [role="menuitem"]');
    await page.waitFor("navigator.clipboard.readText().then((v) => v.startsWith('| Plan'))", { what: 'the Markdown' });

    await enter('.dgv-stage figure.doc [data-act="doc-copy"]');
    await ok('.dgv-stage figure.doc [data-act="doc-copy"]');
    assert.match((await read())['text/html'], /<strong>did<\/strong>/);

    const card = "(() => { const f = document.querySelector('.dgv-stage figure.doc'); return [f.querySelector('.doc-preview').checkVisibility(), f.querySelector('.doc-source').checkVisibility()]; })()";
    assert.deepEqual(await page.evaluate(card), [true, false]);
    await enter('.dgv-stage figure.doc [data-code="view"]');
    assert.deepEqual(await page.evaluate(card), [false, true]);
    await enter('.dgv-stage figure.code [data-code="wrap"]');
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage figure.code [data-code=\"wrap\"]').getAttribute('aria-pressed')"), 'false');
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
    assert.equal(await page.evaluate("document.querySelector('.dgv-level').closest('.dgv-group').hidden"), true, 'no zoom for text');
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
    await actualSize(page);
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
    for (const [lang, name] of [['js', ''], ['', 'x.py']]) {
      await post(message({ id: `s${lang}${name}`, lang, name, source: html }));
      await page.waitFor("document.querySelector('.dgv-note').textContent.includes('source only')", { what: 'the refusal' });
      assert.equal(await page.evaluate("document.querySelector('.dgv-source').textContent"), html);
    }
    await show({ id: 'h', source: 'flowchart LR\n A["<img src=https://evil.test/p.png onerror=window.__xss=3>"] --> B\n click A href "javascript:window.__xss=4"' });
    assert.equal(await page.evaluate("Object.keys(window).filter((k) => k.startsWith('__xss')).length"), 0);
    assert.equal(await page.evaluate("document.querySelectorAll('.dgv-stage script, .dgv-stage a, .dgv-stage svg, .dgv-source img, .dgv-source script, .dgv-source a, .dgv-source svg').length"), 0);
    assert.equal(await page.evaluate("performance.getEntriesByType('resource').filter((r) => !r.name.startsWith(location.origin) && !r.name.startsWith('data:')).length"), 0);
    await clean(page);
  } finally {
    await page.close();
  }
});

test('a drawn node starts at the top left without zoom, runs its own actions and keeps the place on a live update', { skip }, async () => {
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
    const at = await page.evaluate("(() => { const s = document.querySelector('.dgv-stage').getBoundingClientRect(); const t = document.querySelector('.prv-node table').getBoundingClientRect(); return { x: t.left - s.left, y: t.top - s.top }; })()");
    assert.ok(at.x <= 16 && at.y <= 16, `top left: ${JSON.stringify(at)}`);
    assert.equal(await page.evaluate("document.querySelector('.prv-node').style.zoom"), '');
    assert.equal(await page.evaluate("document.querySelector('.dgv-bar .dgv-group').hidden"), true);
    await page.evaluate("document.querySelector('[data-act=data-more]').click(), true");
    assert.equal(await page.evaluate("document.querySelector('[data-act=data-more]').textContent"), 'all');
    await page.evaluate("document.querySelector('.dgv-stage').scrollTop = 200, true");
    await post(message({ lang: 'csv', source: `${rows}\nlast` }));
    await page.waitFor("document.querySelector('.prv-node').textContent.includes('last')", { what: 'the update' });
    await page.frames();
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage').scrollTop"), 200);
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
      first.querySelector('button[aria-label="render.expand"]').click();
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

const SETTINGS = `{
  "model": "opus",
  "env": {
    "ANTHROPIC_AUTH_TOKEN": "sk-synthetic-not-a-real-token-000000",
    "MAX_TOKENS": 4096
  },
  "note": "${'long '.repeat(60)}",
  "permissions": { "allow": ["Bash(npm test)"] }
}
`;
const settings = { lang: '', name: 'settings.json', file: '/w/settings.json', title: 'settings.json', source: SETTINGS };
const style = (page, selector, prop) => page.evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)}))[${JSON.stringify(prop)}]`);

test('a JSON file: a tree that fills the tab, then a source view; both numbered, coloured, at the editor\'s size, with credentials hidden', { skip }, async () => {
  const { page, post } = await open({ width: 900, height: 700 });
  try {
    await page.evaluate("document.documentElement.style.setProperty('--vscode-editor-font-size', '12px'), true");
    await post(message(settings));
    await page.waitFor("document.querySelector('.data-line .hljs-string')", { what: 'the tree' });
    await shot(page, 'json-tree');
    const box = await page.evaluate("(() => { const s = document.querySelector('.dgv-stage').getBoundingClientRect(); const t = document.querySelector('.data-scroll').getBoundingClientRect(); return { x: t.left - s.left, y: t.top - s.top, width: t.width / s.width, height: t.height / s.height }; })()");
    assert.ok(box.x <= 16 && box.y <= 16 && box.width > 0.9 && box.height > 0.9, JSON.stringify(box));
    assert.equal(await style(page, '.data-scroll', 'fontSize'), '12px');
    assert.equal(await page.evaluate("document.querySelector('.dgv-bar .dgv-group').hidden"), true);
    assert.notEqual(await style(page, '.data-line .hljs-string', 'color'), await style(page, '.data-line .hljs-attr', 'color'));
    const tree = () => page.evaluate("document.querySelector('[role=tree]').textContent");
    assert.doesNotMatch(await tree(), /synthetic/);
    assert.match(await tree(), /4096/);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.data-line')].slice(0, 4).map((l) => l.dataset.n)"), ['1', '2', '3', '4']);
    assert.equal(await page.evaluate("new Set([...document.querySelectorAll('.data-line')].map((l) => l.offsetHeight)).size"), 1, 'rows keep one height');
    await page.evaluate("document.querySelector('.data-line .src-show').click(), true");
    assert.match(await tree(), /synthetic/);

    await press(page, 'Show source');
    await page.waitFor("document.querySelector('.dgv-source .hljs-attr') && document.querySelectorAll('.dgv-source .src-ln').length === 9", { what: 'the numbered, coloured source' });
    await shot(page, 'json-source');
    const text = () => page.evaluate("document.querySelector('.dgv-source').textContent");
    assert.doesNotMatch(await text(), /synthetic/);
    assert.equal(await style(page, '.dgv-source code', 'fontSize'), '12px');
    assert.equal(await page.evaluate("(() => { const s = document.querySelector('.dgv-source'); return s.scrollWidth <= s.clientWidth; })()"), true, 'long lines wrap');
    const rows = await page.evaluate("(() => { const n = [...document.querySelectorAll('.src-ln')].map((e) => ({ top: e.getBoundingClientRect().top, n: e.dataset.n })); return { wrapped: n[7].top - n[6].top, one: n[6].top - n[5].top }; })()");
    assert.ok(rows.wrapped > rows.one * 1.5, `the number after a wrapped line moves down: ${JSON.stringify(rows)}`);
    const copied = await page.evaluate("(() => { const s = getSelection(); s.selectAllChildren(document.querySelector('.dgv-source code')); return s.toString(); })()");
    assert.doesNotMatch(copied, /Show/);
    assert.ok(copied.startsWith('{\n  "model"'), 'no line numbers in a copy');
    await page.evaluate("document.querySelector('.dgv-source .src-show').click(), true");
    assert.match(await text(), /sk-synthetic-not-a-real-token-000000/);
    assert.equal(await text(), SETTINGS);
    await press(page, 'Show tree');
    await clean(page);
  } finally {
    await page.close();
  }
});

test('a large diagram opens at its source with Draw diagram, and is drawn when asked', { skip }, async () => {
  const large = `flowchart TD\n${Array.from({ length: 60 }, (_, i) => `  N${i} --> N${i + 1}`).join('\n')}`;
  const { page, post, show } = await open();
  try {
    await show();
    await post(message({ id: 'b', source: large }));
    const state = "[document.querySelector('.dgv-stage').hidden, Boolean(document.querySelector('.dgv-stage img')), [...document.querySelectorAll('.dgv-bar button')].some((b) => b.getClientRects().length > 0 && b.getAttribute('aria-label') === 'Draw diagram')]";
    assert.deepEqual(await page.evaluate(state), [true, false, true]);
    await press(page, 'Draw diagram');
    await page.waitFor("document.querySelector('.dgv-stage img')", { what: 'the drawing', ms: 30000 });
    assert.deepEqual(await page.evaluate(state), [false, true, false]);
    // A change of the block on show keeps what the reader asked for.
    await post(message({ id: 'b', source: `${large}\n  N60 --> N0` }));
    await page.frames();
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage').hidden"), false);
    await clean(page);
  } finally {
    await page.close();
  }
});
