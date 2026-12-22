'use strict';
// Opening or closing a row never moves what the reader looks at: the header that was clicked stays at the same screen position in every
// frame (within 1 px), whether it is above, in or below the view, and a list stuck to the latest end keeps its last line fully in view.
// The browser's own scroll anchoring is off (overflow-anchor: none), so the list's own correction does all of it. Real browser, every frame recorded.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { Transcript } = require('../core/transcript-fixture');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const TOLERANCE_PX = 1;
const FRAMES = 30;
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

function transcript(turns) {
  const t = new Transcript();
  for (let i = 0; i < turns; i += 1) {
    t.user(`Question ${i}`);
    const c = t.tool('Bash', { command: `echo ${i}` });
    t.result(c.id, `line one of ${i}\n${'more output of the command\n'.repeat(12)}`);
    t.text(`Answer ${i}\n\n${'Some more text of the answer. '.repeat(20)}`);
  }
  return t;
}

async function open(t, height = 500) {
  const file = path.join(tempDir('test-anchor-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width: 1000, height });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0");
  await page.frames();
  return { page, done: () => page.close() };
}

/** Records, after every frame, where the header `selector` of item `item` is on screen and how far the view is from the end. */
const RECORDER = (item, selector) => `(() => {
  const s = document.getElementById('tx-scroller');
  const out = window.__anchor = { tops: [], ends: [], frames: 0, running: true };
  const sample = () => {
    const head = document.querySelector('.tx-item[data-i="${item}"] ${selector}');
    out.tops.push(head ? head.getBoundingClientRect().top : null);
    out.ends.push(s.scrollHeight - s.scrollTop - s.clientHeight);
  };
  sample();
  const tick = () => { setTimeout(sample, 0); out.frames += 1; if (out.running && out.frames < ${FRAMES}) requestAnimationFrame(tick); else out.running = false; };
  requestAnimationFrame(tick);
  return true;
})()`;

/** Click the header, record the frames that follow, resolve the recording. */
async function toggle(page, item, selector, watched = item) {
  await page.evaluate(RECORDER(watched, selector.startsWith('.row') ? selector : '.group-head'));
  await page.evaluate(`document.querySelector('.tx-item[data-i="${item}"] ${selector}').click(), true`);
  await page.waitFor('window.__anchor.running === false', { what: 'the frames', ms: 5000 });
  return page.evaluate('window.__anchor');
}

const spread = (tops) => Math.max(...tops) - Math.min(...tops);

/** The item index of the first group header that is wholly above the view, in it, or below it; -1 when none is drawn there. */
const find = (page, where) => page.evaluate(`(() => {
  const v = document.getElementById('tx-scroller').getBoundingClientRect();
  const heads = [...document.querySelectorAll('.tx-item.group .group-head')];
  const at = (h) => { const r = h.getBoundingClientRect(); return r.bottom <= v.top ? 'above' : r.top >= v.bottom ? 'below' : r.top >= v.top && r.bottom <= v.bottom ? 'in' : 'edge'; };
  const found = ${JSON.stringify(where)} === 'above' ? heads.filter((h) => at(h) === 'above').pop() : heads.find((h) => at(h) === ${JSON.stringify(where)});
  return found ? Number(found.closest('.tx-item').dataset.i) : -1;
})()`);

/**
 * `find`, and when the screen has no such header (a tall reply fills the view, whatever the fixture's heights) scroll on by 150 px and look again, so the
 * test does not depend on where a long item happens to start.
 */
async function pick(page, where) {
  for (let step = 0; step < 40; step += 1) {
    const item = await find(page, where);
    if (item >= 0) return item;
    await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop += 150; return true; })()");
    await page.waitFor("[...document.querySelectorAll('#tx-rows > .tx-item')].every((e) => e.dataset.filled)", { what: 'the screen' });
    await page.frames();
  }
  return -1;
}

for (const where of ['above', 'in', 'below']) {
  test(`a group header ${where} the view keeps its screen position in every frame, opening and closing`, { skip }, async () => {
    const { page, done } = await open(transcript(40));
    try {
      await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight * 0.5; return true; })()");
      await page.waitFor("[...document.querySelectorAll('#tx-rows > .tx-item')].every((e) => e.dataset.filled)", { what: 'the screen' });
      await page.frames();
      const item = await pick(page, where);
      assert.ok(item >= 0, `a drawn header ${where} the view`);
      // A header wholly above the view cannot be clicked by a reader: what the reader looks at (the first group header in the view) stays instead.
      const watched = where === 'above' ? await pick(page, 'in') : item;
      assert.ok(watched >= 0, 'a header to watch');
      for (const direction of ['open', 'close']) {
        const rec = await toggle(page, item, '.group-head', watched);
        const tops = rec.tops.filter((t) => t !== null);
        assert.equal(tops.length, rec.tops.length, `${direction}: the header stays drawn`);
        assert.ok(spread(tops) <= TOLERANCE_PX, `${direction}: the header moved by ${spread(tops).toFixed(1)} px: ${JSON.stringify(rec.tops.slice(0, 8))}`);
        const expanded = await page.evaluate(`document.querySelector('.tx-item[data-i="${item}"] .group-head').getAttribute('aria-expanded')`);
        assert.equal(expanded, direction === 'open' ? 'true' : 'false', `the group did ${direction}`);
      }
    } finally {
      await done();
    }
  });
}

test('a tool row opened inside an open group keeps its chevron where it was, in every frame', { skip }, async () => {
  const { page, done } = await open(transcript(40));
  try {
    await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight * 0.5; return true; })()");
    await page.waitFor("[...document.querySelectorAll('#tx-rows > .tx-item')].every((e) => e.dataset.filled)", { what: 'the screen' });
    await page.frames();
    const item = await pick(page, 'in');
    assert.ok(item >= 0, 'a drawn header in the view');
    await toggle(page, item, '.group-head');
    await page.waitFor(`document.querySelector('.tx-item[data-i="${item}"] .row .chev')`, { what: 'a row inside the group' });
    for (const direction of ['open', 'close']) {
      const rec = await toggle(page, item, '.row .chev');
      assert.ok(spread(rec.tops) <= TOLERANCE_PX, `${direction}: the chevron moved by ${spread(rec.tops).toFixed(1)} px: ${JSON.stringify(rec.tops.slice(0, 8))}`);
    }
  } finally {
    await done();
  }
});

test('stuck to the latest end, opening a group keeps its header where it was and closing it ends at the end with the last line fully in view', { skip }, async () => {
  const { page, done } = await open(transcript(40));
  try {
    await page.waitFor("(() => { const s = document.getElementById('tx-scroller'); return s.scrollHeight - s.scrollTop - s.clientHeight <= 1; })()", { what: 'the end' });
    const item = await page.evaluate("(() => { const v = document.getElementById('tx-scroller').getBoundingClientRect(); const h = [...document.querySelectorAll('.tx-item.group .group-head')].filter((x) => x.getBoundingClientRect().top >= v.top).pop(); return Number(h.closest('.tx-item').dataset.i); })()");
    const opened = await toggle(page, item, '.group-head');
    assert.ok(spread(opened.tops) <= TOLERANCE_PX, `open: the header moved by ${spread(opened.tops).toFixed(1)} px: ${JSON.stringify(opened.tops.slice(0, 8))}`);
    const closed = await toggle(page, item, '.group-head');
    assert.ok(Math.abs(closed.ends[closed.ends.length - 1]) <= TOLERANCE_PX, `close: the last line is fully in view at the end: ${JSON.stringify(closed.ends.slice(-4))}`);
    await page.waitFor("document.getElementById('tx-latest').hidden", { what: 'the stick back' });
  } finally {
    await done();
  }
});

test('a picture that loads late above the view does not move the rows in view', { skip }, async () => {
  const { page, done } = await open(transcript(40));
  try {
    await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight * 0.5; return true; })()");
    await page.waitFor("[...document.querySelectorAll('#tx-rows > .tx-item')].every((e) => e.dataset.filled)", { what: 'the screen' });
    await page.frames();
    const item = await pick(page, 'in');
    // A row above the view grows by itself (as a late picture or a diagram does): no click, no refresh.
    await page.evaluate(RECORDER(item, '.group-head'));
    // The growth happens inside an animation frame, as a picture's load does: a sample taken between a change and the frame that corrects it would show a state that is never painted.
    await page.evaluate(`new Promise((done) => requestAnimationFrame(() => {
      const rows = [...document.querySelectorAll('#tx-rows > .tx-item')];
      const v = document.getElementById('tx-scroller').getBoundingClientRect();
      const above = rows.filter((r) => r.getBoundingClientRect().bottom < v.top).pop();
      const mine = document.querySelector('.tx-item[data-i="${item}"]');
      const before = [above.getBoundingClientRect().height, mine.getBoundingClientRect().top];
      above.style.paddingBottom = '180px';
      window.__grew = [before[0], above.getBoundingClientRect().height, Number(above.dataset.i) < ${item}, before[1], mine.getBoundingClientRect().top];
      done(true);
    }))`);
    await page.waitFor('window.__anchor.running === false', { what: 'the frames', ms: 5000 });
    const rec = await page.evaluate('window.__anchor');
    const grew = await page.evaluate('window.__grew');
    assert.ok(grew[1] - grew[0] >= 100, `the row above grew: ${grew}`);
    assert.ok(spread(rec.tops) <= TOLERANCE_PX, `the header moved by ${spread(rec.tops).toFixed(1)} px: ${JSON.stringify(rec.tops.slice(0, 8))}`);
  } finally {
    await done();
  }
});

// A real picture, decoded whenever the browser gets to it, on a slowed CPU. The state that is painted is the one after the frame's layout, resize
// observers and scroll corrections have all run: a resize observer made after the list's own is called after it in the same frame, so it
// sees exactly that state (a sample taken in a timer between a change and its frame would see a state that is never painted).
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAIAAAA8r+mnAAAAQ0lEQVR4nA3LQQHAQAwCQZxEClIiBSm3TpASK+38RxIjLFZEPFFxQjJjbNbEPFNzRgoTHDYkvNBw+UeZ4rIl5ZWWKx+03y3N8IcT5wAAAABJRU5ErkJggg==';
const LOADS = 12;
const CPU_SLOWDOWN = 4;

test(`a picture that decodes late above the view, ${LOADS} times on a CPU slowed ${CPU_SLOWDOWN}x, never moves the header in view in the frame it changes the height`, { skip }, async () => {
  const { page, done } = await open(transcript(40));
  try {
    await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight * 0.5; return true; })()");
    await page.waitFor("[...document.querySelectorAll('#tx-rows > .tx-item')].every((e) => e.dataset.filled)", { what: 'the screen' });
    await page.frames();
    await new Promise((r) => setTimeout(r, 500));
    const item = await pick(page, 'in');
    await page.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
    await page.evaluate(`(() => {
      const v = document.getElementById('tx-scroller').getBoundingClientRect();
      const head = document.querySelector('.tx-item[data-i="${item}"] .group-head');
      window.__baseline = head.getBoundingClientRect().top;
      window.__seen = [];
      const watch = new ResizeObserver(() => window.__seen.push(head.getBoundingClientRect().top));
      [...document.querySelectorAll('#tx-rows > .tx-item')].filter((r) => r.getBoundingClientRect().bottom < v.top).forEach((r) => watch.observe(r, { box: 'border-box' }));
      return true;
    })()`);
    for (let k = 0; k < LOADS; k += 1) {
      const grew = await page.evaluate(`new Promise((done) => {
        const v = document.getElementById('tx-scroller').getBoundingClientRect();
        const rows = [...document.querySelectorAll('#tx-rows > .tx-item')].filter((r) => r.getBoundingClientRect().bottom < v.top);
        const above = rows[rows.length - 1 - (${k} % 3)];
        const before = above.getBoundingClientRect().height;
        const old = above.querySelector('img.late');
        if (old) old.remove();
        const img = new Image();
        img.className = 'late';
        img.style.cssText = 'display:block;width:' + (200 + ${k} * 20) + 'px';
        img.onload = () => setTimeout(() => done(above.getBoundingClientRect().height - before), ${k} % 4 * 7);
        img.src = 'data:image/png;base64,${PNG}';
        above.append(img);
      })`);
      assert.ok(Math.abs(grew) > 20, `load ${k}: the row above changed height (${grew})`);
      await page.frames();
    }
    await new Promise((r) => setTimeout(r, 300));
    const seen = await page.evaluate('window.__seen');
    const base = await page.evaluate('window.__baseline');
    assert.ok(seen.length >= LOADS, `the heights changed in ${seen.length} frames`);
    for (const [k, top] of seen.entries()) assert.ok(Math.abs(top - base) <= TOLERANCE_PX, `frame ${k}: the header is ${(top - base).toFixed(1)} px from where it was`);
  } finally {
    await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await done();
  }
});
