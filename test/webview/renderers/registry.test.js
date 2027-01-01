'use strict';
// The registry's Node side (fences and fallback), the queue and the rules every format folder keeps.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { FORMATS, fenceHtml, formatFor } = require('../../../src/webview/renderers/registry');
const { createQueue, inSlices } = require('../../../src/webview/renderers/queue');
const { createRenderer, escapeHtml } = require('../../../src/webview/markdown');
const { COPY } = require('../../../src/core/panel-copy');

const ROOT = path.resolve(__dirname, '../../../src/webview/renderers');
const folders = fs.readdirSync(ROOT, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
const ctx = (lang, text = 'x', closed = true) => ({ lang, info: lang, text, raw: '', closed, t: (key) => key, escapeHtml });

test('every folder is listed in the registry under its own name, with a trust level', () => {
  assert.deepEqual(FORMATS.map((f) => f.name).sort(), [...folders].sort());
  for (const format of FORMATS) assert.ok(['inline', 'click', 'never'].includes(format.trust), format.name);
});

test('a fence no format draws falls back to the code box; mermaid gets its placeholder', () => {
  for (const lang of ['', 'python', 'constructor', '__proto__']) assert.equal(fenceHtml(ctx(lang, '<b>')), undefined, lang);
  assert.match(fenceHtml(ctx('mermaid', '<b>', false)), /^<figure class="diagram" data-lang="mermaid" data-open><pre class="diagram-source"><code>&lt;b&gt;<\/code>/);
});

test('a format with a preview gets the shared placeholder, escaped; a fence in a container language is found by its content', () => {
  const drawio = { name: 'drawio', detect: require('../../../src/webview/renderers/drawio/detect'), trust: 'inline', preview: { render: async () => ({}) } };
  const html = fenceHtml(ctx('xml', '<mxfile><script>'), [drawio]);
  assert.equal(html, '<figure class="rnd" data-lang="xml" data-format="drawio" data-kind="drawio"><pre class="rnd-source"><code>&lt;mxfile&gt;&lt;script&gt;</code></pre></figure>\n');
  assert.equal(fenceHtml(ctx('xml', '<project/>'), [drawio]), undefined);
  assert.equal(fenceHtml(ctx('drawio'), [{ ...drawio, trust: 'never' }]), undefined);
  assert.equal(formatFor({ name: 'a.drawio' }, [drawio]).kind, 'drawio');
  assert.equal(formatFor({ name: 'a.txt' }, [drawio]), undefined);
});

test('a ```html fence starts as escaped source in a box that can show it, never as markup', () => {
  const html = createRenderer((key) => key)('```html\n<img src=x onerror=alert(1)>\n```');
  assert.match(html, /^<figure class="code rnd wrap" data-lang="html" data-format="html" data-kind="html"><figcaption class="code-head">.*<pre class="code-body" tabindex="0"><code>&lt;img/s);
  assert.doesNotMatch(html, /<img|<iframe/);
});

test('every format string is in the panel copy and starts with its folder prefix', () => {
  for (const name of folders) {
    const strings = require(`../../../src/core/render-strings/${name}`);
    for (const [key, value] of Object.entries(strings)) {
      assert.ok(key.startsWith(`render.${name}.`), key);
      assert.equal(COPY[key], value);
    }
  }
});

/**
 * The one file exempt from the markup rule, by its path and for one use: it parses an HTML source and writes it back as the document of the
 * sandboxed frame, never as part of a page of ours. The frame's sandbox and policy are the safety, not the parser (D-HTML).
 */
const FRAMED = path.join('html', 'document.js');

test('no format builds markup from content, asks the network or evaluates a string; only the HTML view parses, for its frame', () => {
  const files = fs.readdirSync(ROOT, { recursive: true }).filter((f) => f.endsWith('.js'));
  const importers = [];
  for (const file of files) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|\bfetch\(|XMLHttpRequest|WebSocket/, file);
    if (file !== FRAMED) assert.doesNotMatch(source, /outerHTML|DOMParser/, file);
    if (/require\('\.\/document'\)|html\/document/.test(source)) importers.push(file);
  }
  // `./document` of the registry is the folder of document cards, not this file.
  assert.deepEqual(importers.filter((f) => f !== 'registry.js'), [path.join('html', 'index.js')]);
  const frame = fs.readFileSync(path.join(ROOT, 'html', 'frame.js'), 'utf8');
  assert.match(frame, /sandbox: ''/);
  assert.doesNotMatch(frame, /allow-scripts|allow-same-origin/);
});

test('the renderer styles hold no literal colour', () => {
  for (const file of fs.readdirSync(ROOT, { recursive: true }).filter((f) => f.endsWith('.css'))) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), 'utf8'), /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/, file);
  }
});

test('the queue runs one job at a time, in order, and a failure does not stop it', async () => {
  const { run } = createQueue();
  const seen = [];
  const job = (name, fail) => async () => {
    seen.push(`start ${name}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    seen.push(`end ${name}`);
    if (fail) throw new Error(name);
    return name;
  };
  const first = run(job('a', true));
  const second = run(job('b'));
  await assert.rejects(first, /a/);
  assert.equal(await second, 'b');
  assert.deepEqual(seen, ['start a', 'end a', 'start b', 'end b']);
});

test('a job that never settles stops holding the queue after the stall time', async () => {
  const { run } = createQueue({ stallMs: 20 });
  run(() => new Promise(() => {}));
  assert.equal(await run(() => 'next'), 'next');
});

test('inSlices does every index, none for an empty list, and stops when the target is gone', async () => {
  let clock = 0;
  const now = () => (clock += 3);
  const done = [];
  assert.equal(await inSlices(10, (i) => done.push(i), { now }), true);
  assert.deepEqual(done, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(await inSlices(0, () => assert.fail('no index'), { now }), true);
  const some = [];
  assert.equal(await inSlices(100, (i) => some.push(i), { now, alive: () => false }), false);
  assert.ok(some.length < 100);
});
