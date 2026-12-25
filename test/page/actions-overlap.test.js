'use strict';
// No icon of a hover toolbar in the transcript is ever drawn on top of other content (owner bug, 2026-12-22: a reply's copy and bookmark sat on the
// header of the tool group that followed). In a real browser at 320 and 900 px: the reply's action row against every other item, whatever follows it,
// with its room reserved so nothing moves on hover; the code copy, table copy, Rewind and message time against the text around them.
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

const LONG = 'A sentence long enough to reach the right edge of the column at any width, so that nothing may be drawn over its end. ';
const TABLE = '| Name | Value | Note |\n|---|---|---|\n| alpha | 1 | first row with some words |\n| beta | 2 | second row |';
const CODE = '```js\nconst value = computeSomething({ with: "a rather long argument list", and: 42 });\n```';

/** Every kind of neighbour a reply's action row can have under it. */
function story() {
  const t = new Transcript();
  t.user(LONG);
  t.text('Before a tool group.');
  t.tool('Bash', { command: 'ls', description: 'List files' });
  t.tool('Bash', { command: 'pwd', description: 'Print the folder' });
  t.user(LONG);
  t.text('Before a thought.');
  t.thinking('a short thought');
  t.user('short');
  t.text(`Before a compaction divider.\n\n${CODE}`);
  t.compact({});
  t.user(LONG);
  t.text(`${LONG}\n\n${TABLE}`);
  t.user('before a user bubble');
  t.text('A reply that ends in a diagram.\n\n```mermaid\nflowchart LR\n  A --> B\n```');
  t.user('after the diagram');
  t.text('The last reply, at the end of the chat.');
  return t;
}

async function open(width) {
  const file = path.join(tempDir('test-overlap-'), 's.jsonl');
  fs.writeFileSync(file, story().text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height: 2400, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item.reply[data-filled]').length === 6", { what: 'the replies' });
  // The Rewind icon and the time of a bubble are drawn when the pointer or focus first reaches it.
  await page.evaluate("document.querySelectorAll('.tx-item.user .bubble').forEach((b) => ['pointerover', 'focusin'].forEach((type) => b.dispatchEvent(new Event(type, { bubbles: true })))), true");
  await page.waitFor("document.querySelectorAll('.user-row .msg-time').length >= 4", { what: 'the times' });
  await page.waitFor("Boolean(document.querySelector('.tx-item.reply img[src^=data], .tx-item.reply .diagram svg'))", { what: 'the diagram' });
  // The wait above is met by the icons of the diagram's own buttons: the layout is read once the picture is in its box and the status line is gone.
  await page.waitFor("[...document.querySelectorAll('.tx-item.reply .diagram')].every((d) => d.querySelector('.diagram-box img, .diagram-box svg') && !d.querySelector('.diagram-status').textContent.trim())", { what: 'the drawn diagram' });
  await page.frames();
  return { page, done: () => page.close() };
}

/** In the page: the pairs "toolbar over content". A toolbar part may not intersect a text line or an item that does not hold it. */
const COVERED = `(() => {
  const rects = (node) => { const range = document.createRange(); range.selectNodeContents(node); return [...range.getClientRects()]; };
  const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
  const items = [...document.querySelectorAll('.tx-item')];
  const lines = [];
  const walker = document.createTreeWalker(document.getElementById('tx-rows'), NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const owner = n.parentElement;
    if (!n.data.trim() || owner.closest('button, .msg-time, [hidden], .sr-only')) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    for (const r of range.getClientRects()) lines.push({ r, what: n.data.trim().slice(0, 30), node: owner });
  }
  const out = [];
  for (const part of document.querySelectorAll('.actions-row > *, .code-copy, .table-copy, .user-tools .icon-button, .user-row .msg-time')) {
    const r = part.getBoundingClientRect();
    if (!r.width) continue;
    const name = part.getAttribute('data-act') || part.className;
    const own = part.closest('.tx-item');
    for (const item of items) if (item !== own && hit(r, item.getBoundingClientRect()) && item.querySelector('*')) {
      const under = lines.filter((l) => item.contains(l.node) && hit(r, l.r));
      if (part.closest('.actions-row') || under.length) out.push(name + ' over ' + item.className + ' ' + (under[0] ? under[0].what : ''));
    }
    for (const l of lines) if (own.contains(l.node) && !part.contains(l.node) && hit(r, l.r)) out.push(name + ' over its own "' + l.what + '"');
  }
  return [...new Set(out)];
})()`;

for (const width of [320, 900]) {
  test(`${width} px: the action row counts toward the turn gap, whichever items the page has loaded`, { skip }, async () => {
    const { page, done } = await open(width);
    try {
      // Text of the reply to the next bubble: the row's 3 + 25, then the turn-end gap of 16 counted from its glyphs (2026-12-25): 3 + 25 + 16 - 4.5.
      const gaps = await page.evaluate("[...document.querySelectorAll('.tx-item.reply.acted')].map((n) => [n.querySelector('.md'), n.nextElementSibling && n.nextElementSibling.querySelector('.bubble')]).filter((p) => p[1]).map(([md, bubble]) => Math.round(bubble.getBoundingClientRect().top - md.lastElementChild.getBoundingClientRect().bottom))");
      assert.ok(gaps.length, 'a reply is followed by a bubble');
      for (const gap of gaps) assert.ok(gap >= 38 && gap <= 41, `gap ${gap}`);
    } finally {
      await done();
    }
  });

  test(`${width} px: no hover toolbar is drawn over any content, whatever follows the reply`, { skip }, async () => {
    const { page, done } = await open(width);
    try {
      assert.equal(await page.evaluate("document.querySelectorAll('.actions-row').length"), 6);
      assert.ok(await page.evaluate("Boolean(document.querySelector('.tx-item.group') && document.querySelector('.tx-item.compact') && document.querySelector('.table-copy') && document.querySelector('.code-copy'))"), 'the neighbours are drawn');
      assert.deepEqual(await page.evaluate(COVERED), []);
    } finally {
      await done();
    }
  });

  test(`${width} px: the row's room is reserved, so hovering a reply moves nothing`, { skip }, async () => {
    const { page, done } = await open(width);
    try {
      const layout = "[...document.querySelectorAll('.tx-item')].map((n) => { const r = n.getBoundingClientRect(); return [r.top, r.height]; })";
      const before = await page.evaluate(layout);
      const spot = await page.evaluate("(() => { const r = document.querySelector('.tx-item.reply .md').getBoundingClientRect(); return { x: r.left + 10, y: r.top + 5 }; })()");
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...spot });
      await page.frames();
      assert.deepEqual(await page.evaluate(layout), before);
      const inside = await page.evaluate("[...document.querySelectorAll('.tx-item.reply')].filter((n) => n.querySelector('.actions-row')).every((n) => n.querySelector('.actions-row').getBoundingClientRect().bottom <= n.getBoundingClientRect().bottom + 0.5)");
      assert.equal(inside, true, 'every row lies inside its own reply');
    } finally {
      await done();
    }
  });
}

/** Every box of the transcript that must not move when a message is hovered: bubbles, texts, rows and their parts. */
const BOXES = "JSON.stringify([...document.querySelectorAll('.tx-item, .bubble, .md, .actions-row > *, .user-row > *')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; }))";

for (const width of [320, 900]) {
  test(`times and actions at ${width} px: one reserved row under its own message, in the same place hovered or not, clear of the neighbours`, { skip }, async () => {
    const { page, done } = await open(width);
    try {
      await page.frames();
      const rest = await page.evaluate(BOXES);
      for (const selector of ['.tx-item.user', '.tx-item.reply']) {
        const spot = await page.evaluate(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.right - 4, y: r.top + r.height / 2 }; })()`);
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spot.x, y: spot.y });
        await page.frames();
        assert.equal(await page.evaluate(BOXES), rest, `nothing moves on hovering a ${selector}`);
        if (process.env.FAMILIAR_SHOTS_DIR) {
          const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
          fs.writeFileSync(path.join(process.env.FAMILIAR_SHOTS_DIR, `rows-${width}-${selector.split('.').pop()}.png`), Buffer.from(data, 'base64'));
        }
      }
      const places = await page.evaluate(`[...document.querySelectorAll('.tx-item.user .user-row')].map((row) => {
        const item = row.parentElement; const bubble = item.querySelector('.bubble').getBoundingClientRect(); const own = row.getBoundingClientRect();
        const next = item.nextElementSibling;
        return { under: own.top - bubble.bottom, right: bubble.right - row.querySelector('.msg-time').getBoundingClientRect().right, inside: item.getBoundingClientRect().bottom - own.bottom,
          clear: next ? next.getBoundingClientRect().top - own.bottom : 4 };
      })`);
      assert.ok(places.length >= 4);
      for (const p of places) assert.ok(p.under >= -0.5 && p.under <= 1 && Math.abs(p.right) <= 1 && p.inside >= -0.5 && p.clear >= -0.5, JSON.stringify(p));
      const replies = await page.evaluate(`[...document.querySelectorAll('.tx-item.reply > .actions-row')].map((row) => {
        const own = row.getBoundingClientRect(); const next = row.parentElement.nextElementSibling; const bubble = next && next.querySelector('.bubble');
        return { actions: row.querySelector('button').getBoundingClientRect().left - own.left, time: own.right - row.querySelector('.msg-time').getBoundingClientRect().right,
          clear: bubble ? bubble.getBoundingClientRect().top - own.bottom : 10 };
      })`);
      for (const r of replies) assert.ok(Math.abs(r.actions) <= 6 && Math.abs(r.time) <= 1 && r.clear >= 9.5, JSON.stringify(r));
    } finally {
      await done();
    }
  });
}
