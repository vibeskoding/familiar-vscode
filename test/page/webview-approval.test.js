'use strict';
// Findings from the screenshot work of 2026-12-23: a call that waits for permission is not shown as done, a long folder on an approval card is
// cut from the middle, and a tall card never lays its choices over "Open in editor". Skipped, with the reason, when no Chrome is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { startFullServer } = require('./full-page');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await startFullServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

async function open(t, { width = 600, height = 700, live = true } = {}) {
  const file = path.join(tempDir('test-approval-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, live, working: null });
  const page = await browser.openPage(chrome, server, { width, height, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.frames();
  return page;
}

const read = (page, expression) => page.evaluate(expression);
const HEAD = "(() => { const g = document.querySelector('.tx-item.group'); return [g.dataset.state, g.querySelector('.mark').dataset.state, g.querySelector('.sentence').textContent, (g.querySelector('.group-head .figs') || {}).textContent || '', g.querySelector('.group-head .suffix').textContent]; })()";

test('an edit that still waits for permission is pending, not an edited file, until its result arrives', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  const e = t.tool('Edit', { file_path: '/w/repo/a.js', old_string: 'a', new_string: 'b' });
  const page = await open(t);
  try {
    assert.deepEqual(await read(page, HEAD), ['waiting', 'waiting', 'Waiting to run a call', '', '']);
    await read(page, "document.querySelector('.group-head').getAttribute('aria-expanded') === 'true' || document.querySelector('.group-head').click(), true");
    await page.frames();
    assert.equal(await read(page, "document.querySelector('.tx-item.group .row').dataset.state"), 'waiting');
    assert.deepEqual(await read(page, 'window.__errors'), []);
  } finally { await page.close(); }
  t.result(e.id, 'ok', { extra: { toolUseResult: { structuredPatch: [{ oldStart: 1, newStart: 1, lines: ['-a', '+b'] }] } } });
  const done = await open(t);
  try {
    assert.deepEqual(await read(done, HEAD), ['done', 'done', 'Edited a file', '+1−1', '']);
  } finally { await done.close(); }
});

const long = `~/Developer/${'a-rather-long-folder-name/'.repeat(6)}the-project`;
const rows = Array.from({ length: 12 }, (_, k) => ({ k: '+', text: `const line${k} = ${k};` }));
const CARD = { id: '17660000000000000001-1', kind: 'permission', toolName: 'Edit', state: 'pending', t: 1766000000000, subject: 'a.js', title: 'Make this change to a.js?', input: `${long}/a.js\n${'x\n'.repeat(12)}`, canOpen: true, partial: true, risks: ['Outside the project'], meta: { file: 'a.js', folder: long, added: '+12' }, preview: { rows, more: 3 }, options: [{ key: 'once', label: 'Allow once' }, { key: 'session', label: 'Allow and edit freely for this session' }, { key: 'no', label: 'Deny' }, { key: 'tell', label: 'Deny and say what to do instead…' }], fields: [] };

/** The box of each element that can be pressed or read, and whether it is the thing on top at its own middle. */
const HIT = (selector) => `(() => { const e = document.querySelector(${JSON.stringify(selector)}); const r = e.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { top: r.top, bottom: r.bottom, hit: Boolean(at) && (e === at || e.contains(at)) }; })()`;

for (const [width, height] of [[600, 700], [320, 700], [900, 900]]) {
  test(`a tall approval card at ${width}x${height}: the body scrolls by itself above the choices, nothing covers Open in editor, the folder is cut in the middle`, { skip }, async () => {
    const t = new Transcript();
    t.user('go');
    t.text('ok');
    const page = await open(t, { width, height });
    try {
      await page.post(protocol.message('card.upsert', { card: CARD }));
      await page.frames();
      await page.frames();
      if (process.env.FAMILIAR_SHOTS_DIR) {
        const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(process.env.FAMILIAR_SHOTS_DIR, `approval-${width}x${height}.png`), Buffer.from(data, 'base64'));
      }
      const open_ = await read(page, HIT('.crd-actions .crd-btn'));
      const first = await read(page, HIT('.crd-option[data-key="once"]'));
      const last = await read(page, HIT('.crd-option[data-key="tell"]'));
      const risk = await read(page, HIT('.crd-risk'));
      assert.ok(open_.hit && risk.hit && first.hit && last.hit, `all reachable and uncovered: ${JSON.stringify({ open: open_, risk, first, last })}`);
      assert.ok(risk.bottom <= first.top + 1, 'the risk line is above the choices');
      assert.ok(open_.bottom <= first.top + 1, 'Open in editor is above the choices');
      assert.equal(await read(page, "(() => { const s = document.querySelector('.crd-scroll'); return getComputedStyle(s).overflowY === 'auto' && s.scrollHeight > s.clientHeight; })()"), true, 'the body has its own scroll');
      const folder = await read(page, "(() => { const m = document.querySelector('.crd-meta'); const name = m.querySelector('.dir-name'); const parent = m.querySelector('.dir-parent'); const box = m.getBoundingClientRect(); return { name: name.textContent, whole: parent.textContent + name.textContent, nameCut: name.scrollWidth > name.clientWidth, parentCut: parent.scrollWidth > parent.clientWidth, inside: name.getBoundingClientRect().right <= box.right + 1, title: m.title }; })()");
      assert.deepEqual(folder, { name: 'the-project', whole: long, nameCut: false, parentCut: true, inside: true, title: long });
      assert.deepEqual(await read(page, 'window.__errors'), []);
    } finally { await page.close(); }
  });
}
