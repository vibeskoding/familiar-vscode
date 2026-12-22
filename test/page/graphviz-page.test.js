'use strict';
// A DOT fence of a reply in a real browser (the built page, the panel's policy): drawn in the colours of the theme, at 320 px, the three
// actions, errors, hostile sources (no request, no script, nothing of the content in the page) and large graphs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const { isDiagramUrl } = require('../../src/core/diagram-viewer');
const browser = require('./browser');
const { StandIn } = require('./stand-in');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

async function open(sources, { width = 600, theme = 'vscode-dark', lang = 'dot' } = {}) {
  const transcript = new Transcript();
  transcript.user('draw');
  transcript.text(sources.map((s) => `\`\`\`${lang}\n${s}\n\`\`\``).join('\n\n'));
  const file = path.join(tempDir('test-graphviz-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height: 900, theme });
  const urls = [];
  await page.send('Network.enable');
  chrome.cdp.on('Network.requestWillBeSent', (params, session) => { if (session === page.sessionId) urls.push(params.request.url); });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('figure.rnd[data-format=graphviz]').length > 0", { what: 'the graph boxes' });
  return { page, stand, urls, done: () => page.close() };
}

const drawn = (page, n = 1) => page.waitFor(`document.querySelectorAll('figure.rnd[data-format=graphviz] .rnd-box img').length >= ${n}`, { what: `${n} drawn graph(s)`, ms: 30000 });
const failed = (page) => page.waitFor("document.querySelector('figure.rnd[data-format=graphviz] .rnd-status[data-state=error]')", { what: 'the error', ms: 30000 });
/** The SVG text of the n-th drawing. */
const svgOf = (page, n = 0) => page.evaluate(`decodeURIComponent(document.querySelectorAll('figure.rnd[data-format=graphviz] .rnd-box img')[${n}].src.split(',')[1])`);
const external = (urls) => urls.filter((u) => !u.startsWith(server.origin) && !u.startsWith('data:'));

for (const theme of ['vscode-dark', 'vscode-light', 'vscode-high-contrast']) {
  test(`${theme} at 320 px: drawn under the panel's policy, no violation, no overflow, the actions by keyboard`, { skip }, async () => {
    const { page, stand, urls, done } = await open(['digraph { rankdir=LR; a -> b -> c -> d -> e -> f [label="é 漢"] }'], { width: 320, theme });
    try {
      await drawn(page);
      const m = await page.evaluate(`(() => {
        const f = document.querySelector('figure.rnd[data-format=graphviz]'); const img = f.querySelector('img'); const box = f.querySelector('.rnd-box');
        const scroller = document.getElementById('tx-scroller');
        return { fits: img.getBoundingClientRect().width <= f.getBoundingClientRect().width, overflow: scroller.scrollWidth - scroller.clientWidth,
          label: box.getAttribute('aria-label'), names: [...f.querySelectorAll('.rnd-actions > *')].map((e) => e.textContent.trim() || e.getAttribute('aria-label')), csp: window.__csp, errors: window.__errors };
      })()`);
      assert.equal(m.fits, true);
      assert.ok(m.overflow <= 0, `the transcript does not scroll sideways: ${m.overflow}`);
      assert.equal(m.label, 'Graph');
      assert.deepEqual(m.names, ['Show source', 'Open the graph in a separate panel', 'Copy source']);
      assert.deepEqual(m.csp.filter((v) => !v.startsWith('style-src')), []);
      assert.deepEqual(m.errors, []);
      assert.deepEqual(external(urls), []);
      // Enter on the drawing opens the separate panel with an address it accepts.
      await page.evaluate("(document.querySelector('figure.rnd[data-format=graphviz] .rnd-box').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })), true)");
      await page.frames();
      await stand.idle();
      const message = stand.received.find((r) => r.type === 'diagram.open');
      assert.ok(message && isDiagramUrl(message.url), 'the panel takes the drawing');
      assert.match(message.source, /^digraph/);
    } finally {
      await done();
    }
  });
}

test('colours: token text and lines, own colours kept, text readable on a fill the graph chose, unfilled nodes get the node fill', { skip }, async () => {
  const { page, done } = await open(['digraph { a; y [style=filled, fillcolor=yellow]; subgraph cluster_x { style=filled; color=lightgrey; label="group"; c } a -> y }']);
  try {
    await drawn(page);
    const read = await page.evaluate("(() => { const s = getComputedStyle(document.body); return Object.fromEntries(['dg-text', 'dg-node-fill', 'dg-text-light', 'dg-text-dark'].map((n) => [n, s.getPropertyValue('--familiar-' + n).trim().toLowerCase()])); })()");
    const nodes = await page.evaluate(`(() => {
      const src = document.querySelector('figure.rnd[data-format=graphviz] img').src; const doc = new DOMParser().parseFromString(decodeURIComponent(src.split(',')[1]), 'image/svg+xml');
      return Object.fromEntries([...doc.querySelectorAll('g.node, g.cluster')].map((g) => [g.querySelector('title').textContent, { fill: g.querySelector(':scope > ellipse, :scope > polygon').getAttribute('fill'), text: g.querySelector(':scope > text').getAttribute('fill') }]));
    })()`);
    assert.equal(nodes.a.fill, read['dg-node-fill']);
    assert.equal(nodes.c.fill, read['dg-node-fill'], 'a node inside a light group has its own backdrop');
    assert.equal(nodes.a.text, read['dg-text']);
    assert.equal(nodes.y.fill, 'yellow');
    for (const name of ['y', 'cluster_x']) assert.ok([read['dg-text-light'], read['dg-text-dark']].includes(nodes[name].text), `${name}: ${nodes[name].text}`);
  } finally {
    await done();
  }
});

test('hostile sources: links, images, scripts and markup of a graph load and run nothing and add nothing to the page', { skip }, async () => {
  const hostile = [
    'digraph { a [URL="javascript:alert(1)", tooltip="<script>window.pwned=1</script>", label="<img src=x onerror=window.pwned=1>"]; b [image="https://evil.example/x.png"]; graph [stylesheet="https://evil.example/s.css"] a -> b [href="https://evil.example/"] }',
    'digraph { a [label=<<TABLE><TR><TD HREF="https://evil.example/" ><IMG SRC="https://evil.example/y.png"/></TD></TR></TABLE>>] }',
  ];
  const { page, urls, done } = await open(hostile);
  try {
    await page.waitFor("[...document.querySelectorAll('figure.rnd[data-format=graphviz]')].every((f) => f.querySelector('img, .rnd-status[data-state=error]'))", { ms: 30000, what: 'both settled' });
    await page.frames();
    assert.deepEqual(external(urls), []);
    assert.equal(await page.evaluate('window.pwned === undefined'), true);
    assert.equal(await page.evaluate("document.querySelectorAll('figure.rnd script, figure.rnd a, figure.rnd svg image, img[src^=http]').length"), 0);
  } finally {
    await done();
  }
});

test('a syntax error shows the source and the engine message; the next graph still draws', { skip }, async () => {
  const { page, done } = await open(['digraph { a -> }', 'digraph { a -> b }']);
  try {
    await failed(page);
    await drawn(page);
    const m = await page.evaluate("(() => { const f = document.querySelector('figure.rnd[data-format=graphviz]'); return { view: f.dataset.view, status: f.querySelector('.rnd-status').textContent }; })()");
    assert.equal(m.view, 'source');
    assert.match(m.status, /^Could not render: .*syntax error/);
  } finally {
    await done();
  }
});

test('edges: an empty source and one with a lone surrogate settle; a graph of 600 nodes is drawn whole (no size cap)', { skip }, async () => {
  const chain = Array.from({ length: 600 }, (_, i) => `n${i} -> n${i + 1};`).join('\n');
  const { page, done } = await open(['', 'digraph { a [label="\ud800"] }', `digraph {\n${chain}\n}`]);
  try {
    await page.waitFor("[...document.querySelectorAll('figure.rnd[data-format=graphviz]')].every((f) => f.querySelector('img, .rnd-status[data-state=error]')) || (document.querySelectorAll('figure.rnd[data-format=graphviz]')[2].scrollIntoView(), false)", { ms: 60000, what: 'all settled' });
    const svg = await svgOf(page, (await page.evaluate("document.querySelectorAll('figure.rnd img').length")) - 1);
    assert.ok(svg.includes('<title>n600</title>'));
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await done();
  }
});
