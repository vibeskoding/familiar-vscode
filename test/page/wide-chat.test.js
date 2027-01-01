'use strict';
// Wide chat in the real page (setting familiar.chatWide, drawn by the host and posted as `panel.wide`): the header button, the one column of header,
// transcript, cards and composer at the panel's width, a many-column table that scrolls at 720 and fits when wide, the reader's line staying where it
// is across a switch, and the button away where the cap changes nothing. FAMILIAR_SHOT_DIR writes three pictures.
// Skipped, with the reason, when no Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { DARK } = require('./dark-theme');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const SHOTS = process.env.FAMILIAR_SHOT_DIR ? path.resolve(process.env.FAMILIAR_SHOT_DIR) : undefined;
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

const COLUMNS = ['Region', 'Warehouse', 'Product line', 'Open orders', 'Shipped', 'Returned', 'Backlog days', 'Fill rate', 'Carrier', 'Next delivery', 'Buyer', 'Remarks'];
const ROWS = [['North', 'Harbour 2', 'Garden tools', '128', '1,904', '12', '2.5', '97.4%', 'Road', '2027-01-08', 'Team A', 'On plan'], ['South', 'Ridge 1', 'Kitchen ware', '64', '832', '7', '4.0', '93.1%', 'Rail', '2027-01-11', 'Team B', 'Late pallet'], ['East', 'Valley 4', 'Office chairs', '19', '255', '0', '1.0', '99.2%', 'Road', '2027-01-06', 'Team C', 'On plan']];
const row = (cells) => `| ${cells.join(' | ')} |`;
const TABLE = [row(COLUMNS), row(COLUMNS.map(() => '---')), ...ROWS.map(row)].join('\n');
const paragraphs = (tag, n) => Array.from({ length: n }, (_, i) => `${tag} paragraph ${i}. The weekly stock check compares what the shelves hold with what the orders ask for, line by line, and notes every gap it finds.`).join('\n\n');

/** `tail` paragraphs in the last reply: enough of them and a reader inside it has the rest of the chat below, whatever the width. */
function story(tail) {
  const t = new Transcript();
  t.user('Check the stock report for this week.');
  t.text(paragraphs('First', 12));
  t.user('Now show the table by region.');
  t.text(`Stock by region for week 1:\n\n${TABLE}\n\n\`\`\`sql\nSELECT region, warehouse, product_line, SUM(open_orders) FROM weekly_stock GROUP BY region, warehouse, product_line ORDER BY region;\n\`\`\`\n\n${paragraphs('Below', 4)}`);
  t.text(paragraphs('Last', tail));
  return t.text_();
}

async function open(width, { height = 800, tail = 3, from = server, scroll = null, text = story(tail) } = {}) {
  const file = path.join(tempDir('test-wide-chat-'), 's.jsonl');
  fs.writeFileSync(file, text);
  const page = await browser.openPage(chrome, from, { width, height, theme: 'vscode-dark' });
  const stand = new StandIn({ file, scroll });
  page.stand = stand;
  const answer = stand.attach(page);
  page.posted = [];
  page.onMessage = (message) => {
    page.posted.push(message);
    answer(message);
  };
  await browser.load(page);
  await page.evaluate(`Object.entries(${JSON.stringify(DARK)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post(protocol.message('init', { state: { title: 'Stock report' }, diff: null, controls: { addDir: 'enabled', newChat: 'enabled' } }));
  await page.waitFor("document.querySelector('.tx-item[data-filled]')", { what: 'the transcript' });
  await page.frames(4);
  return page;
}

/** What the host sends after the setting changed. */
async function setWide(page, wide) {
  await page.post(protocol.message('panel.wide', { wide }));
  await page.frames(6);
}

const EDGES = `(() => {
  const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; };
  return { header: box('.header-inner'), composer: box('#composer-region'), transcript: box('.tx-spacer'), overflow: document.documentElement.scrollWidth - window.innerWidth };
})()`;
const BUTTON = "(() => { const b = document.getElementById('wide'); return { shown: b.getClientRects().length > 0, pressed: b.getAttribute('aria-pressed'), name: b.getAttribute('aria-label'), tip: b.title }; })()";
const TABLE_BOX = "(() => { const s = document.querySelector('.table-scroll'); return { scroll: s.scrollWidth, client: s.clientWidth }; })()";

async function assertColumn(page, expected) {
  const m = await page.evaluate(EDGES);
  for (const part of ['header', 'composer', 'transcript']) {
    assert.ok(Math.abs(m[part].width - expected) <= 1, `${part} is ${m[part].width} wide, not ${expected}`);
    assert.ok(Math.abs(m[part].left - m.header.left) <= 1, `${part} starts on the header's left edge`);
  }
  assert.ok(m.overflow <= 0, 'nothing overflows the panel');
}

async function shot(page, name) {
  fs.mkdirSync(SHOTS, { recursive: true });
  // The table at the top of the view.
  await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); const t = document.querySelector('.table-scroll'); s.scrollTop += t.getBoundingClientRect().top - 150; return true; })()");
  await page.frames(6);
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}

test('1600 px: the button switches the one column between 720 and the panel less its margins; a 12-column table scrolls, then fits', { skip }, async () => {
  const page = await open(1600);
  try {
    assert.deepEqual(await page.evaluate(BUTTON), { shown: true, pressed: 'false', name: 'Use the full width', tip: 'Use the full width' });
    await assertColumn(page, 720);
    const narrow = await page.evaluate(TABLE_BOX);
    assert.ok(narrow.scroll > narrow.client + 1, `the table scrolls at 720: ${narrow.scroll} in ${narrow.client}`);
    await page.evaluate("(() => { const t = document.getElementById('cmp-text'); t.value = 'half written'; document.getElementById('wide').focus(); document.getElementById('wide').click(); return true; })()");
    await page.frames(2);
    assert.deepEqual(page.posted.filter((m) => m.type === 'panel.setWide').map((m) => m.wide), [true]);
    assert.equal((await page.evaluate(BUTTON)).pressed, 'false', 'it shows the setting, not the press');
    await setWide(page, true);
    assert.deepEqual(await page.evaluate(BUTTON), { shown: true, pressed: 'true', name: 'Use the normal width', tip: 'Use the normal width' });
    await assertColumn(page, 1550);
    const wide = await page.evaluate(TABLE_BOX);
    assert.ok(wide.scroll <= wide.client + 1, `the table fits when wide: ${wide.scroll} in ${wide.client}`);
    assert.deepEqual(await page.evaluate("[document.getElementById('cmp-text').value, document.activeElement.id]"), ['half written', 'wide']);
    await page.evaluate("document.getElementById('wide').click(), true");
    await page.frames(2);
    assert.equal(page.posted.filter((m) => m.type === 'panel.setWide').at(-1).wide, false);
    await setWide(page, false);
    await assertColumn(page, 720);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

test('900 px: wide takes 850, with the same edges for header, transcript and composer', { skip }, async () => {
  const page = await open(900);
  try {
    assert.equal((await page.evaluate(BUTTON)).shown, true);
    await assertColumn(page, 720);
    await setWide(page, true);
    await assertColumn(page, 850);
  } finally {
    await page.close();
  }
});

// A test of their own: the headless browser drops the focus after a capture, which the tests of the focus must not meet.
test('pictures: normal and wide at 1600 px, wide at 900 px', { skip: skip || (SHOTS ? false : 'FAMILIAR_SHOT_DIR is not set') }, async () => {
  for (const [width, wide, name] of [[1600, false, 'normal-1600'], [1600, true, 'wide-1600'], [900, true, 'wide-900']]) {
    const page = await open(width);
    try {
      await setWide(page, wide);
      await shot(page, name);
    } finally {
      await page.close();
    }
  }
});

// The paragraph under the top edge, and where it starts below that edge.
const READ = (tag, n) => `(() => { const s = document.getElementById('tx-scroller'); const p = [...document.querySelectorAll('.md p')].find((e) => e.textContent.startsWith('${tag} paragraph ${n}.'));
  return p ? p.getBoundingClientRect().top - s.getBoundingClientRect().top - parseFloat(getComputedStyle(s).paddingTop) : null; })()`;

/** Put paragraph `n` of `tag` just below the top edge, and answer where it is. */
async function place(page, tag, n) {
  // Up from the end, a screen at a time, until the paragraph is drawn (the top for the first reply).
  if (tag === 'First') await page.evaluate("document.getElementById('tx-scroller').scrollTop = 0, true");
  for (let step = 0; step < 60 && await page.evaluate(READ(tag, n)) === null; step += 1) {
    await page.evaluate("document.getElementById('tx-scroller').scrollTop -= 400, true");
    await page.frames(3);
  }
  await page.frames(4);
  // Twice: rows measured on the way move what lies below them.
  for (let pass = 0; pass < 2; pass += 1) {
    await page.evaluate(`document.getElementById('tx-scroller').scrollTop += ${READ(tag, n)} - 4, true`);
    await page.frames(6);
  }
  const at = await page.evaluate(READ(tag, n));
  assert.ok(Math.abs(at - 4) <= 2, `placed: ${at}`);
  return at;
}

// `Below` follows the table and the code box in the same reply, so the table is fitted again above the reader's line.
for (const [tag, n] of [['First', 7], ['Below', 1], ['Last', 3]]) {
  test(`the reader's place: a ${tag} paragraph, the paragraph at the top of the view stays there across both switches`, { skip }, async () => {
    const page = await open(1600, { height: 600, tail: 40 });
    try {
      const before = await place(page, tag, n);
      for (const wide of [true, false]) {
        await setWide(page, wide);
        const after = await page.evaluate(READ(tag, n));
        assert.ok(after !== null && Math.abs(after - before) <= 3, `wide ${wide}: the paragraph was ${before} below the edge, now ${after}`);
      }
    } finally {
      await page.close();
    }
  });
}

/** The host's messages in one task, as they come while it streams: nothing of the page runs between them. */
const deliver = (page, ...messages) => page.evaluate(`${JSON.stringify(messages)}.forEach((data) => window.dispatchEvent(new MessageEvent('message', { data }))), true`);

/** The last reply again with one more paragraph, as a streaming reply grows. */
async function grown(page) {
  const { session } = page.stand;
  const { n } = await session.initPayload(null);
  const { from, items } = await session.window(n - 1, n);
  assert.match(items[0].md, /^Last paragraph 0\./);
  return protocol.message('transcript.append', { epoch: session.epoch, seq: 1, from, n, est: [2000], items: [{ ...items[0], md: `${items[0].md}\n\nOne more.` }] });
}

test('a reply that grew just before a switch is drawn again under the reader, who keeps the line', { skip }, async () => {
  const page = await open(1600, { height: 600, tail: 40 });
  try {
    const before = await place(page, 'Last', 20);
    const append = await grown(page);
    const wide = protocol.message('panel.wide', { wide: true });
    // Not drawn yet when the switch comes: the switch draws it, in other nodes than the ones the line was taken from.
    await deliver(page, append, wide);
    await page.frames(8);
    assert.ok(await page.evaluate("document.body.textContent.includes('One more.')"), 'the reply grew');
    const after = await page.evaluate(READ('Last', 20));
    assert.ok(after !== null && Math.abs(after - before) <= 3, `the paragraph was ${before} below the edge, now ${after}`);
  } finally {
    await page.close();
  }
});

test('a reader who scrolls right after a switch keeps the new place', { skip }, async () => {
  const page = await open(1600, { height: 600, tail: 40 });
  try {
    await place(page, 'Last', 20);
    const wide = protocol.message('panel.wide', { wide: true });
    // One frame after the switch, while the line is still being kept.
    const left = await page.evaluate(`new Promise((done) => {
      const s = document.getElementById('tx-scroller');
      window.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(wide)} }));
      requestAnimationFrame(() => { s.scrollTop -= 150; done(s.scrollTop); });
    })`);
    await page.frames(8);
    const now = await page.evaluate("document.getElementById('tx-scroller').scrollTop");
    assert.ok(Math.abs(now - left) <= 2, `the reader left the view at ${left}, it is at ${now}`);
  } finally {
    await page.close();
  }
});

test('a page drawn anew in another width, as a hidden tab is, opens on the line that was read', { skip }, async () => {
  const drawnWide = await browser.startServer({ composer: true, cards: true, extra: { wide: true } });
  const first = await open(900, { height: 600, tail: 40 });
  let second;
  try {
    const before = await place(first, 'Last', 15);
    // The page saves its place a moment after the view stops.
    await new Promise((resolve) => setTimeout(resolve, 600));
    await first.frames(2);
    const saved = first.posted.filter((m) => m.type === 'transcript.scroll').at(-1);
    const parsed = protocol.parseInbound(saved);
    assert.ok(parsed.ok, 'the host takes what the page saves');
    second = await open(1600, { height: 600, tail: 40, from: drawnWide, scroll: parsed.msg.scroll });
    await second.frames(8);
    const after = await second.evaluate(READ('Last', 15));
    assert.ok(after !== null && Math.abs(after - before) <= 3, `the paragraph was ${before} below the edge, now ${after}`);
  } finally {
    if (second) await second.close();
    await first.close();
    await drawnWide.close();
  }
});

test('a switch from another window places the open header popover under its button again, and tells what listens for a new size', { skip }, async () => {
  const page = await open(1600);
  try {
    const gap = "(() => { const p = document.getElementById('session-menu').getBoundingClientRect(); const b = document.getElementById('session-menu-button').getBoundingClientRect(); return p.right - b.right; })()";
    await page.evaluate("document.getElementById('session-menu-button').click(), true");
    await page.frames(3);
    const before = await page.evaluate(gap);
    await page.evaluate("window.__resized = 0, window.addEventListener('resize', () => { window.__resized += 1; }), true");
    await setWide(page, true);
    assert.ok(Math.abs(await page.evaluate(gap) - before) <= 1, 'the menu moved with its button');
    assert.equal(await page.evaluate('window.__resized'), 1, 'what listens for a new size is told (Copy link, composer, cards)');
  } finally {
    await page.close();
  }
});

// A chat that fits the view: nothing scrolls with the width, so no scroll closes the menu.
test('a switch closes the copy menu, whose button moves', { skip }, async () => {
  const t = new Transcript();
  t.user('Hi.');
  t.text('Hello.');
  const page = await open(1600, { text: t.text_() });
  try {
    await page.evaluate("document.querySelector('.actions-row [aria-haspopup=menu]').click(), true");
    await page.frames(2);
    assert.equal(await page.evaluate("document.querySelectorAll('.copy-menu').length"), 1, 'the copy menu is open');
    await setWide(page, true);
    assert.equal(await page.evaluate("document.querySelectorAll('.copy-menu').length"), 0);
  } finally {
    await page.close();
  }
});

test('at the end of the chat a switch stays at the end', { skip }, async () => {
  const page = await open(1600, { height: 600 });
  try {
    const gap = "(() => { const s = document.getElementById('tx-scroller'); return s.scrollHeight - s.scrollTop - s.clientHeight; })()";
    for (const wide of [true, false]) {
      await setWide(page, wide);
      assert.ok(await page.evaluate(gap) <= 2, `wide ${wide}: at the end`);
    }
  } finally {
    await page.close();
  }
});

test('the button is away where the cap changes nothing, and the narrow header does not overflow', { skip }, async () => {
  for (const [width, shown] of [[220, false], [320, false], [600, false], [770, false], [771, true]]) {
    const page = await open(width);
    try {
      for (const wide of [false, true]) {
        await setWide(page, wide);
        assert.equal((await page.evaluate(BUTTON)).shown, shown, `${width} px`);
        assert.ok((await page.evaluate(EDGES)).overflow <= 0, `${width} px: no overflow`);
        // Below 400 px the header has its own narrow steps (header-geometry.test.js); the column is asserted where the button's limit is.
        if (width >= 600) await assertColumn(page, Math.min(width - 50, wide ? width : 720));
      }
    } finally {
      await page.close();
    }
  }
});

test('with the Bookmarks pane beside the chat the button shows only once the chat itself is wide enough', { skip }, async () => {
  for (const [width, shown] of [[900, false], [1132, false], [1133, true]]) {
    const page = await open(width);
    try {
      await page.evaluate("document.getElementById('bookmark').click(), true");
      await page.frames(4);
      assert.equal((await page.evaluate(BUTTON)).shown, shown, `${width} px`);
    } finally {
      await page.close();
    }
  }
});
