'use strict';
// Every Mermaid diagram type the bundled library draws, with the page's own library options (diagram-theme.js `libraryOptions`, renderers/mermaid/theme.js) and the
// token values of the dark and light kinds: the key fills and strokes of the drawn SVG are the token colours, no library default colour is left, nothing
// is fetched and text on bars and slices reaches 4.5:1.
// The drawing is inserted in a plain page (no policy) so that its own style text applies and the computed colours can be read.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const { SAMPLES } = require('./diagram-samples');
const { libraryOptions } = require('../../src/webview/diagram-theme');
const { extendOptions } = require('../../src/webview/renderers/mermaid/theme');
const { contrast } = require('../../src/webview/diagram-colour');
const { readerFor } = require('../webview/diagram-kinds');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

/** Types whose colours the library draws partly from its own fixed palette that no theme variable reaches (sankey nodes, the C4 boxes, the event modelling boxes, the icon tiles of architecture, the cliff of cynefin). */
const FIXED_SCALE = Object.freeze(['sankey', 'c4', 'eventmodeling', 'architecture', 'cynefin', 'wardley']);
/** Registered ids that are no diagram a reply writes: the error drawing, the older detectors of a type that has a newer one, and the ELK layout variant of the flowchart. */
const NOT_DIAGRAMS = Object.freeze(['error', '---', 'flowchart-elk', 'flowchart', 'class', 'state']);
/** Types that write their labels in a foreign object even without HTML labels. */
const FOREIGN = Object.freeze(['journey', 'eventmodeling']);
/** Library defaults of the base theme that must not survive in a drawing. */
const DEFAULTS = Object.freeze(['#ececff', '#9370db', '#fff4dd', '#eaeaea', '#cde498', '#cdffb2', '#ffffde', '#aaaa33', '#8a90dd']);

/** What must be painted by each type, as token names (the same reader gives the expected hex). */
const EXPECT = Object.freeze({
  flowchart: ['dg-node-fill', 'dg-node-border'],
  sequence: ['dg-node-fill', 'dg-signal'],
  class: ['dg-node-fill', 'dg-node-border'],
  state: ['dg-node-fill', 'dg-node-border'],
  er: ['dg-node-fill', 'dg-node-border'],
  gantt: ['dg-bar-fill', 'dg-bar-border', 'dg-bar-done-fill', 'dg-bar-done-border', 'dg-bar-active-fill', 'dg-crit-fill', 'dg-crit-border', 'dg-grid', 'dg-section-fill', 'dg-today'],
  pie: ['dg-s1', 'dg-s2', 'dg-s3'],
  journey: ['dg-s1', 'dg-s2', 'dg-bar-border'],
  timeline: ['dg-s1', 'dg-s2', 'dg-s3'],
  gitGraph: ['dg-s1'],
  quadrant: ['dg-s1', 'dg-s2', 'dg-s3', 'dg-s4', 'dg-bar-border'],
  xychart: ['dg-bar-border', 'dg-today'],
  requirement: ['dg-node-fill'],
});

const hex = (rgb) => {
  if (/^rgba\(.*,\s*0\)$/.test(rgb)) return 'transparent';
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(rgb);
  return m ? `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : rgb;
};

/** The gantt sample with today inside its range, so the today line is drawn. */
function ganttToday() {
  const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  return `gantt\n  title Release plan\n  dateFormat YYYY-MM-DD\n  axisFormat %d\n  todayMarker on\n  section Build\n  Design :done, d1, ${day(-6)}, 5d\n  Code :active, c1, after d1, 6d\n  Ship :crit, s1, after c1, 3d\n  Launch :milestone, m1, after s1, 0d\n  section QA\n  Test :t1, after c1, 4d`;
}

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
});

/** Draw `source` with the options of `kind` and read the SVG back: its text, the painted colours, and pairs of fill and text colours. */
async function draw(page, kind, source) {
  const options = extendOptions(libraryOptions(readerFor(kind), kind === 'dark'), readerFor(kind));
  const out = await page.evaluate(`(async () => {
    const m = globalThis.mermaid;
    m.initialize(${JSON.stringify(options)});
    try { await m.parse(${JSON.stringify(source)}); } catch (e) { return { error: String(e.message).split('\\n')[0] }; }
    const { svg } = await m.render('t' + Math.random().toString(36).slice(2), ${JSON.stringify(source)});
    const host = document.createElement('div');
    host.innerHTML = svg;
    document.body.append(host);
    const painted = new Set();
    const textual = new Set(['text', 'tspan']);
    for (const el of host.querySelectorAll('svg *')) {
      if (el.closest('defs, symbol') || el.tagName === 'title') continue;
      const cs = getComputedStyle(el);
      const kind = textual.has(el.tagName) ? 'text' : 'shape';
      if (cs.fill && cs.fill !== 'none') painted.add(kind + '-fill ' + cs.fill);
      if (cs.stroke && cs.stroke !== 'none' && parseFloat(cs.strokeWidth) > 0) painted.add(kind + '-stroke ' + cs.stroke);
    }
    const color = (el, prop) => getComputedStyle(el)[prop];
    const pairs = [...host.querySelectorAll('rect.task')].filter((r) => !/milestone/.test(r.getAttribute('class'))).map((r) => ({ fill: color(r, 'fill'), text: host.querySelector('[id="' + r.id + '-text"]') })).filter((p) => p.text && getComputedStyle(p.text).fill);
    const bars = pairs.map((p) => p.fill);
    const barText = pairs.map((p) => color(p.text, 'fill'));
    const slices = [...host.querySelectorAll('path.pieCircle')].map((p) => color(p, 'fill'));
    const sliceText = [...host.querySelectorAll('text.slice')].map((t) => color(t, 'fill'));
    const todayStroke = [...host.querySelectorAll('.today')].map((t) => color(t, 'stroke'));
    const taskStroke = [...host.querySelectorAll('rect.task')].map((t) => color(t, 'stroke-width'));
    const remote = /url\\(\\s*['"]?https?:|@import|<image|@font-face|xlink:href="https?:/i.test(svg);
    const foreign = /<foreignObject/i.test(svg);
    host.remove();
    return { painted: [...painted], bars, barText, slices, sliceText, todayStroke, taskStroke, remote, foreign, size: svg.length };
  })()`);
  return out;
}

async function pageWithLibrary() {
  const page = await browser.openPage(chrome, server, { width: 900, height: 700, theme: 'vscode-dark' });
  await page.evaluate(`new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = ${JSON.stringify(`${server.origin}/dist/webview/mermaid.js`)}; s.onload = resolve; s.onerror = reject; document.head.append(s); })`);
  return page;
}

for (const kind of ['dark', 'light']) {
  test(`${kind} kind: every supported type draws with the token colours, no library default and nothing remote`, { skip }, async () => {
    const read = readerFor(kind);
    const problems = [];
    const check = (ok, message) => { if (!ok) problems.push(message); };
    const page = await pageWithLibrary();
    try {
      for (const [name, sample] of Object.entries(SAMPLES)) {
        const source = name === 'gantt' ? ganttToday() : sample;
        const result = await draw(page, kind, source);
        check(result.error === undefined, `${name} draws: ${result.error}`);
        if (result.error) continue;
        check(result.remote === false, `${name}: nothing remote, no foreign object, no font file`);
        const shapes = result.painted.filter((p) => p.startsWith('shape')).map((p) => hex(p.split(' ').slice(1).join(' ')));
        const colours = new Set(result.painted.map((p) => hex(p.split(' ').slice(1).join(' '))));
        for (const token of EXPECT[name] || []) check(colours.has(read(token).toLowerCase()), `${kind} ${name}: ${token} ${read(token)} is painted; found ${[...colours].join(' ')}`);
        for (const bad of DEFAULTS) check(!colours.has(bad), `${kind} ${name}: the library default ${bad} is left`);
        if (!FIXED_SCALE.includes(name)) {
          check(!colours.has('#ff0000'), `${kind} ${name}: pure red is painted`);
          // Library black (and in a dark theme white) is never a shape colour; text may be white on a dark fill in a light theme.
          for (const bad of kind === 'dark' ? ['#000000', '#ffffff'] : ['#000000']) check(!shapes.includes(bad) && !(kind === 'dark' && colours.has(bad)), `${kind} ${name}: ${bad} (library black or white) is painted`);
        }
        check(!result.foreign || FOREIGN.includes(name), `${name}: a foreign object (only some types write text in one: in an image, sanitised by the strict level)`);
        if (name === 'gantt') {
          result.bars.forEach((fill, i) => check(contrast(hex(fill), hex(result.barText[i])) >= 4.5, `${kind} gantt bar ${i}: ${hex(fill)} with ${hex(result.barText[i])}`));
          check(result.bars.length >= 4);
          check(result.taskStroke.every((w) => w === '2px'), 'bars have the 2 px border');
          check(result.todayStroke.length > 0 && result.todayStroke.every((c) => hex(c) === read('dg-today').toLowerCase()), `the today line: ${result.todayStroke}`);
        }
        if (name === 'pie') {
          result.slices.forEach((fill, i) => check(contrast(hex(fill), hex(result.sliceText[i])) >= 4.5, `${kind} pie slice ${i}`));
          assert.equal(result.slices.length, 3);
        }
      }
    } finally {
      await page.close();
    }
    assert.deepEqual(problems, []);
  });
}

test('the samples cover every diagram type the bundled library detects', { skip }, async () => {
  const page = await pageWithLibrary();
  try {
    // The first parse registers the diagrams; detectType alone does not.
    await page.evaluate(`globalThis.mermaid.parse(${JSON.stringify(SAMPLES.pie)}).then(() => true)`);
    const found = await page.evaluate(`Promise.all(${JSON.stringify(Object.values(SAMPLES))}.map((s) => globalThis.mermaid.detectType(s)))`);
    const registered = await page.evaluate('globalThis.mermaid.getRegisteredDiagramsMetadata().map((d) => d.id)');
    const missing = registered.filter((id) => !found.includes(id) && !NOT_DIAGRAMS.includes(id));
    assert.deepEqual(missing, []);
  } finally {
    await page.close();
  }
});
