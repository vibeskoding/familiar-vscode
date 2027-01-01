'use strict';
// Reading an HTML page for its frame (renderers/html/document.js), in the browser whose parser it is: pieces give the tree of one parse, the
// document it writes into runs and loads nothing, and no step of a hostile page holds the panel for long.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const http = require('http');
const esbuild = require('esbuild');
const { cleanup } = require('../core/helpers');
const browser = require('./browser');
const { startViewers, openViewer } = require('./viewer-server');

/** No single step may hold the page longer than this, on a loaded machine too; a step aims at 100 ms. */
const LONGEST_STEP_MS = 1500;
const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let viewers;
let other;
const hits = [];
/** The module as a script of the page: `FamiliarHtml`. */
let script;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  script = esbuild.buildSync({
    entryPoints: [path.join(browser.REPO, 'src/webview/renderers/html/document.js')], bundle: true, write: false, format: 'iife', globalName: 'FamiliarHtml',
  }).outputFiles[0].text;
  viewers = await startViewers();
  other = http.createServer((req, res) => {
    hits.push(req.url);
    res.end('');
  });
  other.on('connection', () => hits.push('connection'));
  await new Promise((done) => other.listen(0, '127.0.0.1', done));
  chrome = await browser.launchBrowser(executable);
});
test.after(async () => {
  if (chrome) await chrome.close();
  if (viewers) await viewers.close();
  if (other) {
    other.closeAllConnections?.();
    await new Promise((done) => other.close(done));
  }
  cleanup();
});

async function withModule(run) {
  const { page } = await openViewer(chrome, viewers, 'preview');
  try {
    await page.evaluate(`${script}; window.FamiliarHtml = FamiliarHtml; true`);
    await run(page);
  } finally {
    await page.close();
  }
}

test('a page written in pieces, cut anywhere, is the tree of one parse', { skip }, async () => {
  const odd = '<!DOCTYPE html><title>t&amp;t</title><p data-a="x &lt; y &notin; &#x1F600;">é 図 😀 &amp &copy text<table>foster<tr><td>c</table>'
    + '<b><i>mis</b>nest</i><!-- c --><!--> after<!--a--!><svg><foreignObject><div/>x</foreignObject></svg><math><mtext><mglyph><style></math><a href=u>'
    + '<noscript><p>ns</p></noscript><template><p>t</p></template><select><option>o</select><pre>\nkeep\r\nlines</pre><textarea><b></textarea>\r\n<script>a < b</script>end &am';
  await withModule(async (page) => {
    const differ = await page.evaluate(`(async () => {
      const odd = ${JSON.stringify(odd)};
      const tree = (doc) => [doc.compatMode, doc.doctype && doc.doctype.name, doc.documentElement.outerHTML].join();
      const whole = tree(new DOMParser().parseFromString(odd, 'text/html'));
      const differ = [];
      for (let size = 1; size <= 24; size += 1) if (tree(await FamiliarHtml.parse(odd, async () => 0, size)) !== whole) differ.push(size);
      return differ;
    })()`);
    assert.deepEqual(differ, []);
  });
});

test('the document a page is written into runs no script, fires no handler and loads nothing', { skip }, async () => {
  const url = `http://127.0.0.1:${other.address().port}`;
  const loud = `<link rel=preconnect href="${url}"><link rel=stylesheet href="${url}/s.css"><script>window.__ran = 1</script><script src="${url}/s.js"></script>`
    + `<img src="${url}/i.png" onerror="window.__ran = 2" onload="window.__ran = 3"><iframe src="${url}/f"></iframe><video src="${url}/v" autoplay></video>`
    + `<body onload="window.__ran = 4"><svg onload="window.__ran = 5"></svg><input autofocus onfocus="window.__ran = 6"><meta http-equiv=refresh content="0;url=${url}/r">`
    + `<object data="${url}/o"></object><noscript><img src="${url}/n"></noscript><style>@import "${url}/imp.css";</style>`;
  await withModule(async (page) => {
    hits.length = 0;
    const ran = await page.evaluate(`(async () => {
      for (const size of [1, 7, 16384]) await FamiliarHtml.parse(${JSON.stringify(loud)}, async () => 0, size);
      await new Promise((done) => setTimeout(done, 700));
      return window.__ran || 0;
    })()`);
    assert.equal(ran, 0);
    assert.deepEqual(hits, []);
  });
});

test('one enormous style attribute is left out, and the rest of the page keeps its styles', { skip }, async () => {
  await withModule(async (page) => {
    const found = await page.evaluate(`(async () => {
      const big = 'color: red; '.repeat(100000);
      const html = await FamiliarHtml.htmlDocument('<p id="big" style="' + big + '">a</p><p style="color: blue">b</p>', 'abcdef0123456789');
      return { length: html.length, kept: html.includes('color: blue'), dropped: !html.includes('color: red') };
    })()`);
    assert.deepEqual([found.kept, found.dropped, found.length < 2000], [true, true, true]);
  });
});

/** Shapes that hold the parser or the tidying for seconds to minutes in one go. */
const SAMPLES = {
  'nested elements': "'<b>'.repeat(100000)",
  'attributes on one element': "`<p ${Array.from({ length: 40000 }, (_, i) => `on${i}=1`).join(' ')}>x</p>`",
  'attributes merged onto the body': "Array.from({ length: 40000 }, (_, i) => `<body a${i}>`).join('')",
  'an empty comment before a nesting': "'<!-->' + '<b>'.repeat(100000)",
  'a comment closed with a bang before a nesting': "'<!--a--!>' + '<b>'.repeat(100000)",
  'self-closed elements in a foreign object': "'<svg><foreignObject>' + '<div/>'.repeat(100000)",
  'elements named as an object member': "'<constructor>'.repeat(100000)",
  'end tags behind a scope barrier': "'<div><marquee></div>'.repeat(50000)",
};
/** A real page of 1 MB. */
const REAL = `(() => { let s = '<!DOCTYPE html><style>.card { padding: 8px }</style>'; for (let i = 0; s.length < 1024 * 1024; i += 1) s += '<article class="card"><h2>Title ' + i + '</h2><p style="margin: 0 0 8px">Some <b>bold</b> and <a href="https://example.test/' + i + '">a link</a>.</p><table><tr><td>' + i + '</td></tr></table><ul><li>one<li>two</ul></article>'; return s; })()`;

/** What reading `make` came to, its working time and the longest task of the page meanwhile. */
const read = (make) => `(async () => {
  const source = ${make};
  let longest = 0;
  const seen = new PerformanceObserver((list) => { for (const task of list.getEntries()) longest = Math.max(longest, task.duration); });
  await new Promise((done) => setTimeout(done, 50));
  seen.observe({ entryTypes: ['longtask'] });
  const start = performance.now();
  const outcome = await FamiliarHtml.htmlDocument(source, 'abcdef0123456789').then(() => 'drawn', (error) => error.reason || String(error));
  const total = performance.now() - start;
  await new Promise((done) => setTimeout(done, 50));
  seen.disconnect();
  return { outcome, total: Math.round(total), longest: Math.round(longest), kb: Math.round(source.length / 1024) };
})()`;

test('a real page of 1 MB is read, and no hostile shape holds the panel for a long step', { skip }, async (t) => {
  await withModule(async (page) => {
    const real = await page.evaluate(read(REAL));
    t.diagnostic(`a real page: ${JSON.stringify(real)}`);
    assert.equal(real.outcome, 'drawn');
    assert.ok(real.longest < LONGEST_STEP_MS, `longest step ${real.longest} ms`);
    for (const [name, make] of Object.entries(SAMPLES)) {
      const found = await page.evaluate(read(make));
      t.diagnostic(`${name}: ${JSON.stringify(found)}`);
      assert.ok(['drawn', 'slow', 'attributes'].includes(found.outcome), `${name}: ${found.outcome}`);
      assert.ok(found.longest < LONGEST_STEP_MS, `${name}: longest step ${found.longest} ms`);
    }
  });
});
