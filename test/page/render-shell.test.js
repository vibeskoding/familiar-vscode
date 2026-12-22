'use strict';
// The shared "Source | Preview" box with a stand-in format, in the panel page at 320 px: the preview, the source, the full view by
// keyboard, Copy, a failure and a fence that is still open. Skipped, with the reason, when no Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const esbuild = require('esbuild');
const browser = require('./browser');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;
let script;

const ENTRY = `
  const { createPage } = require('./src/webview/renderers/registry');
  const { h } = require('./src/webview/dom');
  window.__copied = [];
  const fake = { name: 'fake', trust: 'inline', preview: { render: async (source) => {
    if (source === 'bad') throw new Error('broken input\\nsecond line');
    return { node: h('div', { class: 'drawn', text: 'drawn ' + source }) };
  } } };
  const page = createPage({ t: (key, vars) => (vars ? key + ' ' + vars.message : key), post: () => {}, assets: '', nonce: '', resized: () => {}, colour: () => {},
    copySource: (target) => window.__copied.push(target.closest('figure').source) }, [fake]);
  const host = h('div', { class: 'md' });
  document.getElementById('panel').append(host);
  host.addEventListener('click', (event) => { const t = event.target.closest('[data-act]'); if (t && page.actions[t.dataset.act]) page.actions[t.dataset.act](t); });
  window.__add = (source, open) => {
    const figure = h('figure', { class: 'rnd', 'data-format': 'fake', 'data-kind': 'fake', 'data-open': open }, h('pre', { class: 'rnd-source' }, h('code', { text: source })));
    const item = h('div', {}, figure);
    host.replaceChildren(item);
    page.enhance(item, { i: source });
  };
`;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  const built = esbuild.buildSync({ stdin: { contents: ENTRY, resolveDir: path.resolve(__dirname, '..', '..'), sourcefile: 'shell-harness.js' }, bundle: true, format: 'iife', write: false, logLevel: 'error' });
  script = built.outputFiles[0].text;
  server = await browser.startServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
});

async function open() {
  const page = await browser.openPage(chrome, server, { width: 320, height: 600, theme: 'vscode-dark' });
  await browser.load(page);
  await page.evaluate(`${script}; true`);
  return page;
}

const state = (page) => page.evaluate(`(() => {
  const f = document.querySelector('figure.rnd');
  const shown = (s) => { const e = f.querySelector(s); return Boolean(e) && getComputedStyle(e).display !== 'none'; };
  return { view: f.dataset.view, source: shown('pre.rnd-source'), preview: shown('.rnd-box'), drawn: f.querySelector('.drawn') && f.querySelector('.drawn').textContent,
    toggle: f.querySelector('.rnd-toggle').textContent, expand: !f.querySelector('[aria-label="render.expand"]').hidden, status: f.querySelector('.rnd-status').textContent,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
})()`);

test('a drawn preview, its source, the full view and Copy', { skip }, async () => {
  const page = await open();
  try {
    await page.evaluate("window.__add('<img src=x onerror=alert(1)>'), true");
    await page.waitFor("document.querySelector('.drawn')", { what: 'the drawing' });
    let m = await state(page);
    assert.deepEqual([m.view, m.source, m.preview, m.toggle, m.expand, m.drawn], ['preview', false, true, 'render.showSource', true, 'drawn <img src=x onerror=alert(1)>']);
    assert.equal(m.overflow, 0);
    await page.evaluate("document.querySelector('.rnd-toggle').click(), true");
    m = await state(page);
    assert.deepEqual([m.view, m.source, m.preview, m.toggle], ['source', true, false, 'render.showPreview']);
    await page.evaluate("document.querySelector('[data-act=render-copy]').click(), true");
    assert.deepEqual(await page.evaluate('window.__copied'), ['<img src=x onerror=alert(1)>']);
    await page.evaluate("const b = document.querySelector('[aria-label=\"render.expand\"]'); b.focus(); b.click(); true");
    assert.equal(await page.evaluate("document.querySelector('.rnd-dialog .drawn') !== null && !document.querySelector('.rnd-layer').hidden && document.activeElement.classList.contains('rnd-close')"), true);
    await page.evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true");
    assert.equal(await page.evaluate("document.querySelector('.rnd-layer').hidden && document.activeElement.getAttribute('aria-label')"), 'render.expand');
  } finally {
    await page.close();
  }
});

test('a failure shows the source and the first line of the message; an open fence stays source', { skip }, async () => {
  const page = await open();
  try {
    await page.evaluate("window.__add('bad'), true");
    await page.waitFor("document.querySelector('.rnd-status[data-state=error]')", { what: 'the error' });
    let m = await state(page);
    assert.deepEqual([m.view, m.source, m.status, m.expand], ['source', true, 'render.error broken input', false]);
    await page.evaluate("window.__add('half', ''), true");
    await page.frames();
    m = await state(page);
    assert.deepEqual([m.view, m.source, m.drawn], ['source', true, null]);
  } finally {
    await page.close();
  }
});
