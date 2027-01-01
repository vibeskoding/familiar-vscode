'use strict';
// The viewer tab's tool bar and stepping in a real browser: one row of named icon buttons at any width, what does not fit behind "⋯",
// Previous and Next by button and key, the ends, the states that stand in for content and the keys content keeps for itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanup } = require('../core/helpers');
const browser = require('./browser');
const { startViewers, openViewer } = require('./viewer-server');
const { pngUrl } = require('../support/png');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await startViewers();
  chrome = await browser.launchBrowser(executable);
});
test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

const nav = (at, count, message = true) => ({ at, count, message });
const picture = (more = {}) => ({ type: 'show', id: 'p', lang: '', name: '', source: '', url: pngUrl(400, 200), title: 'Image', nav: nav(2, 5), ...more });
const html = (more = {}) => ({ type: 'show', id: 'h', lang: 'html', name: 'a.html', file: '/work/a.html', source: '<p>page</p>', title: 'a.html', nav: nav(2, 48), ...more });

const button = (name) => `document.querySelector('.dgv-bar [aria-label="${name}"]')`;
const press = (page, name) => page.evaluate(`${button(name)}.click(), true`).then(() => page.frames());
const key = (page, k, target = 'document.body') => page.evaluate(`${target}.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true })), true`).then(() => page.frames());
const names = (page, root) => page.evaluate(`[...document.querySelectorAll('${root} button')].filter((b) => b.getClientRects().length).map((b) => b.getAttribute('aria-label'))`);
const sent = (posted) => posted.filter((m) => m.type !== 'ready');

async function open(message, size = { width: 760, height: 600 }) {
  const viewer = await openViewer(chrome, server, size);
  await viewer.send(message);
  await viewer.page.waitFor("document.querySelector('.dgv-stage').firstElementChild && !document.querySelector('.dgv-note').textContent.startsWith('Render')", { what: 'the content' });
  await viewer.page.frames();
  return viewer;
}

/** The bar is one row: every button on it has the same middle, and nothing goes past its edges. */
async function oneRow(page) {
  const found = await page.evaluate(`(() => {
    const bar = document.querySelector('.dgv-bar');
    const box = bar.getBoundingClientRect();
    const shown = [...bar.querySelectorAll('.dgv-group button')].filter((b) => b.getClientRects().length).map((b) => b.getBoundingClientRect());
    return { middles: new Set(shown.map((r) => Math.round(r.top + r.height / 2))).size, out: shown.filter((r) => r.left < box.left - 0.5 || r.right > box.right + 0.5).length,
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  })()`);
  assert.deepEqual(found, { middles: 1, out: 0, sideways: 0 });
}

test('a picture in a list: icon buttons with names in one row, previous, the place, next, show in chat and the zoom', { skip }, async () => {
  const { page, posted } = await open(picture());
  try {
    assert.deepEqual(await names(page, '.dgv-bar'), ['Previous', 'Next', 'Show in chat', 'Zoom out', '100%, actual size', 'Zoom in', 'Fit']);
    assert.equal(await page.evaluate("[...document.querySelectorAll('.dgv-bar button')].every((b) => b.title === b.getAttribute('aria-label') && b.getAttribute('aria-label'))"), true);
    assert.equal(await page.evaluate("document.querySelector('.dgv-counter [aria-hidden]').textContent"), '2 / 5');
    assert.equal(await page.evaluate("document.querySelector('.dgv-counter .sr-only').textContent"), '2 of 5');
    assert.equal(await page.evaluate('document.activeElement.className'), 'dgv-stage dgv-picture', 'the picture takes the keys');
    await press(page, 'Next');
    await press(page, 'Previous');
    await press(page, 'Show in chat');
    for (const k of ['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', 'Escape']) await key(page, k, "document.querySelector('.dgv-stage')");
    assert.deepEqual(sent(posted), [{ type: 'step', by: 1 }, { type: 'step', by: -1 }, { type: 'message' }, { type: 'step', by: 1 }, { type: 'step', by: -1 }, { type: 'step', by: 1 }, { type: 'step', by: -1 }, { type: 'close' }]);
    await oneRow(page);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
    assert.deepEqual(await page.evaluate('window.__csp'), []);
  } finally {
    await page.close();
  }
});

test('the ends stop without losing the focus; one entry has no step buttons; a zoomed picture keeps the arrows for panning', { skip }, async () => {
  const { page, posted, send } = await open(picture({ nav: nav(1, 2, false) }));
  try {
    const previous = button('Previous');
    assert.equal(await page.evaluate(`${previous}.getAttribute('aria-disabled')`), 'true');
    await press(page, 'Previous');
    await key(page, 'ArrowLeft');
    assert.deepEqual(sent(posted), []);
    await send({ type: 'nav', nav: nav(2, 2, false) });
    assert.equal(await page.evaluate(`${button('Next')}.getAttribute('aria-disabled')`), 'true');
    await send({ type: 'nav', nav: nav(1, 1, false) });
    assert.deepEqual(await names(page, '.dgv-bar'), ['Zoom out', '100%, actual size', 'Zoom in', 'Fit']);
    await send({ type: 'nav', nav: null });
    await key(page, 'ArrowRight');
    assert.deepEqual(sent(posted), []);
    await send(picture({ id: 'wide', url: pngUrl(3000, 200) }));
    await page.waitFor("document.querySelector('.dgv-stage img').naturalWidth === 3000");
    await page.frames();
    await page.evaluate("document.querySelector('.dgv-level').click(), true");
    await key(page, 'ArrowRight', "document.querySelector('.dgv-stage')");
    assert.deepEqual(sent(posted), [], 'the arrow pans');
    await key(page, 'PageDown', "document.querySelector('.dgv-stage')");
    assert.deepEqual(sent(posted), [{ type: 'step', by: 1 }]);
  } finally {
    await page.close();
  }
});

test('at 320 px an HTML file in a long list is still one row: the last actions are behind "⋯", which Escape closes', { skip }, async () => {
  const { page, posted, send } = await open(html(), { width: 320, height: 600 });
  try {
    await page.waitFor("document.querySelector('.dgv-stage iframe')");
    await send({ type: 'nav', nav: nav(12, 48) });
    await oneRow(page);
    const row = await names(page, '.dgv-bar .dgv-group');
    assert.ok(row.includes('More actions'), `${row}`);
    await press(page, 'More actions');
    assert.equal(await page.evaluate(`${button('More actions')}.getAttribute('aria-expanded')`), 'true');
    const hidden = await names(page, '.dgv-menu');
    for (const name of ['Mobile view', 'Desktop view', 'Show source', 'Copy source', 'Open in editor']) assert.ok(row.includes(name) !== hidden.includes(name), `${name} is in one place`);
    assert.equal(hidden.at(-1), 'Open in editor');
    assert.equal(row.includes('Mobile view'), row.includes('Desktop view'), 'the two layouts stay side by side');
    await page.evaluate(`document.querySelector('.dgv-menu button').focus(), true`);
    await key(page, 'Escape', 'document.activeElement');
    assert.equal(await page.evaluate("document.querySelector('.dgv-menu').hidden"), true);
    assert.equal(await page.evaluate('document.activeElement.getAttribute("aria-label")'), 'More actions');
    assert.deepEqual(sent(posted), [], 'Escape closed the menu, not the tab');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 760, height: 600, deviceScaleFactor: 1, mobile: false });
    await page.waitFor(`!${button('More actions')}.getClientRects().length`, { what: 'the row to have room' });
    await oneRow(page);
  } finally {
    await page.close();
  }
});

test('the two layout buttons show which layout is on; the source button shows what it will show', { skip }, async () => {
  const { page } = await open(html({ nav: null }));
  try {
    await page.waitFor("document.querySelector('.dgv-stage iframe')");
    const pressed = () => page.evaluate(`[${button('Mobile view')}, ${button('Desktop view')}].map((b) => b.getAttribute('aria-pressed'))`);
    assert.deepEqual(await pressed(), ['false', 'true']);
    await press(page, 'Mobile view');
    assert.deepEqual(await pressed(), ['true', 'false']);
    await press(page, 'Mobile view');
    assert.deepEqual(await pressed(), ['true', 'false'], 'pressing the chosen one changes nothing');
    await press(page, 'Show source');
    assert.equal(await page.evaluate(`${button('Show preview')}.getClientRects().length`), 1);
    assert.equal(await page.evaluate(`${button('Mobile view')}.getClientRects().length`), 0);
  } finally {
    await page.close();
  }
});

test('a file outside the project waits for Show; a gone one is said; a note is quiet', { skip }, async () => {
  const { page, posted, send } = await open({ type: 'show', id: 'f', lang: '', name: 'far.png', source: '', title: 'far.png', state: 'ask', nav: nav(3, 4) });
  try {
    const stage = () => page.evaluate("document.querySelector('.dgv-stage').textContent");
    assert.equal(await stage(), 'far.png is outside the project.Show');
    assert.deepEqual(await names(page, '.dgv-bar'), ['Previous', 'Next', 'Show in chat']);
    await page.evaluate("document.querySelector('.dgv-stage button').click(), true");
    await page.frames();
    assert.deepEqual(sent(posted), [{ type: 'allow' }]);
    await send({ type: 'show', id: 'g', lang: '', name: 'old.png', source: '', title: 'old.png', state: 'gone', nav: nav(1, 1, false) });
    assert.equal(await stage(), 'old.png: not found');
    await send({ type: 'show', id: 'u', lang: '', name: 'x.bin', source: '', title: 'x.bin', state: 'unreadable', nav: null });
    assert.equal(await stage(), 'x.bin cannot be shown.');
    await send(picture({ note: 'page.html: not found' }));
    assert.equal(await page.evaluate("document.querySelector('.dgv-hint').textContent"), 'page.html: not found');
    await send(picture({ id: 'q' }));
    assert.equal(await page.evaluate("document.querySelector('.dgv-hint').textContent"), '');
    await send(picture({ id: 'bad', url: 'https://example.test/x.png' }));
    await page.waitFor("document.querySelector('.dgv-note').textContent.startsWith('This image cannot be shown')", { what: 'the refusal of a remote address' });
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage img')"), null);
  } finally {
    await page.close();
  }
});
