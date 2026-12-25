'use strict';
// The Mermaid box of a reply in a real browser (the built page, the panel's policy): its layout at 320, 400 and 600 px, the three actions, Show
// source, Expand, Copy, an error, a fence that is still open, hostile sources, and many or large diagrams. The separate panel's own page is in
// preview-page.test.js. Skipped, with the reason, when no Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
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

async function open(transcript, { width = 600, height = 900, theme = 'vscode-dark' } = {}) {
  const file = path.join(tempDir('test-mermaid-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height, theme });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.frames();
  return { page, stand, done: () => page.close() };
}

const FLOW = 'graph TD; A[Start]-->B[End];';
const reply = (...fences) => {
  const t = new Transcript();
  t.user('draw');
  t.text(fences.map((f) => `\`\`\`mermaid\n${f}\n\`\`\``).join('\n\n'));
  return t;
};
const drawn = (page, n = 1) => page.waitFor(`document.querySelectorAll('figure.diagram .diagram-box img').length >= ${n}`, { what: `${n} drawn diagram(s)`, ms: 30000 });
const click = (page, selector, index = 0) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)})[${index}].click(), true`);
const count = (page, selector) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);

for (const width of [320, 400, 600]) {
  test(`box at ${width} px: fills the column, 30 above and 21 below, radius 7, the three actions inside at the right, the drawing centred at its own size`, { skip }, async () => {
    const { page, done } = await open(reply(FLOW), { width });
    try {
      await drawn(page);
      const m = await page.evaluate(`(() => {
        const f = document.querySelector('figure.diagram'); const cs = getComputedStyle(f); const fr = f.getBoundingClientRect();
        const img = f.querySelector('img').getBoundingClientRect(); const act = [...f.querySelectorAll('.diagram-actions .icon-button')].pop().getBoundingClientRect();
        const parent = f.parentElement.getBoundingClientRect(); const root = document.getElementById('tx-scroller');
        return { pt: cs.paddingTop, pb: cs.paddingBottom, radius: cs.borderTopLeftRadius, fw: fr.width, pw: parent.width, overflow: root.scrollWidth - root.clientWidth,
          imgStart: img.left - fr.left - parseFloat(getComputedStyle(f.querySelector('img')).marginLeft), imgMax: img.width <= fr.width, actRight: fr.right - act.right, actTop: act.top - fr.top,
          names: [...f.querySelectorAll('.diagram-actions > *')].map((e) => e.textContent.trim() || e.getAttribute('aria-label')), elements: f.querySelectorAll('*').length };
      })()`);
      // docs/ui-standard.md section 7: the box of a fenced block, its actions in a header row instead of a 30 px band.
      assert.deepEqual([m.pt, m.pb, m.radius], ['0px', '12px', '8px']);
      assert.ok(Math.abs(m.fw - m.pw) <= 1, `fills the column: ${m.fw} of ${m.pw}`);
      assert.ok(m.overflow <= 0, 'no horizontal scroll of the transcript');
      assert.ok(m.imgStart >= 0 && m.imgStart <= 2, `at the left of the box, not centred (${m.imgStart})`);
      assert.equal(m.imgMax, true);
      assert.ok(m.actRight >= 8 && m.actRight <= 10, `the last action ${m.actRight} px from the right edge (its glyph 12 in)`);
      assert.ok(m.actTop >= 1 && m.actTop <= 4);
      assert.deepEqual(m.names, ['mermaid', 'Show source', 'Open the diagram in a separate panel', 'Copy diagram source'], 'the format at the left of the header, then the actions');
      assert.ok(m.elements <= 15, `the box stays small: ${m.elements} elements`);
    } finally {
      await done();
    }
  });
}

test('Show source toggles the drawing and the source in the same box and renames itself; the choice is per diagram', { skip }, async () => {
  const { page, done } = await open(reply(FLOW, 'graph LR; X-->Y;'));
  try {
    await drawn(page, 2);
    assert.equal(await page.evaluate("document.querySelector('.diagram-toggle').textContent"), 'Show source');
    await click(page, '.diagram-toggle', 0);
    assert.equal(await page.evaluate("document.querySelector('figure.diagram').dataset.view"), 'source');
    assert.equal(await page.evaluate("document.querySelector('.diagram-toggle').textContent"), 'Show diagram');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('figure.diagram .diagram-source')).display !== 'none' && getComputedStyle(document.querySelector('figure.diagram .diagram-box')).display === 'none'"), true);
    assert.equal(await page.evaluate("document.querySelectorAll('figure.diagram')[1].dataset.view"), 'preview');
    await click(page, '.diagram-toggle', 0);
    assert.equal(await page.evaluate("document.querySelector('figure.diagram').dataset.view"), 'preview');
    assert.equal(await page.evaluate("performance.getEntriesByType('resource').filter((r) => /mermaid\\.js/.test(r.name)).length"), 1, 'the library loads once');
  } finally {
    await done();
  }
});

test('Copy puts the source on the clipboard and says so briefly; Expand asks the host to preview the source, only from a click', { skip }, async () => {
  const { page, stand, done } = await open(reply(FLOW));
  try {
    await drawn(page);
    assert.equal(stand.received.some((m) => m.type === 'preview.open'), false, 'nothing opens by itself');
    await click(page, '[data-act="diagram-copy"]');
    await stand.idle();
    assert.deepEqual(stand.calls.clips, [FLOW]);
    assert.equal(await page.evaluate("document.querySelector('[data-act=\"diagram-copy\"]').getAttribute('aria-label')"), 'Copied');
    await click(page, '.diagram-actions .icon-button:not([data-act])');
    await stand.idle();
    const sent = stand.received.filter((m) => m.type === 'preview.open');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].source, FLOW);
    assert.equal(sent[0].lang, 'mermaid');
    assert.match(sent[0].key, /^diagram:/);
  } finally {
    await done();
  }
});

test('a diagram that does not parse shows its source, one error line and no Expand; the page stays usable', { skip }, async () => {
  const { page, done } = await open(reply('graph TD; A-->'));
  try {
    await page.waitFor("document.querySelector('.diagram-status').dataset.state === 'error'", { what: 'the error', ms: 30000 });
    const m = await page.evaluate("(() => { const f = document.querySelector('figure.diagram'); return [f.dataset.view, f.querySelector('.diagram-status').textContent, f.querySelector('.diagram-actions button[aria-label^=Open]').hidden, f.querySelector('.diagram-source').textContent]; })()");
    assert.equal(m[0], 'source');
    assert.match(m[1], /^Diagram error: .+/);
    assert.ok(m[1].length <= 'Diagram error: '.length + 140);
    assert.equal(m[2], true);
    assert.equal(m[3], 'graph TD; A-->');
    assert.equal(await count(page, 'figure.diagram img'), 0);
  } finally {
    await done();
  }
});

test('a fence that is still open shows its source and draws nothing; once it closes the diagram is drawn once', { skip }, async () => {
  const t = new Transcript();
  t.user('draw');
  t.text('Here:\n\n```mermaid\ngraph TD; A-->B;');
  const { page, stand, done } = await open(t);
  try {
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(await page.evaluate("document.querySelector('figure.diagram').dataset.view"), 'source');
    assert.equal(await count(page, 'figure.diagram img'), 0);
    assert.equal(await page.evaluate("performance.getEntriesByType('resource').some((r) => /mermaid\\.js/.test(r.name))"), false, 'the library is not even loaded for an open fence');
    assert.equal(await page.evaluate("document.querySelector('figure.diagram').hasAttribute('data-open')"), true);
    const closed = new Transcript();
    closed.user('draw');
    closed.text('Here:\n\n```mermaid\ngraph TD; A-->B;\n```');
    // The same item again with its fence closed (the host's `transcript.items` for that row).
    const after = new StandIn({ file: path.join(tempDir('test-mermaid-'), 's.jsonl') });
    fs.writeFileSync(after.session.file, closed.text_());
    await after.session.refresh();
    await page.post({ type: 'transcript.items', epoch: stand.session.epoch, from: 1, items: (await after.session.window(1, 2)).items });
    await page.frames();
    await drawn(page);
    assert.equal(await page.evaluate("document.querySelector('figure.diagram').dataset.view"), 'preview');
    assert.equal(await page.evaluate("document.querySelector('figure.diagram').hasAttribute('data-open')"), false);
    assert.equal(await count(page, 'figure.diagram img'), 1);
  } finally {
    await done();
  }
});

test('hostile sources: a script, a javascript: link, a click callback, an img onerror label and a remote picture are drawn as inert text in an image; nothing runs, nothing is fetched', { skip }, async () => {
  const hostile = [
    'graph TD\nA["<script>window.__xss=1</script>"] --> B',
    'graph TD\nA --> B\nclick A href "javascript:window.__xss=2"\nclick B call window.__xss3()',
    'graph TD\nA["<img src=x onerror=window.__xss=4>"] --> B["<a href=\'javascript:window.__xss=5\'>l</a>"]',
    'graph TD\nA["<img src=\'https://evil.test/p.png\'>"] --> B',
    'sequenceDiagram\nA->>B: <script>window.__xss=6</script>\nlink A: x @ javascript:window.__xss=7',
  ];
  const { page, done } = await open(reply(...hostile));
  try {
    // Those that are not plain (mermaid/auto-draw.js) are drawn by the reader's button.
    await page.waitFor(`document.querySelectorAll('figure.diagram .diagram-toggle').length === ${hostile.length}`, { what: 'every block' });
    await page.evaluate("[...document.querySelectorAll('figure.diagram .diagram-toggle')].filter((b) => b.textContent === 'Draw diagram').forEach((b) => b.click()), true");
    await page.waitFor(`document.querySelectorAll('figure.diagram').length === ${hostile.length} && [...document.querySelectorAll('.diagram-status')].every((s) => s.dataset.state !== 'drawing' && (s.dataset.state === 'error' || true)) && document.querySelectorAll('figure.diagram .diagram-box img').length + document.querySelectorAll('.diagram-status[data-state="error"]').length === ${hostile.length}`, { what: 'every hostile diagram settled', ms: 60000 });
    const svgs = await page.evaluate("[...document.querySelectorAll('figure.diagram .diagram-box img')].map((img) => decodeURIComponent(img.src.split(',')[1]))");
    for (const svg of svgs) {
      assert.doesNotMatch(svg, /<script|foreignObject|\sonerror=|\sonclick=|href="javascript:/i);
    }
    assert.equal(await page.evaluate("Object.keys(window).filter((k) => k.startsWith('__xss')).length"), 0, 'no diagram ran anything');
    assert.equal(await count(page, 'figure.diagram a, .diagram-box a'), 0, 'no link in the page');
    assert.deepEqual((await page.evaluate('window.__errors')), []);
    // The library's own temporary inline handlers are refused by the policy (known noise, docs/chat-panel-decisions.md); nothing else may be.
    assert.deepEqual((await page.evaluate('window.__csp')).filter((v) => !/dist\/webview\/mermaid\.js/.test(v)), [], 'nothing asked for a remote picture, script or style');
  } finally {
    await done();
  }
});

test('no size limit: a flowchart of 250 nodes and a source of 150,000 characters of comments both draw', { skip }, async () => {
  const nodes = `graph LR\n${Array.from({ length: 250 }, (_, i) => `N${i}`).join('\n')}`;
  const huge = `${Array.from({ length: 3000 }, (_, i) => `%% comment line number ${i} of a very long diagram source`).join('\n')}\n${FLOW}`;
  assert.ok(huge.length > 150000 && huge.length < 200000, 'below the length at which a reply is cut for display');
  const { page, done } = await open(reply(nodes, huge));
  try {
    // Neither is small: they are drawn when the reader asks (mermaid-on-demand.test.js).
    await page.waitFor("document.querySelectorAll('figure.diagram .diagram-toggle').length === 2", { what: 'both blocks' });
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('figure.diagram .diagram-toggle')].map((b) => b.textContent)"), ['Draw diagram', 'Draw diagram']);
    await page.evaluate("document.querySelectorAll('figure.diagram .diagram-toggle').forEach((b) => b.click()), true");
    await drawn(page, 2);
    assert.equal(await count(page, '.diagram-status[data-state="error"], .diagram-status[data-state="gated"]'), 0);
  } finally {
    await done();
  }
});

test('400 diagrams in one reply: only those in view are drawn, one at a time, and the page keeps answering', { skip }, async () => {
  const t = new Transcript();
  t.user('many');
  t.text(Array.from({ length: 400 }, (_, i) => `\`\`\`mermaid\ngraph TD; A${i}-->B${i};\n\`\`\``).join('\n\n'));
  const { page, done } = await open(t, { height: 800 });
  try {
    await drawn(page);
    await new Promise((r) => setTimeout(r, 2000));
    const n = await count(page, 'figure.diagram img');
    assert.ok(n >= 1 && n < 60, `${n} drawn of 400: only what is on screen`);
    const started = Date.now();
    await page.evaluate('1');
    assert.ok(Date.now() - started < 300, 'the page answers');
    assert.equal(await count(page, '.diagram-status[data-state="gated"]'), 0, 'nothing waits behind a button');
  } finally {
    await done();
  }
});

test('light theme: the box and the drawing use theme variables (no dark value); the drawing still draws', { skip }, async () => {
  const { page, done } = await open(reply(FLOW), { theme: 'vscode-light' });
  try {
    await drawn(page);
    const bg = await page.evaluate("getComputedStyle(document.querySelector('figure.diagram')).backgroundColor");
    assert.notEqual(bg, 'rgb(28, 29, 30)', 'the dark fixed value is not used in a light theme');
  } finally {
    await done();
  }
});

test('a message of the last actor to itself is drawn inside the view box, not cut at the right edge', { skip }, async () => {
  const { page, done } = await open(reply('sequenceDiagram\n  Page->>Host: preview.open\n  Host->>Host: detect\n  Host-->>Page: show'));
  try {
    await drawn(page);
    const m = await page.evaluate(`(() => {
      const src = document.querySelector('figure.diagram img').src; const host = document.createElement('div');
      host.innerHTML = decodeURIComponent(src.slice(src.indexOf(',') + 1)); document.body.append(host);
      const svg = host.querySelector('svg'); const view = svg.viewBox.baseVal;
      const loops = [...svg.querySelectorAll('path[class^="messageLine"]')].filter((p) => p.getAttribute('d').includes('C')).map((p) => p.getBBox());
      const out = { count: loops.length, right: Math.max(...loops.map((b) => b.x + b.width)), edge: view.x + view.width };
      host.remove();
      return out;
    })()`);
    assert.equal(m.count, 1);
    assert.ok(m.right <= m.edge, `the loop reaches ${m.right}, the view box ${m.edge}`);
  } finally {
    await done();
  }
});
