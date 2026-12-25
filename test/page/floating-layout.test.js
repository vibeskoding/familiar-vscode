'use strict';
// The floating layout (owner decision A, 2026-12-22) in a real browser at 320, 400, 600, 900 and 1190 px. The rules are written so that they can be reused by
// the mobile app (the same rule, another toolkit): the transcript is as tall as the panel; the header floats over its top and the dock (task list, cards,
// composer) over its bottom; nothing reserves a band of layout space.
//   R1  scrolled to the end, the last line is fully above the dock, while the composer grows (one to twelve lines, a banner, a waiting strip, a card, the
//       task list) and shrinks again, with no frame in between where it is under the dock;
//   R2  scrolled to the top, the first line is fully below the header;
//   R3  the list can be scrolled until its last line is above the dock and its first line below the header, and no further;
//   R5  the bars take the pointer, the fade strips do not; no horizontal overflow; the DOM does not grow.
// Set FAMILIAR_SHOTS_DIR to also write screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { composerSession } = require('../support/composer-session');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const WIDTHS = [320, 400, 600, 900, 1190];
const HEIGHT = 720;
/** How far apart the views are that the pinned-prompt test tries, in px: well under the height of a prompt, so no unpushed stretch is skipped. */
const PIN_SCAN_STEP_PX = 40;
/** A scroll height that holds over this many frames is settled; the reads stop after SETTLE_TRIES. */
const SETTLE_FRAMES = 3;
const SETTLE_TRIES = 30;
const FIRST = 'FIRSTLINEMARK';
const LAST = 'LASTLINEMARK';
const DARK = {
  '--vscode-font-family': 'system-ui, sans-serif', '--vscode-font-size': '13px', '--vscode-editor-font-family': 'monospace',
  '--vscode-foreground': '#cccccc', '--vscode-editor-background': '#1f1f1f', '--vscode-descriptionForeground': '#9d9d9d',
  '--vscode-icon-foreground': '#c5c5c5', '--vscode-panel-border': '#2b2b2b', '--vscode-editorWidget-background': '#202020',
  '--vscode-editorWidget-border': '#454545', '--vscode-errorForeground': '#f85149', '--vscode-focusBorder': '#0078d4',
  '--vscode-input-background': '#313131', '--vscode-input-border': '#3c3c3c', '--vscode-input-foreground': '#cccccc',
  '--vscode-textLink-foreground': '#4daafc', '--vscode-toolbar-hoverBackground': '#5a5d5e50',
};
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer({ composer: true, cards: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

function transcript() {
  const t = new Transcript();
  t.user(FIRST);
  for (let i = 0; i < 30; i += 1) {
    t.text(`Answer ${i}. ${'A line of the reply that is long enough to wrap on a narrow panel. '.repeat(3)}`);
    t.user(`Question ${i + 1}`);
  }
  t.text(`Final answer ${LAST}`);
  return t;
}

async function open(width) {
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, transcript().text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height: HEIGHT, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.evaluate(`(() => { const v = ${JSON.stringify(DARK)}; for (const k in v) document.documentElement.style.setProperty(k, v[k]); document.body.style.background = '#1f1f1f'; return true; })()`);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.post({ type: 'composer.session', ...composerSession() });
  await page.post({ type: 'card.init', notice: 'none' });
  await page.evaluate('window.familiarTranscript.scrollToEnd(), true');
  await page.frames();
  return page;
}

/** The rectangle of the first text node that holds `mark` (document coordinates of the viewport), or null while it is not drawn. */
const MARK_RECT = `(mark) => {
  const walker = document.createTreeWalker(document.getElementById('tx-rows'), NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const at = n.data.indexOf(mark);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(n, at);
    range.setEnd(n, at + mark.length);
    const r = range.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  }
  return null;
}`;

/** The measures the rules compare: the bars, the paddings, the marks, the overflow and the number of elements. */
const MEASURE = `(() => {
  const markRect = ${MARK_RECT};
  const box = (id) => { const e = document.getElementById(id); return e ? e.getBoundingClientRect() : null; };
  const header = document.querySelector('.header').getBoundingClientRect();
  const dock = box('dock');
  const dockNode = document.getElementById('dock');
  const scroller = document.getElementById('tx-scroller');
  const style = getComputedStyle(scroller);
  const panel = document.getElementById('panel').style;
  return {
    header: { top: header.top, bottom: header.bottom },
    dock: { top: dock.top, bottom: dock.bottom, height: dock.height },
    padTop: parseFloat(style.paddingTop), padBottom: parseFloat(style.paddingBottom),
    cmpVar: parseFloat(panel.getPropertyValue('--familiar-cmp-h')), hdrVar: parseFloat(panel.getPropertyValue('--familiar-hdr-h')),
    scroller: { top: scroller.getBoundingClientRect().top, bottom: scroller.getBoundingClientRect().bottom, scrollTop: scroller.scrollTop, scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight },
    last: markRect(${JSON.stringify(LAST)}), first: markRect(${JSON.stringify(FIRST)}),
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    elements: document.querySelector('.header').getElementsByTagName('*').length + dockNode.getElementsByTagName('*').length, innerHeight,
  };
})()`;

const measure = async (page) => { await page.frames(); return page.evaluate(MEASURE); };

const typeLines = (page, n) => page.evaluate(`(() => { const t = document.getElementById('cmp-text'); t.value = Array.from({ length: ${n} }, (_, i) => 'line ' + i).join('\\n'); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);

/** Resolves once the list's scroll height is the same over SETTLE_FRAMES reads a frame apart, or after SETTLE_TRIES reads. */
async function settledHeight(page) {
  const read = () => page.evaluate('document.getElementById("tx-scroller").scrollHeight');
  let last = await read();
  for (let same = 0, tries = 0; same < SETTLE_FRAMES && tries < SETTLE_TRIES; tries += 1) {
    await page.frames();
    const now = await read();
    same = now === last ? same + 1 : 0;
    last = now;
  }
}

function lastAboveDock(m, what) {
  assert.ok(m.last, `${what}: the last line is drawn`);
  assert.ok(m.last.bottom <= m.dock.top + 0.5, `${what}: the last line (bottom ${m.last.bottom}) is above the dock (top ${m.dock.top})`);
  assert.ok(Math.abs(m.padBottom - m.dock.height) <= 0.5 && Math.abs(m.cmpVar - m.dock.height) <= 0.5, `${what}: the bottom padding ${m.padBottom} equals the dock height ${m.dock.height}`);
}

async function shot(page, name) {
  const dir = process.env.FAMILIAR_SHOTS_DIR;
  if (!dir) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(data, 'base64'));
}

for (const width of WIDTHS) {
  test(`${width} px: the transcript is as tall as the panel; the last line stays above the dock while the composer grows from one to twelve lines and shrinks`, { skip }, async () => {
    const page = await open(width);
    try {
      let m = await measure(page);
      assert.ok(Math.abs(m.scroller.top) <= 0.5 && Math.abs(m.scroller.bottom - m.innerHeight) <= 0.5, 'the list covers the whole panel');
      assert.ok(m.header.top <= 0.5 && Math.abs(m.hdrVar - (m.header.bottom - m.header.top)) <= 0.5 && Math.abs(m.padTop - m.hdrVar) <= 0.5, 'the top padding equals the header height');
      assert.equal(m.dock.bottom, m.innerHeight, 'the dock sits on the bottom edge');
      lastAboveDock(m, 'one line');
      const base = m.elements;
      let before = m.dock.height;
      for (const n of [2, 5, 8, 12]) {
        await typeLines(page, n);
        m = await measure(page);
        assert.ok(m.dock.height > before, `${n} lines: the dock grew (${before} to ${m.dock.height})`);
        before = m.dock.height;
        lastAboveDock(m, `${n} lines`);
        assert.equal(m.scroller.scrollHeight - m.scroller.scrollTop - m.scroller.clientHeight < 1, true, `${n} lines: the view stayed at the end`);
      }
      await shot(page, `grow-${width}`);
      await typeLines(page, 1);
      m = await measure(page);
      lastAboveDock(m, 'back to one line');
      assert.ok(m.elements - base <= 5, `the bars did not grow in elements (${m.elements - base} new)`);
      assert.equal(m.overflowX, 0, 'no horizontal overflow');
    } finally {
      await page.close();
    }
  });

  test(`${width} px: with a banner, a waiting strip, a card and the task list in the dock the last line is still clear of it; the first line is below the header`, { skip }, async () => {
    const page = await open(width);
    try {
      const steps = [
        ['banner', () => page.post({ type: 'composer.notice', text: 'Could not reach the session. Check the connection and try again, then send it once more.', tone: 'error' })],
        ['waiting strip', () => page.post({ type: 'composer.notice', text: 'Waiting for the session to answer', tone: 'wait' })],
        ['card', () => page.post({ type: 'card.upsert', card: { id: '17660000000000000001-1', kind: 'permission', toolName: 'Bash', state: 'pending', t: 1766000000000, subject: 'rm -rf build', terminalOnly: false, title: 'Run this command?', input: 'rm -rf build && npm run build', risks: [], options: [{ key: 'once', label: 'Allow once' }, { key: 'no', label: 'Deny' }], fields: [] } })],
        ['working session', () => page.post({ type: 'composer.session', ...composerSession({ working: true, agents: 2, tasks: 3 }) })],
      ];
      let previous = (await measure(page)).dock.height;
      for (const [name, step] of steps) {
        await step();
        const m = await measure(page);
        lastAboveDock(m, name);
        assert.ok(m.dock.height >= previous - 0.5 || name === 'waiting strip', `${name}: the dock did not shrink`);
        previous = m.dock.height;
      }
      await shot(page, `dock-${width}`);
      // The waiting caption of a message the CLI holds is the last thing in the list: it must clear the dock too.
      await page.evaluate("window.familiarTranscript.setDelivery('c1', 'queued', 'Queued message'), window.familiarTranscript.scrollToEnd(), true");
      await page.waitFor("document.querySelector('.pending .delivery')", { what: 'the waiting caption' });
      await page.frames();
      const queue = await page.evaluate("(() => { const q = document.querySelector('.pending .delivery').getBoundingClientRect(); return { bottom: q.bottom, dock: document.getElementById('dock').getBoundingClientRect().top }; })()");
      assert.ok(queue.bottom <= queue.dock + 0.5, `the caption (bottom ${queue.bottom}) is above the dock (top ${queue.dock})`);
      // R2 and R3: the top.
      await page.evaluate('document.getElementById("tx-scroller").scrollTop = 0, true');
      await page.waitFor(`(${MARK_RECT})(${JSON.stringify(FIRST)})`, { what: 'the first line' });
      const top = await measure(page);
      assert.ok(top.first.top >= top.header.bottom - 0.5, `the first line (top ${top.first.top}) is below the header (bottom ${top.header.bottom})`);
      await shot(page, `top-${width}`);
      // R3: the end of the scroll range is exactly the padded end: one more tick moves nothing.
      await page.evaluate('window.familiarTranscript.scrollToEnd(), true');
      // The jump lands on the end of the rows drawn before it; the rows at the end are drawn in the next frames and the tail's gap follows the last
      // drawn row, so the end is read once the scroll height has held for a few frames (bounded).
      await settledHeight(page);
      const end = await measure(page);
      await page.evaluate('document.getElementById("tx-scroller").scrollTop += 500, true');
      const past = await measure(page);
      assert.equal(past.scroller.scrollTop, end.scroller.scrollTop, 'the list cannot scroll past its end');
      lastAboveDock(past, 'at the end');
      assert.equal(past.overflowX, 0, 'no horizontal overflow');
    } finally {
      await page.close();
    }
  });
}

test('the bars take the pointer; the fade strips do not, so a click at the edge of the list reaches the list', { skip }, async () => {
  const page = await open(600);
  try {
    const m = await measure(page);
    const hit = (y) => page.evaluate(`(() => { const e = document.elementFromPoint(100, ${y}); return e ? (e.closest('.header, .dock') ? 'bar' : e.closest('#tx-scroller') ? 'list' : e.tagName) : null; })()`);
    assert.equal(await hit(m.header.bottom - 2), 'bar', 'the header takes the pointer');
    assert.equal(await hit(m.header.bottom + 4), 'list', 'the fade under the header lets the pointer through');
    assert.equal(await hit(m.dock.top + 2), 'bar', 'the dock takes the pointer');
    assert.equal(await hit(m.dock.top - 4), 'list', 'the fade above the dock lets the pointer through');
  } finally {
    await page.close();
  }
});

test('the pinned prompt sits just below the header and follows its height', { skip }, async () => {
  const page = await open(600);
  try {
    // A view where the pinned prompt is not being pushed out by the next one (that is the one place it may leave the header). The next prompt's
    // distance is set whenever that prompt is in the view; it pushes only once it is closer than the bubble is tall (transcript.css), so the push
    // itself is read. Each position gets its frames first, as the page sets the distance in its scroll handler.
    const settled = "(() => { const w = document.querySelector('.pinned-wrap'); return Boolean(w && w.querySelector('.pinned-bar')) && new DOMMatrix(getComputedStyle(w).transform).m42 === 0; })()";
    const max = await page.evaluate('(() => { const s = document.getElementById("tx-scroller"); return s.scrollHeight - s.clientHeight; })()');
    let found = false;
    for (let y = 0; y <= max && !found; y += PIN_SCAN_STEP_PX) {
      await page.evaluate(`document.getElementById("tx-scroller").scrollTop = ${y}, true`);
      await page.frames();
      found = await page.evaluate(settled);
    }
    assert.ok(found, 'some view shows the pinned prompt with no next prompt pushing it');
    const m = JSON.parse(await page.evaluate(`JSON.stringify((() => ({ header: document.querySelector('.header').getBoundingClientRect().bottom, bar: document.querySelector('.pinned-bar').getBoundingClientRect().top, wrap: document.querySelector('.pinned-wrap').getBoundingClientRect().top }))())`));
    assert.ok(m.bar >= m.header - 0.5, `the pinned bar (top ${m.bar}) is below the header (bottom ${m.header})`);
    assert.ok(Math.abs(m.wrap - m.header) <= 1, `the pinned prompt starts at the header (${m.wrap} against ${m.header})`);
  } finally {
    await page.close();
  }
});

test('History opens under the header; the Bookmarks pane is as tall as the panel, its title row under the header and its end above the dock', { skip }, async () => {
  for (const width of [400, 900]) {
    const page = await open(width);
    try {
      await page.evaluate('document.getElementById("history").click(), true');
      await page.frames();
      const pop = JSON.parse(await page.evaluate('JSON.stringify((() => { const r = document.getElementById("history-pop").getBoundingClientRect(); return { top: r.top, hidden: document.getElementById("history-pop").hidden, header: document.querySelector(".header").getBoundingClientRect().bottom, over: document.elementFromPoint(r.left + r.width / 2, r.top + 4).closest("#history-pop") !== null }; })())'));
      assert.equal(pop.hidden, false);
      assert.ok(pop.top >= pop.header - 1.5, `${width}: the popover (top ${pop.top}) opens under the header (bottom ${pop.header})`);
      assert.equal(pop.over, true, `${width}: the popover draws above the list`);
      await shot(page, `history-${width}`);
      await page.evaluate('document.getElementById("history").click(), true');
      await page.evaluate('document.getElementById("bookmark").click(), true');
      await page.frames();
      const m = JSON.parse(await page.evaluate('JSON.stringify((() => { const p = document.getElementById("pane").getBoundingClientRect(); const t = document.querySelector(".pane-header").getBoundingClientRect(); const d = document.getElementById("dock").getBoundingClientRect(); const b = document.getElementById("pane-body").getBoundingClientRect(); return { top: p.top, bottom: p.bottom, titleTop: t.top, header: document.querySelector(".header").getBoundingClientRect().bottom, dock: d.top, bodyBottom: b.bottom, height: innerHeight, over: document.documentElement.scrollWidth - document.documentElement.clientWidth }; })())'));
      assert.ok(Math.abs(m.top) <= 0.5 && Math.abs(m.bottom - m.height) <= 0.5, `${width}: the pane is as tall as the panel`);
      assert.ok(m.titleTop >= m.header - 0.5, `${width}: the pane title row is under the header`);
      assert.ok(m.bodyBottom <= m.dock + 0.5, `${width}: the pane body ends above the dock`);
      assert.equal(m.over, 0, `${width}: no horizontal overflow`);
      await shot(page, `pane-${width}`);
    } finally {
      await page.close();
    }
  }
});
