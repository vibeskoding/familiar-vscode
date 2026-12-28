'use strict';
// Regression tests of transcript faults a reader met before 2.4.0, one test per fault, in the real page. Skipped, with the reason, when no browser is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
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
  server = await browser.startServer({ composer: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

/** The page on `transcript`, with the stand-in host; `use(page, { t, stand, file })` runs on it and the page is closed after it. */
async function on(transcript, { width = 600, height = 800, working = null, name }, use) {
  const file = path.join(tempDir('test-transcript-bugs-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file, live: true, working });
  const page = await browser.openPage(chrome, server, { width, height, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  try {
    await browser.load(page);
    await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
    await page.evaluate(`Object.entries(${JSON.stringify(DARK)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
    await page.frames();
    await use(page, { stand, grow: async () => { fs.writeFileSync(file, transcript.text_()); await stand.grew(); await page.frames(); } });
    if (SHOTS && name) {
      fs.mkdirSync(SHOTS, { recursive: true });
      const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
    }
  } finally {
    await page.close();
  }
}

const reply = (markdown) => {
  const t = new Transcript();
  t.user('go');
  t.text(markdown);
  return t;
};
const press = (page, selector, index = 0) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)})[${index}].click(), true`);
const texts = (page, selector) => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.textContent.trim())`);

test('failed file calls: the closed group says so in red, each row opens on its reason, and no figure or change shows', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.result(t.tool('Edit', { file_path: '/w/repo/a.js', old_string: 'a', new_string: 'b' }).id, '<tool_use_error>String to replace not found in file.</tool_use_error>', { isError: true });
  t.result(t.tool('Write', { file_path: '/w/repo/b.js', content: 'x' }).id, 'EACCES: permission denied', { isError: true });
  t.result(t.tool('Read', { file_path: '/w/repo/no.js' }).id, 'File does not exist.', { isError: true });
  t.text('All three failed.');
  await on(t, { name: 'failed-calls' }, async (page) => {
    const head = await page.evaluate(`(() => { const probe = document.createElement('i'); probe.style.color = 'var(--familiar-error)'; document.body.append(probe); const error = getComputedStyle(probe).color; probe.remove();
      const h = document.querySelector('.group-head'); return { text: h.textContent, red: getComputedStyle(h.querySelector('.mark')).backgroundColor === error, count: getComputedStyle(h.querySelector('.failed-count')).color === error, figs: Boolean(h.querySelector('.figs')) }; })()`);
    assert.deepEqual(head, { text: 'Read a file, created a file, edited a file · 3 failed', red: true, count: true, figs: false });
    await press(page, '.group-head');
    await page.frames();
    assert.deepEqual(await texts(page, '.row .block .out'), ['String to replace not found in file.', 'EACCES: permission denied', 'File does not exist.']);
    assert.equal(await page.evaluate("document.querySelectorAll('.block.diff, .row .figs > *').length"), 0);
  });
});

test('a panel that gets shorter keeps the end of the chat in view; a reader who scrolled up stays where they are', { skip }, async () => {
  await on(reply(Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1}.`).join('\n\n')), { name: 'shorter-panel' }, async (page) => {
    const resize = async (height) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 600, height, deviceScaleFactor: 1, mobile: false });
      await page.frames();
      await page.frames();
    };
    const view = () => page.evaluate("(() => { const s = document.getElementById('tx-scroller'); return { below: Math.round(s.scrollHeight - s.scrollTop - s.clientHeight), top: Math.round(s.scrollTop), jump: !document.getElementById('tx-latest').hidden }; })()");
    assert.equal((await view()).below, 0, 'the chat opens at its end');
    for (const height of [500, 320, 700]) {
      await resize(height);
      const at = await view();
      assert.deepEqual([at.below, at.jump], [0, false], `at the end at ${height} px`);
    }
    await page.evaluate("(document.getElementById('tx-scroller').scrollTop = 200, true)");
    await page.frames();
    await resize(500);
    assert.deepEqual([(await view()).top, (await view()).jump], [200, true], 'the reading position is kept');
  });
});

test('a word or an address longer than the line wraps in every kind of text; a word in a table stays whole', { skip }, async () => {
  const word = 'abcdefghij'.repeat(10);
  await on(reply(`${word}\n\n## ${word}\n\n**${word}** and *${word}*\n\n- ${word}\n\n> ${word}\n\n| a | b |\n|---|---|\n| Verification | authentication |`), { width: 320, name: 'long-words' }, async (page) => {
    const m = await page.evaluate(`(() => {
      const md = document.querySelector('.md');
      const over = [...md.querySelectorAll('p, h2, strong, em, li, blockquote')].filter((e) => { const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects()].some((x) => x.right > md.getBoundingClientRect().right + 0.5); }).map((e) => e.localName);
      const lines = [...md.querySelectorAll('td')].map((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getClientRects().length; });
      return { over, lines, page: document.documentElement.scrollWidth <= window.innerWidth };
    })()`);
    assert.deepEqual(m, { over: [], lines: [1, 1], page: true });
  });
});

test('links are text: no gap after a footnote number, and a long address wraps with its arrow and the next word on its last line', { skip }, async () => {
  const url = `https://example.test/${'segment/'.repeat(14)}end`;
  await on(reply(`One[^1]two words.\n\nRead ${url} then go on.\n\n[^1]: The note.`), { width: 420, name: 'links' }, async (page) => {
    const m = await page.evaluate(`(() => {
      const box = (node, from, to) => { const r = document.createRange(); r.setStart(node, from); r.setEnd(node, to); return [...r.getClientRects()].pop(); };
      const ref = document.querySelector('.fn-ref');
      const link = document.querySelector('a.link[data-url]');
      const rects = [...link.getClientRects()];
      const next = box(link.nextSibling, 1, 5);
      const before = box(link.previousSibling, 0, 4);
      return { gap: box(ref.nextSibling, 0, 3).left - ref.getBoundingClientRect().right, lines: rects.length, sameLine: Math.abs(next.top - rects[rects.length - 1].top), after: next.left - rects[rects.length - 1].right, starts: rects[0].top - before.top, column: link.closest('.md').getBoundingClientRect().right - Math.max(...rects.map((r) => r.right)) };
    })()`);
    assert.ok(m.gap >= 0 && m.gap <= 3, `the text goes on right after the number (${m.gap})`);
    assert.ok(m.lines >= 2, `the address wraps (${m.lines} lines)`);
    assert.ok(m.sameLine <= 2 && m.after >= 0 && m.after <= 8, `the sentence goes on after the arrow (${JSON.stringify(m)})`);
    assert.ok(m.column >= -0.5, 'inside the column');
  });
});

test('an output opened by hand stays when the last running call ends; a group nobody touched folds, and so does one the reader closed', { skip }, async () => {
  for (const [name, act, stays] of [['opened', '.row-line > .ui-hit[data-act=row]', true], ['untouched', undefined, false], ['closed', '.group-head', false]]) {
    const t = new Transcript({ start: Date.now() - 60000 });
    t.user('go');
    t.result(t.tool('Bash', { command: 'ls', description: 'List files' }).id, 'a\nb');
    const slow = t.tool('Bash', { command: 'sleep 9', description: 'Wait' });
    await on(t, { working: { since: Date.now() - 5000, phase: 'run' } }, async (page, { stand, grow }) => {
      const state = () => page.evaluate("[document.querySelector('.group-head').getAttribute('aria-expanded'), document.querySelectorAll('.block.cmd .out').length]");
      assert.deepEqual(await state(), ['true', 0], 'a running group is open by itself');
      if (act) await press(page, act);
      await page.frames();
      t.result(slow.id, 'done');
      t.text('Finished.');
      stand.working = null;
      await grow();
      await page.waitFor("document.querySelector('.tx-item.reply')", { what: 'the reply' });
      assert.deepEqual(await state(), stays ? ['true', 1] : ['false', 0], name);
    });
  }
});

test('a table wider than a narrow panel scrolls in its box and keeps its words whole; the page does not scroll', { skip }, async () => {
  const table = '| Package | Version | Feature | Status | Owner | Changed |\n|---|---|---|---|---|---|\n| gateway | 2.14.3 | authentication | Verification | platform | yesterday |\n| `web-client` | 10.0.1 | [documentation](https://example.test/docs) | Completed | src/app/main.js | today |';
  await on(reply(`Before.\n\n${table}\n\nAfter.`), { width: 420, name: 'table-420' }, async (page) => {
    const m = await page.evaluate(`(() => {
      const box = document.querySelector('.table-scroll');
      const split = [];
      const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) for (const word of walk.currentNode.data.matchAll(/[a-z0-9.]+/gi)) {
        const r = document.createRange();
        r.setStart(walk.currentNode, word.index);
        r.setEnd(walk.currentNode, word.index + word[0].length);
        if (new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1) split.push(word[0]);
      }
      box.scrollLeft = 9999;
      const last = box.querySelector('tbody tr').lastElementChild.getBoundingClientRect();
      return { split, scrolls: box.scrollLeft > 0, reached: last.right <= box.getBoundingClientRect().right + 1, page: document.documentElement.scrollWidth <= window.innerWidth };
    })()`);
    assert.deepEqual(m, { split: [], scrolls: true, reached: true, page: true });
  });
});

test('character references outside code are drawn as characters, in code as written', { skip }, async () => {
  await on(reply('Fish &amp; chips, &lt;tag&gt;, &copy; 2026, a&nbsp;b, &euro;5 and `&amp;`.\n\n## Q&amp;A\n\n| a &amp; b |\n|---|\n| &lt;br&gt; |'), {}, async (page) => {
    assert.deepEqual(await texts(page, '.md > p, .md h2, .md th, .md td'), ['Fish & chips, <tag>, \u00a9 2026, a\u00a0b, \u20ac5 and &amp;.', 'Q&A', 'a & b', '<br>']);
  });
});

test('right-to-left text reads from the right, paragraph by paragraph, in replies, lists and messages; other text and code stay', { skip }, async () => {
  const arabic = '\u0645\u0631\u062d\u0628\u0627 \u0628\u0627\u0644\u0639\u0627\u0644\u0645.';
  const t = new Transcript();
  t.user(`${arabic}\nSecond line.`);
  t.text(`${arabic}\n\nEnglish text.\n\n- ${arabic}\n\n1. English item\n\n> ${arabic}\n\n\`\`\`js\nconst a = 1;\n\`\`\``);
  await on(t, { width: 500, name: 'right-to-left' }, async (page) => {
    const m = await page.evaluate(`(() => {
      const ink = (e) => { const r = document.createRange(); r.selectNodeContents(e); const c = r.getClientRects()[0]; const b = e.getBoundingClientRect(); return { start: Math.round(c.left - b.left), end: Math.round(b.right - c.right) }; };
      // The full stop is the last letter: in a right-to-left line it is drawn left of the first one.
      const stopLeft = (e) => { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); const n = w.nextNode(); const at = n.data.indexOf('.'); const x = (i) => { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); return r.getBoundingClientRect().left; }; return x(at) < x(0); };
      const q = (s) => document.querySelector(s);
      const [ar, en] = document.querySelectorAll('.md > p');
      return { ar: [stopLeft(ar), ink(ar).end < 12 && ink(ar).start > 100], en: [stopLeft(en), ink(en).start < 2], bubble: stopLeft(q('.bubble-text')), quote: stopLeft(q('.md blockquote p')),
        ul: [stopLeft(q('.md ul li')), getComputedStyle(q('.md ul')).direction], ol: getComputedStyle(q('.md ol')).direction, code: getComputedStyle(q('.md pre')).direction, page: document.documentElement.scrollWidth <= window.innerWidth };
    })()`);
    assert.deepEqual(m, { ar: [true, true], en: [false, true], bubble: true, quote: true, ul: [true, 'rtl'], ol: 'ltr', code: 'ltr', page: true });
  });
});

test('every tool box is one box: the same fill, and the same room above its first line and below its last', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.result(t.tool('Bash', { command: 'ls' }).id, 'a');
  t.result(t.tool('Grep', { pattern: 'x' }).id, 'one\ntwo');
  t.result(t.tool('WebFetch', { url: 'https://example.test' }).id, 'page');
  t.result(t.tool('mcp__db__query', { sql: 'select 1' }).id, 'rows: 1');
  t.result(t.tool('mcp__db__ping', {}).id, 'pong');
  t.text('Done.');
  await on(t, { name: 'tool-boxes' }, async (page) => {
    await press(page, '.group-head');
    await page.frames();
    await page.evaluate("[...document.querySelectorAll('.row .chev[aria-expanded=false]')].map((e) => e.dataset.row).forEach((row) => document.querySelector(`.row .chev[data-row='${row}']`).click()), true");
    await page.frames();
    const boxes = await page.evaluate("[...document.querySelectorAll('.row > .block')].map((b) => { const r = b.getBoundingClientRect(); const first = b.firstElementChild.getBoundingClientRect(); const last = b.lastElementChild.getBoundingClientRect(); return { fill: getComputedStyle(b).backgroundColor, above: Math.round(first.top - r.top), below: Math.round(r.bottom - last.bottom) }; })");
    assert.equal(boxes.length, 5);
    for (const box of boxes) assert.deepEqual(box, boxes[0]);
    assert.equal(boxes[0].above, boxes[0].below);
  });
});

test('the numbers of a long list stay inside the reply, whatever their length; a short list keeps its indent', { skip }, async () => {
  for (const [start, wide] of [[1, false], [98, false], [1000, true], [12345, true], [999999999, true]]) {
    await on(reply(`${start}. first item`), { width: 320 }, async (page) => {
      const m = await page.evaluate(`(() => {
        const ol = document.querySelector('.md ol');
        const probe = document.createElement('span');
        probe.textContent = '${start}. ';
        probe.style.whiteSpace = 'pre';
        ol.firstElementChild.append(probe);
        const number = probe.getBoundingClientRect().width;
        probe.remove();
        return { room: parseFloat(getComputedStyle(ol).paddingInlineStart), number };
      })()`);
      if (wide) assert.ok(m.room >= m.number, `${start}: ${m.room} px for a number of ${m.number}`);
      else assert.equal(m.room, 20, `${start}: the indent of every list`);
    });
  }
});

test('a compaction tells the time as the messages around it do, and one search reads "once"', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.result(t.tool('Grep', { pattern: 'x' }).id, 'one');
  t.text('Found.');
  t.compact({ trigger: 'manual', pre: 168000 });
  await on(t, {}, async (page) => {
    assert.deepEqual(await texts(page, '.group-head .sentence'), ['Searched once']);
    const [label] = await texts(page, '.divider .label');
    const [time] = await texts(page, '.actions-row .msg-time');
    assert.ok(label.endsWith(` \u00b7 ${time}`), `${label} against ${time}`);
  });
});

const WAIT = 'Still running. I will tell you when it is ready.';
const LET_KNOW = 'Still running; I\u2019ll let you know once it is ready.';
/** A session that waits for background work: a prompt, a first line, then one wake per line of `lines`. */
const waiting = (lines) => {
  const t = new Transcript();
  t.user('Build all of it.');
  t.text('Started.');
  lines.forEach((line, i) => wake(t, i, line));
  return t;
};
const wake = (t, i, line) => {
  t.user(`<task-notification>\n<task-id>b${i}</task-id>\n<status>completed</status>\n<summary>Background command ${i} completed</summary>\n</task-notification>`);
  if (line) t.text(line);
};
/** The replies on screen, top to bottom, and what the line above the latest of a run says. */
const shown = (page) => page.evaluate("({ replies: [...document.querySelectorAll('.tx-item.reply .md')].map((e) => e.textContent.trim()), folds: [...document.querySelectorAll('.fold-toggle')].map((e) => `${e.textContent.trim()} ${e.getAttribute('aria-expanded')}`) })");

test('repeated closing lines fold into the latest one, which opens them in their places by mouse and keyboard; every notification stays', { skip }, async () => {
  await on(waiting([WAIT, LET_KNOW, WAIT, WAIT]), { name: 'closing-lines' }, async (page) => {
    const closed = { replies: ['Started.', WAIT], folds: ['3 earlier like this false'] };
    const open = { replies: ['Started.', WAIT, LET_KNOW, WAIT, WAIT], folds: ['3 earlier like this true'] };
    assert.deepEqual(await shown(page), closed);
    assert.equal(await page.evaluate("document.querySelectorAll('.tx-item.notice').length"), 4);
    const pitch = await page.evaluate("(() => { const y = [...document.querySelectorAll('.tx-item.notice')].map((e) => Math.round(e.getBoundingClientRect().bottom)); return [...new Set(y.slice(1).map((v, i) => v - y[i]))]; })()");
    assert.equal(pitch.length, 1, `the notifications stand on one pitch: ${pitch}`);
    await press(page, '.fold-toggle');
    await page.frames();
    assert.deepEqual(await shown(page), open);
    await page.evaluate("document.querySelector('.fold-toggle').focus(), true");
    for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
    await page.frames();
    assert.deepEqual(await shown(page), closed);
    assert.equal(await page.evaluate("document.activeElement.className.includes('fold-toggle')"), true, 'the focus stays on the line');
  });
});

test('closing lines with news, a list, a table, code or a question all stay, and so does a line that ends a wake with a change', { skip }, async () => {
  const lines = [WAIT, 'The lint step failed. I will tell you when the rest is ready.', WAIT, `${WAIT}\n\n- one\n- two`, WAIT, '| a | b |\n|---|---|\n| 1 | 2 |', WAIT, 'Still running `npm test`.', WAIT, 'Still running. Shall I stop it?', WAIT, 'Still running, 2 of 5.', 'Still running, 3 of 5.'];
  const t = waiting(lines);
  wake(t, 20);
  t.result(t.tool('Edit', { file_path: '/w/repo/a.js', old_string: 'a', new_string: 'b' }).id, 'The file has been updated.');
  t.text('Still running, 3 of 5.');
  await on(t, { height: 1600 }, async (page) => {
    const { replies, folds } = await shown(page);
    assert.equal(replies.length, 1 + lines.length + 1);
    assert.deepEqual(folds, []);
  });
});

test('live, a new closing line takes the place of the one before it, an opened run stays open, and a change after the line sets it free', { skip }, async () => {
  const t = waiting([WAIT]);
  await on(t, { working: { since: Date.now(), phase: 'wait' } }, async (page, { grow }) => {
    assert.deepEqual(await shown(page), { replies: ['Started.', WAIT], folds: [] });
    wake(t, 1, LET_KNOW);
    await grow();
    assert.deepEqual(await shown(page), { replies: ['Started.', LET_KNOW], folds: ['1 earlier like this false'] });
    await press(page, '.fold-toggle');
    wake(t, 2, WAIT);
    await grow();
    assert.deepEqual(await shown(page), { replies: ['Started.', WAIT, LET_KNOW, WAIT], folds: ['2 earlier like this true'] });
    await press(page, '.fold-toggle');
    t.tool('Edit', { file_path: '/w/repo/a.js', old_string: 'a', new_string: 'b' });
    await grow();
    assert.deepEqual(await shown(page), { replies: ['Started.', LET_KNOW, WAIT], folds: ['1 earlier like this false'] });
  });
});

test('a folded line is reached by a search hit, stays in view when it is bookmarked, and the latest copies its own words', { skip }, async () => {
  await on(waiting([WAIT, LET_KNOW, WAIT]), {}, async (page, { stand }) => {
    const { items } = await stand.session.window(0, stand.session.size);
    const hidden = items.find((i) => i.md === LET_KNOW);
    await page.post({ type: 'transcript.bookmarks', ids: [hidden.id] });
    await page.frames();
    assert.deepEqual(await shown(page), { replies: ['Started.', LET_KNOW, WAIT], folds: ['2 earlier like this false'] });
    await page.post({ type: 'transcript.bookmarks', ids: [] });
    await page.frames();
    assert.deepEqual((await shown(page)).replies, ['Started.', WAIT]);
    await page.evaluate("(() => { const set = DataTransfer.prototype.setData; DataTransfer.prototype.setData = function (type, text) { if (type === 'text/plain') window.__copied = text; return set.call(this, type, text); }; })(), true");
    // A real click: the browser lets a page write the clipboard only on one.
    const at = await page.evaluate("(() => { const r = document.querySelector('.actions-row.always [data-act=copy]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    await page.waitFor('window.__copied', { what: 'the copy' });
    assert.equal((await page.evaluate('window.__copied')).trim(), WAIT, 'the reply alone, without the line above it');
    await page.post({ type: 'transcript.reveal', epoch: stand.session.epoch, item: hidden.i, terms: ['know'] });
    await page.waitFor("document.querySelector('.tx-item.reply.tx-flash')", { what: 'the line of the search hit' });
    assert.equal(await page.evaluate("document.querySelector('.tx-flash .md').textContent.trim()"), LET_KNOW);
    assert.deepEqual((await shown(page)).folds, ['2 earlier like this true']);
  });
});
