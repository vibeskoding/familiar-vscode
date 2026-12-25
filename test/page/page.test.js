'use strict';
// The transcript page in a real browser: the built script, the panel's policy, the real index and windows behind it (stand-in.js).
// Skipped, with the reason, when no Chrome or Chromium is found. Every page closes with its test; the browser and the server stop in `after`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { MAX_PARSED_PROMPT_BYTES } = require('../../src/core/transcript-session');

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

/** Write `transcript` and open the page on it. Resolves `{ page, stand, done }`; `scroll` and `bookmarks` seed the stand-in. */
async function open(transcript, { width, height, scroll = null, working = null, live, bookmarks = [], dpr, timezone, theme } = {}) {
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file, scroll, working, live, bookmarks });
  const page = await browser.openPage(chrome, server, { width, height, dpr, theme });
  page.onMessage = stand.attach(page);
  if (timezone) await page.send('Emulation.setTimezoneOverride', { timezoneId: timezone });
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0 || document.getElementById('tx-status').textContent !== ''", { what: 'the first items' });
  await page.frames();
  return { page, stand, done: () => page.close() };
}

const text = (page, selector) => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.textContent.trim())`);
const count = (page, selector) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
const click = (page, selector, index = 0) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)})[${index}].click(), true`);

/** Our own code must not break the policy: only the diagram library's temporary elements may be refused. */
async function ownCspViolations(page) {
  return (await page.evaluate('window.__csp')).filter((v) => !/dist\/webview\/mermaid\.js/.test(v));
}

function sample() {
  const t = new Transcript();
  t.user('Please refactor the parser and explain what you changed. '.repeat(3));
  t.thinking('plan');
  const r = t.tool('Read', { file_path: '/w/repo/src/a.js', offset: 10, limit: 20 });
  t.result(r.id, 'x');
  const e = t.tool('Edit', { file_path: '/w/repo/src/a.js', old_string: 'let a = 1', new_string: 'let a = 2' });
  t.result(e.id, 'ok', { extra: { toolUseResult: { structuredPatch: [{ oldStart: 4, newStart: 4, lines: [' c', '-let a = 1', '+let a = 2', ' d'] }] } } });
  const c = t.tool('Bash', { command: 'npm test --silent', description: 'Run tests' });
  t.result(c.id, 'ok\n1 passing\n');
  const reply = t.text('Here is **bold**, `code`, a [link](https://example.test/x?a=1&b=2) and a table:\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nconst x = 1;\nfunction f() { return "s"; }\n```\n');
  return { t, reply };
}

test('the page draws the user bubble, the group header sentence and figures, and the reply; the policy is never broken by our own code', { skip }, async () => {
  const { t } = sample();
  const { page, done } = await open(t);
  try {
    assert.match((await text(page, '.tx-item.user .bubble-text'))[0], /^Please refactor the parser/);
    assert.equal(await count(page, '.tx-item.user .bubble-chev:not([hidden])'), 0, 'a three-line message is whole: no clamp chevron');
    assert.deepEqual(await text(page, '.group-head .sentence'), ['Read a file, ran a command, edited a file']);
    assert.deepEqual(await text(page, '.group-head .figs .add'), ['+1']);
    assert.deepEqual(await text(page, '.group-head .figs .del'), ['\u22121']);
    assert.equal(await count(page, '.md strong'), 1);
    assert.equal(await count(page, '.md a[data-url]'), 1);
    assert.equal(await count(page, '.md .table'), 1);
    assert.equal(await count(page, 'figure.code'), 1);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
    assert.deepEqual(await ownCspViolations(page), []);
    assert.equal(await page.evaluate("document.getElementById('tx-scroller').getAttribute('role')"), 'log');
  } finally {
    await done();
  }
});

test('hostile transcript text never becomes markup, runs nothing and loads nothing; a link opens only through the host', { skip }, async () => {
  const t = new Transcript();
  t.user('<img src=x onerror="window.__pwned=1"> <script>window.__pwned=2</script>');
  t.text([
    '<script>window.__pwned = 3</script>',
    '',
    'Click [here](javascript:window.__pwned=4) or [there](https://example.test/ok) or [bad](https://u:p@evil.test/).',
    '',
    '![tracker](https://evil.test/p.png)',
    '',
    '<img src=x onerror="window.__pwned=5">',
    '',
    '| a |\n|---|\n| <img src=x onerror="window.__pwned=6"> |',
    '',
    '```html\n<script>window.__pwned = 7</script>\n```',
  ].join('\n'));
  const call = t.tool('Bash', { command: 'echo "<script>window.__pwned=8</script>"' });
  t.result(call.id, '<img src=x onerror="window.__pwned=9">');
  const { page, stand, done } = await open(t);
  try {
    await page.frames();
    assert.equal(await count(page, '#tx-rows script, #tx-rows img, #tx-rows iframe, #tx-rows style, #tx-rows link, #tx-rows object, #tx-rows embed'), 0);
    assert.equal(await count(page, '#tx-rows [onerror], #tx-rows [onload], #tx-rows [onclick]'), 0);
    assert.equal(await page.evaluate('window.__pwned === undefined'), true);
    assert.match((await text(page, '.tx-item.user .bubble-text'))[0], /<img src=x onerror=/, 'shown as text');
    const hrefs = await page.evaluate("[...document.querySelectorAll('#tx-rows a')].map((a) => a.getAttribute('data-url'))");
    assert.deepEqual(hrefs, ['https://example.test/ok']);
    await click(page, '.md a[data-url]');
    await page.frames();
    await stand.idle();
    assert.deepEqual(stand.calls.links, ['https://example.test/ok']);
    assert.match((await text(page, '.md'))[0], /Click here or there or bad\./, 'the label of a refused link stays as text');
    assert.deepEqual(await ownCspViolations(page), []);
  } finally {
    await done();
  }
});

test('a tool group opens on a click; an edit row starts open with the gutter, the markers and the changed words; a command row opens on its chevron', { skip }, async () => {
  const { t } = sample();
  const { page, stand, done } = await open(t);
  try {
    assert.equal(await count(page, '.group-rows'), 0, 'a finished group starts closed');
    assert.equal(await page.evaluate("document.querySelector('.group-head').getAttribute('aria-expanded')"), 'false');
    await click(page, '.group-head');
    await page.frames();
    assert.equal(await page.evaluate("document.querySelector('.group-head').getAttribute('aria-expanded')"), 'true');
    assert.deepEqual(await text(page, '.row .kind'), ['Read', 'Edit', 'Bash']);
    assert.equal(await count(page, '.diff-row.add'), 1);
    assert.equal(await count(page, '.diff-row.del'), 1);
    assert.deepEqual(await text(page, '.diff-row .mk'), ['', '\u2212', '+', '']);
    assert.deepEqual(await text(page, '.diff-row .ln'), ['4', '5', '5', '6'], 'the old number on the removed line, the new number on the rest');
    assert.deepEqual(await text(page, '.diff-row .word'), ['1', '2'], 'the changed words are marked on both lines');
    assert.equal(await count(page, '.cmd-line'), 0, 'a command row starts closed');
    await click(page, '.row .chev', 1);
    await page.frames();
    assert.deepEqual(await text(page, '.cmd-line .prompt'), ['$']);
    assert.match((await text(page, '.block.cmd'))[0], /npm test --silent/);
    assert.match((await text(page, '.cmd .out'))[0], /1 passing/);
    await click(page, '.file-link', 0);
    await stand.idle();
    assert.deepEqual(stand.calls.files, [{ path: '/w/repo/src/a.js', line: 10 }], 'the read row opens its file at its first line, resolved by the host');
    assert.deepEqual(await text(page, '.file-link'), ['a.js', 'a.js']);
    await click(page, '.collapse');
    await page.frames();
    assert.equal(await count(page, '.group-rows'), 0, 'the collapse link closes the group');
  } finally {
    await done();
  }
});

test('keyboard: the group header is a button with aria-expanded and Enter toggles it; icons are hidden from assistive technology and buttons have names', { skip }, async () => {
  const { t } = sample();
  const { page, done } = await open(t);
  try {
    await page.evaluate("document.querySelector('.group-head').focus(), true");
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await page.frames();
    assert.equal(await page.evaluate("document.querySelector('.group-head').getAttribute('aria-expanded')"), 'true');
    assert.equal(await page.evaluate("document.activeElement.classList.contains('group-head')"), true, 'keyboard focus stays on the header after the group is drawn again');
    await page.evaluate("(() => { const chev = document.querySelectorAll('.row .chev')[1]; window.__row = chev.dataset.row; chev.focus(); return true; })()");
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await page.frames();
    assert.equal(await page.evaluate("document.activeElement.matches('button.chev[data-row=\"' + window.__row + '\"]') && document.activeElement.getAttribute('aria-expanded') === 'true'"), true, 'and on the chevron of the row that was opened');
    const unnamed = await page.evaluate("[...document.querySelectorAll('#transcript button')].filter((b) => !b.hidden && !(b.getAttribute('aria-label') || b.textContent.trim() || b.title)).length");
    assert.equal(unnamed, 0, 'every button has a name');
    assert.equal(await page.evaluate("[...document.querySelectorAll('#transcript svg')].every((s) => s.getAttribute('aria-hidden') === 'true')"), true);
    assert.equal(await page.evaluate("document.getElementById('tx-scroller').tabIndex"), 0, 'the list can be reached by keyboard');
  } finally {
    await done();
  }
});

test('TRN-A2: a table of 50 body rows draws all of them with no Show all; 51 draw 50 and offer Show all 51 rows; Copy as Markdown copies every row', { skip }, async () => {
  const table = (n) => `| h1 | h2 |\n|---|---|\n${Array.from({ length: n }, (_, i) => `| r${i} | ${i} |`).join('\n')}\n`;
  const t = new Transcript();
  t.user('go');
  t.text(`Fifty:\n\n${table(50)}`);
  t.text(`Fifty-one:\n\n${table(51)}`);
  const { page, stand, done } = await open(t);
  try {
    const tables = await page.evaluate("[...document.querySelectorAll('.table')].map((tb) => [tb.querySelectorAll('tbody tr:not([hidden])').length, tb.querySelectorAll('tbody tr').length, !!tb.querySelector('[data-act=\"table-more\"]')])");
    assert.deepEqual(tables, [[50, 50, false], [50, 50, true]], 'the rows past 50 are not in the DOM until asked for');
    assert.deepEqual(await text(page, '[data-act="table-more"]'), ['Show all 51 rows']);
    await click(page, '[data-act="table-more"]');
    const visibleRows = (n) => page.evaluate(`document.querySelectorAll('.table')[1].querySelectorAll('tbody tr:not([hidden])').length === ${n}`);
    assert.equal(await visibleRows(51), true);
    assert.deepEqual(await text(page, '[data-act="table-more"]'), ['Show fewer rows']);
    await click(page, '[data-act="table-more"]');
    assert.equal(await visibleRows(50), true, 'Show fewer rows returns to 50');
    await click(page, '.table [data-act="copy-menu"]', 1);
    await page.evaluate("[...document.querySelectorAll('.copy-menu [role=\"menuitem\"]')].find((e) => e.textContent === 'Copy as Markdown').click(), true");
    await stand.idle();
    assert.equal(stand.calls.clips.length, 1);
    assert.equal(stand.calls.clips[0].split('\n').length, 2 + 51, 'the header, the divider and all 51 rows');
    assert.match(stand.calls.clips[0], /\| r50 \| 50 \|$/);
  } finally {
    await done();
  }
});

test('code colouring: a language file is loaded only for a block that needs it, and the block is coloured', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.text('```js\nconst answer = 42; // note\n```\n\n```nosuchlang\nplain text\n```\n');
  const { page, done } = await open(t);
  try {
    await page.waitFor("document.querySelector('figure.code[data-lang=\"js\"] code.hljs .hljs-keyword')", { what: 'coloured code' });
    const loaded = await page.evaluate("performance.getEntriesByType('resource').map((r) => r.name).filter((n) => /\\/lang\\//.test(n)).map((n) => n.split('/').pop())");
    assert.deepEqual(loaded, ['javascript.js']);
    assert.equal(await count(page, 'figure.code[data-lang="nosuchlang"] code.hljs'), 0, 'an unknown language stays plain');
    assert.equal(await page.evaluate("performance.getEntriesByType('resource').some((r) => /mermaid/.test(r.name))"), false, 'the diagram library is not loaded without a diagram');
  } finally {
    await done();
  }
});

test('FC-TRN-26: a diagram draws as an image on first sight and loads the library then; Show source and Show diagram switch; the choice survives a redraw; a bad diagram selects Source with one error line', { skip }, async () => {
  const t = new Transcript();
  t.user('draw');
  t.text('```mermaid\ngraph TD; A-->B;\n```\n\n```mermaid\ngraph TD; A-->\n```\n');
  const { page, stand, done } = await open(t);
  try {
    await page.waitFor("document.querySelectorAll('figure.diagram')[0].querySelector('img')", { what: 'the first diagram', ms: 20000 });
    assert.equal(await page.evaluate("document.querySelector('figure.diagram img').src.startsWith('data:image/svg+xml')"), true, 'shown as an image, never inline');
    assert.equal(await page.evaluate("performance.getEntriesByType('resource').filter((r) => /mermaid\\.js/.test(r.name)).length"), 1, 'loaded once');
    assert.deepEqual(await ownCspViolations(page), []);
    assert.equal(await page.evaluate("document.querySelectorAll('figure.diagram')[0].dataset.view"), 'preview');
    await page.waitFor("document.querySelectorAll('figure.diagram')[1].querySelector('.diagram-status').dataset.state === 'error'", { what: 'the parse error', ms: 20000 });
    const bad = await page.evaluate("(() => { const f = document.querySelectorAll('figure.diagram')[1]; return [f.dataset.view, f.querySelector('.diagram-status').textContent]; })()");
    assert.equal(bad[0], 'source', 'a diagram that does not parse selects Source');
    assert.match(bad[1], /^Diagram error: .+/);
    assert.ok(bad[1].length <= 'Diagram error: '.length + 140, 'one line of at most 140 characters');
    await click(page, 'figure.diagram .diagram-toggle', 0);
    assert.equal(await page.evaluate("document.querySelectorAll('figure.diagram')[0].dataset.view"), 'source');
    assert.match((await text(page, 'figure.diagram .diagram-source'))[0], /graph TD; A-->B;/);
    // A re-render of the same item (a new window of items for it) keeps the choice.
    await stand.page.post({ type: 'transcript.items', epoch: stand.session.epoch, from: 1, items: (await stand.session.window(1, 2)).items });
    await page.frames();
    await page.waitFor("document.querySelectorAll('figure.diagram').length === 2", { what: 'the diagrams again' });
    assert.equal(await page.evaluate("document.querySelectorAll('figure.diagram')[0].dataset.view"), 'source', 'the choice survives');
    await click(page, 'figure.diagram [data-act="diagram-copy"]', 0);
    await stand.idle();
    assert.deepEqual(stand.calls.clips, ['graph TD; A-->B;'], 'Copy copies the source, never the picture');
  } finally {
    await done();
  }
});

test('compaction, unsupported and large items are rows; the rest of the transcript still draws', { skip }, async () => {
  const t = new Transcript();
  t.user('a');
  t.compact({ trigger: 'auto', pre: 168000, post: 21000 });
  t.summary('The **summary** text');
  t.raw({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'brand-new-block' }] } });
  t.text('x'.repeat(MAX_PARSED_PROMPT_BYTES));
  t.text('after the large item');
  const { page, stand, done } = await open(t);
  try {
    assert.match((await text(page, '.divider .label'))[0], /^Auto-compacted \u00b7 84% of 200k context \u00b7 \d{2}:\d{2}$/);
    assert.equal(await count(page, '.compact .summary'), 0, 'the summary starts closed');
    await click(page, '[data-act="compact"]');
    await page.frames();
    assert.match((await text(page, '.compact .summary'))[0], /The summary text/);
    assert.deepEqual(await text(page, '.tx-item.note.unsupported .note-text'), ['Unsupported item: assistant']);
    assert.match((await text(page, '.tx-item.note.large .note-text'))[0], /^Large item \(32\.0 MiB\)$/);
    assert.deepEqual(await text(page, '.tx-item.reply .md'), ['after the large item'], 'the rest draws');
    await click(page, '.tx-item.large [data-act="open"]');
    await stand.idle();
    assert.deepEqual(stand.calls.opens.length, 1);
  } finally {
    await done();
  }
});

test('a large record is drawn in pages: the first page at once, "Show more" until the end, the DOM stays small and nothing is refused', { skip }, async () => {
  const t = new Transcript();
  t.user('a');
  t.text(`BEGIN${'x'.repeat(MAX_PARSED_PROMPT_BYTES)}END`);
  t.text('after the large item');
  const { page, stand, done } = await open(t);
  try {
    await page.waitFor("document.querySelector('.tx-item.note.large .large-text')", { what: 'the first page', ms: 10000 });
    assert.equal(await count(page, '.tx-item.large .large-text'), 1);
    const before = await page.evaluate("document.querySelector('.large-text').textContent.length");
    assert.ok(before > 1000 && before <= 70000, `a first page of ${before} characters`);
    assert.match((await text(page, '.tx-item.large [data-act=\"large-more\"]'))[0], /^Show more \(.+ left\)$/);
    const domBefore = await page.evaluate('document.getElementsByTagName("*").length');
    for (let n = 0; n < 3; n += 1) {
      const have = await page.evaluate("document.querySelector('.large-text').textContent.length");
      await click(page, '.tx-item.large [data-act="large-more"]');
      await page.waitFor(`document.querySelector('.large-text').textContent.length > ${have}`, { what: 'the next page', ms: 10000 });
    }
    assert.ok(await page.evaluate("document.querySelector('.large-text').textContent.length") > 3 * 60000, 'four pages are drawn');
    assert.equal(await page.evaluate('document.getElementsByTagName("*").length'), domBefore, 'more pages add text, not elements');
    assert.deepEqual(await text(page, '.tx-item.reply .md'), ['after the large item'], 'the rest draws');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
    assert.equal(stand.calls.opens.length, 0);
  } finally {
    await done();
  }
});

test('the working line shows with a verb and the elapsed time, hides, and the group of the running turn is open', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.tool('Bash', { command: 'sleep 9' });
  const { page, done } = await open(t, { working: { since: Date.now() - 5000, phase: 'run' } });
  try {
    assert.match((await text(page, '.working .verb'))[0], /^.+\u2026$/);
    assert.match((await text(page, '.working .elapsed'))[0], /^[5-9]s$/);
    assert.equal(await count(page, '.working kbd, .stop-hint'), 0, 'no keycap and no "to stop" text on the working line');
    const geometry = await page.evaluate(`(() => {
      const box = (selector) => document.querySelector('.working ' + selector).getBoundingClientRect();
      const dots = box('.dots'); const verb = box('.verb'); const elapsed = box('.elapsed');
      return { mark: dots.width, toVerb: verb.left - dots.right, toElapsed: elapsed.left - verb.right };
    })()`);
    const rise = await page.evaluate(`(() => { const row = document.querySelector('.group-rows .row').getBoundingClientRect(); const v = document.querySelector('.working .verb').getBoundingClientRect(); return (v.top + v.height / 2) - (row.top + row.height / 2); })()`);
    assert.ok(Math.abs(rise - 24) < 2, `LC-143: the working line is a quiet row (owner, 2026-12-25), one row pitch under the last row: 24, got ${rise}`);
    assert.equal(geometry.mark, 12.5, 'LC-144: the mark is 12.5 wide');
    assert.ok(Math.abs(geometry.toVerb - 8) < 0.5, `8 to the verb, got ${geometry.toVerb}`);
    assert.ok(Math.abs(geometry.toElapsed - 7) < 0.5, `7 to the elapsed time, got ${geometry.toElapsed}`);
    await page.evaluate("document.getElementById('tx-latest').hidden = false, document.getElementById('tx-dot').hidden = false, true");
    const button = await page.evaluate(`(() => { const b = document.getElementById('tx-latest').getBoundingClientRect(); const d = document.getElementById('tx-dot').getBoundingClientRect();
      return { size: b.width, dx: (d.left + d.width / 2) - (b.left + b.width / 2), dy: (b.top + b.height / 2) - (d.top + d.height / 2), centred: Math.abs((b.left + b.width / 2) - (() => { const c = document.getElementById('tx-spacer').getBoundingClientRect(); return c.left + c.width / 2; })()) }; })()`);
    assert.equal(button.size, 29);
    assert.ok(Math.abs(button.dx - 10.7) < 0.6 && Math.abs(button.dy - 10) < 0.6, `LC-216: dot centre 10.7 right and 10 above, got ${button.dx}, ${button.dy}`);
    assert.ok(button.centred < 1, 'the button is centred on the column (not on the panel, which has a scrollbar gutter)');
    if (process.env.FAMILIAR_SHOT_DIR) {
      const shot = await page.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.FAMILIAR_SHOT_DIR, 'work-live-state.png'), Buffer.from(shot.data, 'base64'));
    }
    await page.evaluate("document.getElementById('tx-latest').hidden = true, document.getElementById('tx-dot').hidden = true, true");
    assert.equal(await count(page, '.group-rows'), 1, 'a running group lists its rows');
    assert.deepEqual(await text(page, '.group-head .sentence'), ['Ran a command']);
    assert.deepEqual(await text(page, '.group-head .suffix'), ['\u00b7 1 running']);
    await page.post({ type: 'transcript.working', working: null });
    await page.frames();
    assert.equal(await count(page, '.working'), 0);
    assert.equal(await count(page, '.group-rows'), 0, 'a stopped group is closed again');
    assert.deepEqual(await text(page, '.group-head .sentence'), ['Ran a command']);
  } finally {
    await done();
  }
});

test('bookmark: the reply action posts the reply id; the host answers and the glyph shows it is set', { skip }, async () => {
  const { t, reply } = sample();
  const { page, stand, done } = await open(t);
  try {
    assert.equal(await page.evaluate("document.querySelector('[data-act=\"bookmark\"]').getAttribute('aria-pressed')"), 'false');
    await click(page, '[data-act="bookmark"]');
    await page.waitFor("document.querySelector('[data-act=\"bookmark\"]').getAttribute('aria-pressed') === 'true'", { what: 'the bookmark set' });
    assert.deepEqual([...stand.bookmarks], [reply]);
    assert.equal(await page.evaluate("document.querySelector('[data-act=\"bookmark\"]').getAttribute('aria-label')"), 'Remove bookmark');
    await click(page, '[data-act="bookmark"]');
    await page.waitFor("document.querySelector('[data-act=\"bookmark\"]').getAttribute('aria-pressed') === 'false'", { what: 'the bookmark removed' });
  } finally {
    await done();
  }
});

function longTranscript(turns) {
  const t = new Transcript();
  for (let i = 0; i < turns; i += 1) {
    t.user(`Question number ${i}`);
    t.text(`Answer ${i}\n\n${'A line of the answer that is long enough to wrap in a narrow panel. '.repeat(1 + (i % 7))}\n\n- item one\n- item two`);
  }
  return t;
}

/** The entry at the top of the view and how far its top edge lies above the view's top edge. */
const TOP_OF = `() => {
  const view = document.getElementById('tx-scroller').getBoundingClientRect();
  const el = [...document.querySelectorAll('#tx-rows > .tx-item')].find((e) => e.getBoundingClientRect().bottom > view.top + 1);
  return el ? { i: Number(el.dataset.i), offset: Math.round(view.top - el.getBoundingClientRect().top) } : null;
}`;
const topOf = (page) => page.evaluate(`(${TOP_OF})()`);

/** Polls `check()` in this process until it is truthy (10 s at most, then fails with `what`). */
async function until(what, check, ms = 10000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

test('D-1: scrolling away and a rebuilt page (a tab hidden and shown again) loses nothing: the same entry at the same offset, and the end stays the end', { skip }, async () => {
  const t = longTranscript(300);
  const first = await open(t, { height: 700 });
  let before;
  let after;
  let scroll;
  try {
    await first.page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight * 0.4; return true; })()");
    // Until the host has the position (the page reports it after the scroll settles), not a fixed 700 ms: a slow runner took longer (macOS CI).
    await until('the host to know the scrolled position', async () => {
      const known = first.stand.scroll;
      return known && known.stick === false && known.anchor > 50 && (await first.page.saved()).scroll.anchor === known.anchor;
    });
    await first.page.frames();
    await first.stand.idle();
    before = await topOf(first.page);
    scroll = first.stand.scroll;
    assert.ok(scroll && scroll.stick === false && scroll.anchor > 50, `the host knows the position: ${JSON.stringify(scroll)}`);
    assert.equal((await first.page.saved()).scroll.anchor, scroll.anchor, 'the page also saved it (a window reload restores from there)');
  } finally {
    await first.done();
  }
  const second = await open(t, { height: 700, scroll });
  try {
    // The rebuilt page draws the saved entry at the top: waited for (bounded), not a fixed 500 ms. A page that never gets there fails on the
    // asserts below, which say what it drew; the offset is checked after the frames.
    await second.page.waitFor(`(${TOP_OF})() !== null && (${TOP_OF})().i === ${before.i}`, { what: `entry ${before.i} at the top of the rebuilt page` }).catch(() => undefined);
    await second.page.frames();
    after = await topOf(second.page);
    assert.equal(after.i, before.i, 'the same entry is at the top');
    assert.ok(Math.abs(after.offset - before.offset) <= 2, `offset ${before.offset} vs ${after.offset}`);
  } finally {
    await second.done();
  }
  const third = await open(t, { height: 700, scroll: { anchor: 299 * 2, offset: 0, stick: true } });
  try {
    assert.equal(await third.page.evaluate("(() => { const s = document.getElementById('tx-scroller'); return s.scrollHeight - s.scrollTop - s.clientHeight <= 8; })()"), true, 'a view at the end stays at the end');
  } finally {
    await third.done();
  }
});

test('a message of the host handled between the reader\'s scroll and its scroll event does not pull the view back to the end', { skip }, async () => {
  const t = longTranscript(40);
  const { page, stand, done } = await open(t, { height: 600 });
  try {
    await new Promise((r) => setTimeout(r, 400));
    await stand.idle();
    // One task, as when the message is already waiting: scroll up, then the host's delivery state for a message being sent, which follows the end.
    const out = await page.evaluate(`(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = Math.floor(s.scrollHeight * 0.4); const at = s.scrollTop;
      window.dispatchEvent(new MessageEvent('message', { data: { v: ${browser.PROTOCOL}, type: 'queue.items', items: [] } }));
      window.familiarTranscript.setFocus(false); window.familiarTranscript.setCompacting(true); return { at, after: s.scrollTop }; })()`);
    assert.equal(out.after, out.at, 'the view stays where the reader put it');
  } finally {
    await done();
  }
});

test('live tail: a turn appended while the view follows the end stays in view and is announced; scrolled up, the view stays put, the new-content dot shows and the button returns to the end', { skip }, async () => {
  const t = longTranscript(40);
  const { page, stand, done } = await open(t, { height: 600 });
  const file = stand.session.file;
  const grow = async (label) => {
    const more = new Transcript({ start: Date.parse('2026-12-02T00:00:00Z') });
    more.leaf = stand.session.index.uuid[stand.session.index.chain[stand.session.index.chain.length - 1]];
    more.user(`Live question ${label}`);
    more.text(`Live answer ${label}`);
    fs.appendFileSync(file, more.text_());
    await stand.grew();
    await page.frames();
  };
  try {
    const atEnd = () => page.evaluate("(() => { const s = document.getElementById('tx-scroller'); return s.scrollHeight - s.scrollTop - s.clientHeight <= 8; })()");
    assert.equal(await atEnd(), true);
    await grow('one');
    await page.waitFor("[...document.querySelectorAll('.md')].some((e) => e.textContent.includes('Live answer one'))", { what: 'the live answer' });
    assert.equal(await atEnd(), true, 'following the end');
    assert.match(await page.evaluate("document.querySelector('.sr-only').textContent"), /Live answer one/, 'announced politely');
    await page.evaluate("(() => { document.getElementById('tx-scroller').scrollTop = 0; return true; })()");
    await page.frames();
    const top = await topOf(page);
    assert.equal(await page.evaluate("document.getElementById('tx-latest').hidden"), false, 'the jump button shows away from the end');
    await grow('two');
    assert.deepEqual(await topOf(page), top, 'the view did not move');
    assert.equal(await page.evaluate("document.getElementById('tx-dot').hidden"), false, 'the new-content dot shows');
    await page.evaluate("document.getElementById('tx-latest').click(), true");
    await page.frames();
    assert.equal(await atEnd(), true);
    assert.equal(await page.evaluate("document.getElementById('tx-latest').hidden && document.getElementById('tx-dot').hidden"), true);
    // A gap in the sequence asks the host to send everything again.
    const readyBefore = stand.received.filter((m) => m.type === 'ready').length;
    await page.post({ type: 'transcript.append', epoch: stand.session.epoch, seq: 99, from: 0, n: 1, est: [10], items: [] });
    await page.frames();
    await stand.idle();
    assert.equal(stand.received.filter((m) => m.type === 'ready').length, readyBefore + 1);
  } finally {
    await done();
  }
});

test('a turn that lands right after a programmatic scroll to the end is followed (the stick flag may lag the scroll event)', { skip }, async () => {
  const t = longTranscript(60);
  const { page, stand, done } = await open(t, { height: 600 });
  try {
    await page.evaluate("(() => { document.getElementById('tx-scroller').scrollTop = 0; return true; })()");
    await page.frames();
    await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight; return true; })()");
    const more = new Transcript({ start: Date.parse('2026-12-02T00:00:00Z') });
    more.leaf = stand.session.index.uuid[stand.session.index.chain[stand.session.index.chain.length - 1]];
    more.user('Right after');
    more.text('Followed answer');
    fs.appendFileSync(stand.session.file, more.text_());
    await stand.grew();
    await page.waitFor("[...document.querySelectorAll('.md')].some((e) => e.textContent.includes('Followed answer'))", { what: 'the answer in view' });
    assert.equal(await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); return s.scrollHeight - s.scrollTop - s.clientHeight <= 8; })()"), true);
  } finally {
    await done();
  }
});

test('a waiting bubble drawn before the strings arrive shows no raw copy key, is drawn again with its text once they do, and a picture token is a chip, never raw text', { skip }, async () => {
  const { t } = sample();
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, scroll: null, working: null, live: undefined, bookmarks: [] });
  const page = await browser.openPage(chrome, server, {});
  const handler = stand.attach(page);
  const early = [];
  page.onMessage = (message) => early.push(message);
  try {
    await browser.load(page);
    await page.evaluate("window.familiarTranscript.setDelivery('c1', 'queued', '[Image #1] berkali2 saya bilang'), window.familiarTranscript.setDelivery('c2', 'failed', 'plain'), true");
    assert.deepEqual(await text(page, '.pending .delivery'), ['', ''], 'no string yet: nothing is drawn, least of all a key');
    assert.deepEqual(await text(page, '.pending .bubble-text'), ['', ''], 'the text waits for the strings too: a chip label is a string');
    page.onMessage = handler;
    early.forEach(handler);
    await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the transcript' });
    await page.waitFor("document.querySelector('.pending .delivery').textContent !== ''", { what: 'the delivery line' });
    assert.deepEqual(await text(page, '.pending .delivery'), ['Sent, waiting for the agent', 'Not sent Retry']);
    assert.equal(await count(page, '.pending .bubble-text .chip'), 1, 'the token is a chip without a thumbnail');
    assert.equal(await count(page, '.pending .bubble-text .thumb.has-img'), 0);
    assert.doesNotMatch((await text(page, '.pending .bubble-text'))[0], /\[Image #1\]/);
    assert.equal(await page.evaluate("[...document.querySelectorAll('.pending, .tx-tail')].map((e) => e.textContent).join(' ').match(/\\b(trn|tool|work|cmp)\\.[a-z]/g)"), null, 'no copy key on a waiting bubble');
  } finally {
    await page.close();
  }
});

test('FC-TRN-21: the composer can draw a message that is not in the transcript yet with its delivery line; Not sent offers Retry, which raises an event; Sent clears the line and keeps the bubble until the transcript replaces it', { skip }, async () => {
  const { t } = sample();
  const { page, done } = await open(t);
  try {
    await page.evaluate("window.__retries = []; window.addEventListener('familiar:retry', (e) => window.__retries.push(e.detail.clientId)), true");
    await page.evaluate("window.familiarTranscript.setDelivery('c1', 'sending', 'Hello there'), true");
    assert.deepEqual(await text(page, '.pending .bubble-text'), ['Hello there']);
    assert.deepEqual(await text(page, '.pending .delivery'), ['Sending\u2026']);
    await page.evaluate("window.familiarTranscript.setDelivery('c1', 'queued'), true");
    assert.deepEqual(await text(page, '.pending .delivery'), ['Sent, waiting for the agent']);
    await page.evaluate("window.familiarTranscript.setDelivery('c1', 'failed'), true");
    assert.deepEqual(await text(page, '.pending .delivery'), ['Not sent Retry']);
    assert.equal(await page.evaluate("document.querySelector('.pending .delivery').dataset.state"), 'failed');
    await click(page, '.pending [data-act="retry"]');
    assert.deepEqual(await page.evaluate('window.__retries'), ['c1']);
    await page.evaluate("window.familiarTranscript.setDelivery('c1', 'sent'), true");
    assert.deepEqual([await text(page, '.pending .delivery'), await count(page, '.pending')], [[''], 1]);
    await page.evaluate("window.familiarTranscript.removeDelivery('c1'), true");
    assert.equal(await count(page, '.pending'), 0);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await done();
  }
});

test('the pinned prompt shows while its bubble is above the view and hides at the top', { skip }, async () => {
  const t = new Transcript();
  t.user('Pinned question about the parser');
  t.text(Array.from({ length: 60 }, (_, i) => `Paragraph ${i} of a very long reply.`).join('\n\n'));
  const { page, done } = await open(t, { height: 500 });
  try {
    await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = 600; return true; })()");
    await page.waitFor("!document.getElementById('tx-pinned').hidden", { what: 'the pinned prompt' });
    assert.match((await text(page, '#tx-pinned .pinned-text'))[0], /^Pinned question about the parser$/);
    await page.evaluate("(() => { document.getElementById('tx-scroller').scrollTop = 0; return true; })()");
    await page.waitFor("document.getElementById('tx-pinned').hidden", { what: 'the pin hidden at the top' });
  } finally {
    await done();
  }
});

/** Two long prompts with long replies: the first prompt is long enough to need more than two lines at 400 px. */
function twoPrompts() {
  const t = new Transcript();
  const reply = (tag) => Array.from({ length: 30 }, (_, i) => `${tag} paragraph ${i} of a very long reply.`).join('\n\n');
  t.user(`First question about the parser: ${'it keeps crashing on deeply nested lists and I cannot see why. '.repeat(6)}`);
  t.text(reply('First'));
  t.user('Second question about the lexer');
  t.text(reply('Second'));
  return t;
}

const SECOND_TOP = `(() => {
  const s = document.getElementById('tx-scroller');
  const u = [...document.querySelectorAll('.tx-item.user')].find((e) => /Second question/.test(e.textContent));
  // The scroll position that puts the message at the top of the list's content, just under the floating header (its padding).
  return u ? Math.round(u.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop - parseFloat(getComputedStyle(s).paddingTop)) : null;
})()`;
const BAR = "document.querySelector('#tx-pinned .pinned-bar')";
const PUSH = `new DOMMatrix(getComputedStyle(${BAR}.parentElement).transform).m42`;

async function openTwoAt(width) {
  const opened = await open(twoPrompts(), { width, height: 500 });
  const { page } = opened;
  await page.evaluate("(() => { const r = document.documentElement.style; r.setProperty('--vscode-editor-background', '#111'); r.setProperty('--vscode-editorWidget-background', '#222'); r.setProperty('--vscode-widget-shadow', '#00000066'); return true; })()");
  await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = Math.floor(s.scrollHeight / 2); return true; })()");
  await page.waitFor(`${SECOND_TOP} !== null`, { what: 'the second prompt drawn' });
  return { ...opened, secondTop: await page.evaluate(SECOND_TOP) };
}

const scrollTo = (page, y) => page.evaluate(`(() => { document.getElementById('tx-scroller').scrollTop = ${y}; return true; })()`);

test('the sticky prompt is one floating bubble: one line until opened, frosted glass with a shadow and the composer box edge, no band behind it, and it takes no room', { skip }, async () => {
  const { page, done, secondTop } = await openTwoAt(400);
  try {
    await scrollTo(page, secondTop - 300);
    await page.waitFor(`${BAR} && /^First question/.test(${BAR}.textContent) && ${PUSH} === 0`, { what: 'the first prompt pinned, not pushed' });
    const m = await page.evaluate(`(() => {
      const bar = ${BAR};
      const text = bar.querySelector('.pinned-text');
      const line = parseFloat(getComputedStyle(text).lineHeight);
      const s = getComputedStyle(bar);
      return {
        bars: document.querySelectorAll('.pinned-bar').length, tag: bar.tagName, lines: Math.round(text.getBoundingClientRect().height / line),
        clipped: text.scrollHeight > text.clientHeight, border: s.borderTopWidth, anchor: document.getElementById('tx-pinned').offsetHeight,
        top: bar.getBoundingClientRect().top - document.getElementById('tx-scroller').getBoundingClientRect().top,
        chevron: !!bar.parentElement.querySelector('.pinned-chev'),
        fill: s.backgroundColor, blur: s.backdropFilter, shadow: s.boxShadow, band: bar.parentElement.children.length,
        beside: (() => { const b = bar.getBoundingClientRect(); const hit = document.elementFromPoint(document.querySelector('.tx-spacer').getBoundingClientRect().left + 4, b.top + b.height / 2); return Boolean(hit && hit.closest('#tx-scroller') && !hit.closest('.tx-pinned')); })(),
      };
    })()`);
    assert.equal(m.bars, 1, 'one sticky bubble');
    assert.equal(m.tag, 'BUTTON');
    assert.equal(m.lines, 1, 'clamped to one line');
    assert.equal(m.clipped, true, 'the overflow is cut');
    assert.equal(m.chevron, true, 'a cut prompt shows the chevron');
    assert.equal(m.border, '1px', 'the composer box\'s edge (owner, 2026-12-24)');
    assert.equal(m.anchor, 0, 'the anchor takes no room, so nothing shifts when it appears or leaves');
    const toggled = await page.evaluate(`(() => { const more = ${BAR}.parentElement.querySelector('.pinned-chev'); const text = ${BAR}.querySelector('.pinned-text'); const at = () => [more.getAttribute('aria-expanded'), more.getAttribute('aria-label'), text.getBoundingClientRect().height > 30]; const rest = at(); more.click(); const open = at(); more.click(); return { rest, open, closed: at() }; })()`);
    assert.deepEqual(toggled, { rest: ['false', 'Show the full message', false], open: ['true', 'Show less', true], closed: ['false', 'Show the full message', false] }, 'the chevron opens the prompt in place and closes it');
    assert.ok(m.top > 0, `a gap above the bubble: ${m.top}`);
    // Frosted glass (owner, 2026-12-24): its text keeps 4.5:1 over what scrolls under it, measured in bottom-edge.test.js (E5).
    assert.notEqual(m.fill, 'rgba(0, 0, 0, 0)', 'the bubble has a fill');
    assert.equal(m.blur, 'blur(10px)', 'the text under the bubble is blurred');
    assert.notEqual(m.shadow, 'none', 'a soft shadow lifts the bubble off the text under it');
    assert.equal(m.band, 2, 'only the bubble and its chevron: no band or divider behind them');
    assert.equal(m.beside, true, 'beside the bubble the conversation shows and takes the pointer');
  } finally {
    await done();
  }
});

test('the next prompt pushes the sticky one out and then replaces it; only one is ever shown', { skip }, async () => {
  const { page, done, secondTop } = await openTwoAt(600);
  try {
    await scrollTo(page, secondTop - 300);
    await page.waitFor(`${BAR} && ${PUSH} === 0`, { what: 'the first prompt, not pushed' });
    await scrollTo(page, secondTop);
    await page.waitFor(`${BAR} && ${PUSH} < 0`, { what: 'the bar pushed up by the arriving prompt' });
    const pushed = await page.evaluate(PUSH);
    assert.ok(pushed < 0, `pushed up: ${pushed}`);
    assert.equal(await count(page, '.pinned-bar'), 1);
    await scrollTo(page, secondTop + 200);
    await page.waitFor(`${BAR} && /Second question/.test(${BAR}.textContent)`, { what: 'the second prompt pinned' });
    assert.equal(await count(page, '.pinned-bar'), 1);
    assert.equal(await page.evaluate(PUSH), 0);
    const short = await page.evaluate(`(() => {
      const bar = ${BAR}.getBoundingClientRect();
      const wrap = ${BAR}.parentElement.getBoundingClientRect();
      return { hugs: bar.width < wrap.width - 100, right: Math.round(wrap.right - bar.right), chevron: !!${BAR}.parentElement.querySelector('.pinned-chev'), top: Math.round((wrap.top - document.getElementById('tx-scroller').getBoundingClientRect().top + 11.7 - bar.top + document.getElementById('tx-scroller').getBoundingClientRect().top) * 10) / 10 };
    })()`);
    assert.equal(short.hugs, true, 'a short prompt hugs its text');
    assert.equal(short.right, 0, 'right-aligned where the bubbles end: the column edge');
    assert.equal(short.chevron, false, 'a prompt that fits shows no chevron');
  } finally {
    await done();
  }
});

test('a click on the sticky prompt scrolls to its message and no older prompt is left on top of it', { skip }, async () => {
  const { page, done, secondTop } = await openTwoAt(600);
  try {
    await scrollTo(page, secondTop + 200);
    await page.waitFor(`${BAR} && /Second question/.test(${BAR}.textContent)`, { what: 'the second prompt pinned' });
    await page.evaluate(`${BAR}.click(), true`);
    // Where the message is now: rows above it are measured as they are drawn, so the offset read when the page opened may have moved since.
    await page.waitFor(`Math.abs(document.getElementById('tx-scroller').scrollTop - ${SECOND_TOP}) <= 1`, { what: 'the view at the message' });
    await page.waitFor(`!${BAR} || ${BAR}.getBoundingClientRect().bottom <= document.querySelector('.header').getBoundingClientRect().bottom`, { what: 'no bar over the message' });
    assert.equal(await page.evaluate('document.activeElement.id'), 'tx-scroller', 'focus does not fall to the page');
  } finally {
    await done();
  }
});

test('the sticky prompt stays inside the transcript: the header and its popovers draw above it', { skip }, async () => {
  const { page, done, secondTop } = await openTwoAt(400);
  try {
    await scrollTo(page, secondTop + 200);
    await page.waitFor(`${BAR} && ${PUSH} === 0`, { what: 'the bar, in place' });
    const m = await page.evaluate(`(() => {
      const bar = ${BAR}.getBoundingClientRect();
      const head = document.querySelector('.header');
      const probe = document.createElement('div');
      probe.style.cssText = 'position:absolute;top:100%;left:0;right:0;height:80px';
      head.append(probe);
      const hit = document.elementFromPoint(bar.left + bar.width / 2, bar.top + 4);
      const above = probe === hit;
      probe.remove();
      return { isolation: getComputedStyle(document.getElementById('transcript')).isolation, above };
    })()`);
    assert.equal(m.isolation, 'isolate');
    assert.equal(m.above, true, 'something hanging from the header covers the bar');
  } finally {
    await done();
  }
});

test('narrow panel: at 320 px nothing overflows sideways, and the empty state is two muted lines', { skip }, async () => {
  const { t } = sample();
  const narrow = await open(t, { width: 320, height: 640 });
  try {
    await click(narrow.page, '.group-head');
    await narrow.page.frames();
    assert.equal(await narrow.page.evaluate("(() => { const s = document.getElementById('tx-scroller'); return s.scrollWidth <= s.clientWidth; })()"), true, 'no horizontal scroll');
  } finally {
    await narrow.done();
  }
  const empty = await open(new Transcript(), { width: 320, height: 640 });
  try {
    assert.deepEqual(await text(empty.page, '#tx-status > div'), ['No messages yet', 'Ask about your code, or type / for commands']);
  } finally {
    await empty.done();
  }
});

// ---------- fix round ----------

/** The user-visible text and every label of `selector`, for the raw-key check. */
const everyString = (page, selector) => page.evaluate(`(() => {
  const out = [];
  for (const el of document.querySelectorAll(${JSON.stringify(selector)})) {
    out.push(el.textContent);
    for (const name of ['aria-label', 'title', 'placeholder', 'alt']) if (el.hasAttribute(name)) out.push(el.getAttribute(name));
  }
  return out.join('\\n');
})()`);
const RAW_KEY = /\b(?:trn|tool|work|tbl|code|fmt|st|bm|shell|err|link|hdr|plc)\.[a-z][A-Za-z]*(?:\.[a-z][A-Za-z]*)*\b/;

test('integration: no raw copy key ever shows in the page, before the copy arrives or after, in any kind of item', { skip }, async () => {
  const t = new Transcript();
  t.user('Question');
  t.add('user', { message: { role: 'user', content: '<bash-input> ls</bash-input>' } });
  t.add('user', { message: { role: 'user', content: '<bash-stdout>out</bash-stdout><bash-stderr>err</bash-stderr>' } });
  const c = t.tool('Bash', { command: 'ls' });
  t.result(c.id, 'x');
  t.compact({ trigger: 'auto', pre: 5000, post: 900 });
  t.summary('s');
  t.raw({ type: 'future-thing', message: { role: 'assistant', content: [] } });
  t.text('Reply with `code` and a [link](https://example.test/)');
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, {});
  page.onMessage = stand.attach(page);
  try {
    await page.send('Page.navigate', { url: `${server.origin}/` });
    await page.waitFor('window.familiarPanel && window.familiarTranscript', { what: 'the scripts' });
    assert.doesNotMatch(await everyString(page, 'body *:not(script)'), RAW_KEY, 'before the host sends anything');
    await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 3", { what: 'the items' });
    await click(page, '.group-head');
    await page.frames();
    assert.doesNotMatch(await everyString(page, 'body *:not(script)'), RAW_KEY, 'after the copy arrived and the items are drawn');
  } finally {
    await page.close();
  }
});

test('appsec F-1: a reply of 5,000 nested quote marks does not blank the list: its neighbours and a plain-text fallback draw', { skip }, async () => {
  const t = new Transcript();
  t.user('Q');
  t.text('Reply A before');
  t.text('> '.repeat(5000));
  t.text('Reply B after');
  // A view tall enough for all three replies: what the list draws beyond the view is its own business (the overscan), not this test's.
  const { page, done } = await open(t, { height: 2400 });
  try {
    const replies = await text(page, '.tx-item.reply .md');
    assert.equal(replies.length, 3);
    assert.equal(replies[0], 'Reply A before');
    assert.equal(replies[2], 'Reply B after');
    assert.match(replies[1], /^(> ){100}/);
    assert.equal(await count(page, '.md-fallback'), 1);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await done();
  }
});

test('appsec F-1: an item that cannot be drawn becomes a muted error row and the items around it still draw', { skip }, async () => {
  const { t } = sample();
  const { page, stand, done } = await open(t);
  try {
    await page.post({ type: 'transcript.items', epoch: stand.session.epoch, from: 1, items: [{ i: 1, k: 'tools' }] });
    await page.waitFor("document.querySelector('.tx-item.note.error')", { what: 'the error row' });
    assert.deepEqual(await text(page, '.tx-item.note.error .note-text'), ['This item could not be drawn']);
    assert.equal(await count(page, '.tx-item.user'), 1, 'the items around it are still there');
    assert.ok((await count(page, '.tx-item.reply')) >= 1);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await done();
  }
});

test('shell mode: a command the user ran is a user-initiated row: $ and the command in a code box, stdout and stderr folded, an empty part dropped, nothing of a tool group', { skip }, async () => {
  const t = new Transcript();
  t.user('before');
  t.add('user', { message: { role: 'user', content: '<bash-input> ls -la</bash-input>' }, promptId: 'p1', rowSource: 'local' });
  t.add('user', { message: { role: 'user', content: `<bash-stdout>${Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n')}\n</bash-stdout><bash-stderr>warn: something</bash-stderr>` }, promptId: 'p1', rowSource: 'local' });
  t.add('user', { message: { role: 'user', content: '<bash-input>true</bash-input>' }, promptId: 'p2' });
  t.add('user', { message: { role: 'user', content: '<bash-stdout></bash-stdout><bash-stderr></bash-stderr>' }, promptId: 'p2' });
  t.text('the model answers');
  const { page, stand, done } = await open(t);
  try {
    assert.equal(await count(page, '.tx-item.shell'), 2);
    assert.equal(await count(page, '.tx-item.group'), 0, 'not a model tool call');
    assert.deepEqual(await text(page, '.tx-item.shell .shell-head > span:not(.glyph)'), ['You ran a command', 'You ran a command']);
    assert.deepEqual(await text(page, '.shell-box .prompt'), ['$', '$']);
    assert.deepEqual(await text(page, '.shell-box code'), ['ls -la', 'true'], 'shown without the space the CLI left in front of it');
    assert.deepEqual(await text(page, '.shell-label'), ['Output', 'Errors'], 'the second command has no output at all, so no part is drawn');
    assert.equal(await count(page, '.shell-part .out'), 0, 'both parts are closed by default (FC-SHL-11, E9-B3)');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('button.shell-label')].map((b) => b.getAttribute('aria-expanded'))"), ['false', 'false']);
    await click(page, '.shell-part.err button.shell-label');
    await page.waitFor("document.querySelector('.shell-part.err .out')", { what: 'the Errors part, opened' });
    assert.equal(await count(page, '.shell-part.err .out'), 1, 'the chevron opens the part');
    assert.equal(await count(page, '.shell-part:not(.err) .out'), 0, 'the other part stays closed');
    await click(page, '.shell-part:not(.err) button.shell-label');
    await page.waitFor("document.querySelector('.shell-part:not(.err) .out')", { what: 'the Output part, opened' });
    assert.match((await text(page, '.shell-part:not(.err) .out'))[0], /^line 0\n/);
    assert.equal(await page.evaluate("document.querySelector('.shell-part:not(.err) button.shell-label').getAttribute('aria-expanded')"), 'true');
    assert.equal(await page.evaluate("document.querySelector('.shell-part:not(.err) .out').classList.contains('clipped')"), true, 'long output is folded');
    assert.deepEqual(await text(page, '.shell-part [data-act="more-out"]'), ['8 more lines']);
    await click(page, '.shell-part [data-act="more-out"]');
    assert.equal(await page.evaluate("document.querySelector('.shell-part:not(.err) .out').classList.contains('clipped')"), false);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.shell-box code')).fontSize === getComputedStyle(document.querySelector('.md p')).fontSize"), false, 'code text has its own (calibrated) size');
    await stand.idle();
  } finally {
    await done();
  }
});

test('shell mode: the output is untrusted: markup stays text, terminal escapes and bidi characters are visible, a long output has a full-text request', { skip }, async () => {
  const t = new Transcript();
  t.add('user', { message: { role: 'user', content: '<bash-input>echo \u202eevil</bash-input>' } });
  t.add('user', { message: { role: 'user', content: `<bash-stdout>\u001b[31m<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>\u001b]0;title\u0007${'x'.repeat(5000)}</bash-stdout><bash-stderr>\u001b[0m</bash-stderr>` } });
  const { page, done } = await open(t);
  try {
    await click(page, '.shell-part:not(.err) button.shell-label');
    await page.waitFor("document.querySelector('.shell-part:not(.err) .out')", { what: 'the Output part, opened' });
    await click(page, '.shell-part.err button.shell-label');
    await page.waitFor("document.querySelector('.shell-part.err .out')", { what: 'the Errors part, opened' });
    assert.equal(await count(page, '.tx-item.shell img, .tx-item.shell script, .tx-item.shell [onerror]'), 0);
    assert.equal(await page.evaluate('window.__pwned === undefined'), true);
    const shown = (await text(page, '.shell-part:not(.err) .out'))[0];
    assert.ok(shown.startsWith('<img src=x onerror="window.__pwned=1"><script>'), 'the colour code is drawn, not shown, and markup stays text');
    assert.match(shown, /<U\+001B>\]0;title<U\+0007>/);
    assert.match((await text(page, '.shell-box code'))[0], /^echo <U\+202E>evil$/);
    assert.equal((await text(page, '.shell-part.err .out'))[0], '', 'a lone reset code draws nothing');
    assert.equal(await page.evaluate("/[\\u001b\\u202e\\u0007]/.test(document.getElementById('tx-rows').textContent)"), false);
    assert.deepEqual(await text(page, '[data-act="full"]'), ['Show the full output']);
    await click(page, '[data-act="full"]');
    await page.waitFor("document.querySelector('.shell-part:not(.err) .out').textContent.length > 5000", { what: 'the full output' });
    assert.equal(await count(page, '[data-act="full"]'), 0);
  } finally {
    await done();
  }
});

test('appsec F-2: a diagram cannot switch on HTML labels or a font with a remote url through its own %%{init}%% or front matter', { skip }, async () => {
  const t = new Transcript();
  t.user('draw');
  t.text([
    '```mermaid',
    `%%{init: {"flowchart": {"htmlLabels": true}, "htmlLabels": true, "fontFamily": "x;background:url(https://evil.test/f.png)"}}%%`,
    'graph TD',
    `A["<img src='https://evil.test/p.png'>"] --> B`,
    '```',
    '',
    '```mermaid',
    '---',
    'config:',
    '  htmlLabels: true',
    '  fontFamily: "y;background:url(https://evil.test/g.png)"',
    '---',
    'graph TD',
    'C --> D',
    '```',
  ].join('\n'));
  const { page, done } = await open(t);
  try {
    // A directive or front matter is never drawn by itself: the reader's button, and the protections hold for what it draws.
    await page.waitFor("document.querySelectorAll('figure.diagram .diagram-toggle').length === 2", { what: 'both blocks' });
    await page.evaluate("[...document.querySelectorAll('figure.diagram .diagram-toggle')].filter((b) => b.textContent === 'Draw diagram').forEach((b) => b.click()), true");
    await page.waitFor("document.querySelectorAll('figure.diagram img').length === 2", { what: 'both diagrams', ms: 30000 });
    const svgs = await page.evaluate("[...document.querySelectorAll('figure.diagram img')].map((img) => decodeURIComponent(img.src.split(',')[1]))");
    for (const svg of svgs) {
      assert.doesNotMatch(svg, /foreignObject/i, 'no HTML labels');
      assert.doesNotMatch(svg, /url\(\s*['"]?https?:/i, 'no remote url in the style');
    }
    assert.deepEqual((await page.evaluate('window.__csp')).filter((v) => /^img-src/.test(v)), [], 'nothing asked the browser for a remote picture');
  } finally {
    await done();
  }
});

test('appsec F-4: a long block in the slowest grammar is coloured in bounded pieces: the highlighter never gets a long run, no call takes 250 ms', { skip }, async () => {
  const t = new Transcript();
  t.user('code');
  t.text(`\`\`\`java\nint a;\n\`\`\`\n\n\`\`\`java\n${'$'.repeat(20000)}\n\`\`\``);
  const { page, done } = await open(t);
  try {
    await page.waitFor('globalThis.__familiarHljs && globalThis.__familiarHljs.getLanguage("java")', { what: 'the grammar', ms: 5000 });
    // Every call from here on is measured; the block is drawn again so that all of it goes through the wrapper.
    await page.evaluate("(() => { const h = globalThis.__familiarHljs; const real = h.highlight.bind(h); window.__calls = []; h.highlight = (code, options) => { const t0 = performance.now(); const out = real(code, options); window.__calls.push([code.length, performance.now() - t0]); return out; }; return true; })()");
    await page.waitFor("(() => { const c = [...document.querySelectorAll('figure.code code')].pop(); return c.querySelector('.hl-piece') && [...c.childNodes].every((n) => n.nodeType === 1); })()", { what: 'the long block', ms: 60000 });
    const calls = await page.evaluate('window.__calls');
    assert.ok(calls.every(([length, ms]) => length <= 2001 && ms < 250), `longest ${Math.max(...calls.map((c) => c[0]))} characters, slowest ${Math.max(...calls.map((c) => c[1]))} ms`);
    const ms = await page.evaluate("(() => { const t0 = performance.now(); globalThis.__familiarHljs.highlight('$'.repeat(2000), { language: 'java', ignoreIllegals: true }); return performance.now() - t0; })()");
    assert.ok(ms < 250, `2,000 characters of the slowest grammar took ${ms} ms`);
  } finally {
    await done();
  }
});

test('TL F-10 and TL F-2: a table of 2,000 rows and a group of 300 calls keep the DOM small', { skip }, async () => {
  const t = new Transcript();
  t.user('big');
  t.text(`| a | b |\n|---|---|\n${Array.from({ length: 2000 }, (_, i) => `| r${i} | ${i} |`).join('\n')}\n`);
  for (let i = 0; i < 300; i += 1) {
    const c = t.tool('Bash', { command: `echo ${i}` });
    t.result(c.id, `out ${i}`);
  }
  const { page, done } = await open(t);
  try {
    await page.waitFor("document.querySelector('.group-head')", { what: 'the group' });
    await click(page, '.group-head');
    await page.frames();
    assert.ok((await page.evaluate('document.getElementsByTagName("*").length')) < 2000, 'a few hundred elements for a long table and a long group, not tens of thousands');
    assert.equal(await count(page, '.group-rows .row'), 100, 'at most 100 rows of the group are drawn at first');
    assert.deepEqual(await text(page, '.more-calls'), ['Show 100 more']);
    assert.deepEqual(await text(page, '.group-head .sentence'), ['Ran 300 commands'], 'the header counts every call');
    await page.evaluate("(() => { document.getElementById('tx-scroller').scrollTop = 0; return true; })()");
    await page.waitFor("document.querySelector('[data-act=\"table-more\"]')", { what: 'the table' });
    await click(page, '[data-act="table-more"]');
    await page.frames();
    assert.equal(await count(page, '.table tbody tr'), 2000, 'Show all brings the rest in when asked');
  } finally {
    await done();
  }
});

test('TL F-7: a change above the view (a group that grew, a reply that is no longer the last one) does not move what the user is reading', { skip }, async () => {
  const t = longTranscript(80);
  const { page, stand, done } = await open(t, { height: 600 });
  try {
    await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight * 0.5; return true; })()");
    await new Promise((r) => setTimeout(r, 400));
    await page.frames();
    const before = await topOf(page);
    assert.ok(before.i > 20 && before.i < 140, `in the middle: ${before.i}`);
    // The host says items far above the view changed and their estimates are now much taller.
    const from = before.i - 12;
    const items = (await stand.session.window(from, from + 10)).items;
    await page.post({ type: 'transcript.append', epoch: stand.session.epoch, seq: 1, from, n: stand.session.size, est: Array.from({ length: stand.session.size - from }, () => 900), items });
    await page.frames();
    await new Promise((r) => setTimeout(r, 300));
    const after = await topOf(page);
    assert.equal(after.i, before.i, 'the same entry stays at the top');
    assert.ok(Math.abs(after.offset - before.offset) <= 2, `offset ${before.offset} vs ${after.offset}`);
  } finally {
    await done();
  }
});

test('TL F-7: opening a group that is above the view keeps the entry the user is reading where it was', { skip }, async () => {
  const t = new Transcript();
  for (let i = 0; i < 40; i += 1) {
    t.user(`Question ${i}`);
    const c = t.tool('Bash', { command: `echo ${i}` });
    t.result(c.id, 'x');
    t.text(`Answer ${i}\n\n${'Some more text of the answer. '.repeat(20)}`);
  }
  const { page, done } = await open(t, { height: 500 });
  try {
    await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight * 0.5; return true; })()");
    await new Promise((r) => setTimeout(r, 400));
    const before = await topOf(page);
    const opened = await page.evaluate(`(() => {
      const view = document.getElementById('tx-scroller').getBoundingClientRect();
      const head = [...document.querySelectorAll('.group-head')].find((h) => h.getBoundingClientRect().bottom < view.top);
      if (!head) return false;
      head.click();
      return true;
    })()`);
    assert.equal(opened, true, 'a drawn group above the view was found');
    await page.frames();
    await new Promise((r) => setTimeout(r, 300));
    const after = await topOf(page);
    assert.equal(after.i, before.i);
    assert.ok(Math.abs(after.offset - before.offset) <= 2, `offset ${before.offset} vs ${after.offset}`);
  } finally {
    await done();
  }
});

test('the composer can remove a pending bubble; a bookmark flash and a reveal scroll to the entry the host names', { skip }, async () => {
  const t = longTranscript(60);
  const { page, stand, done } = await open(t, { height: 600 });
  try {
    await page.evaluate("window.familiarTranscript.setDelivery('c9', 'sending', 'Hi'), true");
    assert.equal(await count(page, '.pending'), 1);
    await page.evaluate("window.familiarTranscript.removeDelivery('c9'), true");
    assert.equal(await count(page, '.pending'), 0);
    await page.post({ type: 'transcript.reveal', epoch: stand.session.epoch, item: 10 });
    await page.waitFor("document.querySelector('.tx-item[data-i=\"10\"].tx-flash')", { what: 'the flashed entry' });
    assert.equal(await page.evaluate("(() => { const r = document.querySelector('.tx-item[data-i=\"10\"]').getBoundingClientRect(); const v = document.getElementById('tx-scroller').getBoundingClientRect(); return r.bottom > v.top && r.top < v.bottom; })()"), true, 'in view');
    await page.waitFor("!document.querySelector('.tx-flash')", { what: 'the flash ends', ms: 4000 });
  } finally {
    await done();
  }
});

test('an edit row has a Show in editor button that posts the row id; the row itself still toggles its body', { skip }, async () => {
  const { t } = sample();
  const { page, stand, done } = await open(t);
  try {
    await click(page, '.group-head');
    await page.frames();
    assert.equal(await count(page, '.row-diff'), 1, 'only the edit row has it');
    await click(page, '.row-diff');
    await stand.idle();
    const sent = stand.received.find((m) => m.type === 'transcript.openDiff');
    assert.match(sent.id, /^toolu_/);
  } finally {
    await done();
  }
});

test('nothing of a long group is out of reach: Show more brings the rest a page at a time, and a row from a late page opens with its command and output', { skip }, async () => {
  const t = new Transcript();
  t.user('big');
  for (let i = 0; i < 300; i += 1) {
    const c = t.tool('Bash', { command: `echo ${i}` });
    t.result(c.id, `out ${i}`);
  }
  const { page, done } = await open(t);
  try {
    await page.waitFor("document.querySelector('.group-head')", { what: 'the group' });
    await click(page, '.group-head');
    await page.frames();
    assert.equal(await count(page, '.group-rows .row'), 100);
    await click(page, '[data-act="more-rows"]');
    await page.waitFor("document.querySelectorAll('.group-rows .row').length === 200", { what: 'the second hundred' });
    assert.deepEqual(await text(page, '.more-calls'), ['Show 100 more']);
    await click(page, '[data-act="more-rows"]');
    await page.waitFor("document.querySelectorAll('.group-rows .row').length === 300", { what: 'the third hundred' });
    assert.equal(await count(page, '[data-act="more-rows"]'), 0, 'nothing is left to show');
    assert.deepEqual(await text(page, '.group-head .sentence'), ['Ran 300 commands']);
    await page.evaluate("document.querySelectorAll('.group-rows .row')[250].querySelector('.chev').click(), true");
    await page.frames();
    assert.match((await text(page, '.group-rows .row:nth-child(251) .block.cmd'))[0], /echo 250/);
    assert.match((await text(page, '.group-rows .row:nth-child(251) .out'))[0], /out 250/);
  } finally {
    await done();
  }
});

test('a long reply is drawn whole with nothing to press; a command over its cap offers the whole command', { skip }, async () => {
  const t = new Transcript();
  t.user('q');
  t.text(`Start of a long reply ${'word '.repeat(50000)}END-OF-REPLY`);
  const c = t.tool('Bash', { command: `echo ${'c'.repeat(5000)}END-OF-COMMAND` });
  t.result(c.id, 'ok');
  const { page, done } = await open(t);
  try {
    await page.waitFor("document.querySelector('.tx-item.reply .md').textContent.includes('END-OF-REPLY')", { what: 'the end of the reply', ms: 15000 });
    assert.equal(await count(page, '[data-act="full-msg"]'), 0);
    await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight; return true; })()");
    await page.waitFor("document.querySelector('.group-head')", { what: 'the group at the end' });
    await page.evaluate("document.querySelector('.group-head').click(), true");
    await page.frames();
    await page.evaluate("document.querySelector('.row .chev').click(), true");
    await page.waitFor("document.querySelector('[data-part=\"cmd\"]')", { what: 'the full command button' });
    await click(page, '[data-part="cmd"]');
    await page.waitFor("document.querySelector('.block.cmd').textContent.includes('END-OF-COMMAND')", { what: 'the whole command' });
  } finally {
    await done();
  }
});

test('Show the full text: a message to another agent, a hook text and a tool description each open to their whole text', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  const m = t.tool('SendMessage', { to: 'reviewer', summary: `${'S'.repeat(400)}DESC-END`, message: `${'m'.repeat(4500)}MSG-END` });
  t.result(m.id, 'queued');
  const b = t.tool('Bash', { command: 'git push -f' });
  t.result(b.id, `PreToolUse:Bash hook blocking error from command: "x": ${'h'.repeat(4500)}HOOK-END`, { isError: true });
  const { page, done } = await open(t);
  try {
    await page.waitFor("document.querySelector('.group-head')", { what: 'the group' });
    await click(page, '.group-head');
    await page.waitFor("document.querySelectorAll('[data-part]').length === 3", { what: 'three buttons' });
    assert.deepEqual(await text(page, '[data-part]'), ['Show the full text', 'Show the full text', 'Show the full text']);
    const contains = (needle) => page.evaluate(`document.getElementById('tx-rows').textContent.includes(${JSON.stringify(needle)})`);
    for (const [part, needle] of [['desc', 'DESC-END'], ['msg', 'MSG-END'], ['hook', 'HOOK-END']]) {
      assert.equal(await contains(needle), false, `${part} is cut`);
      await click(page, `[data-part="${part}"]`);
      await page.waitFor(`document.getElementById('tx-rows').textContent.includes(${JSON.stringify(needle)})`, { what: `the whole ${part}` });
      assert.equal(await count(page, `[data-part="${part}"]`), 0, `${part} button gone once shown`);
    }
  } finally {
    await done();
  }
});

test('the header: the buttons are 28 square with centres 30 apart (LC-020, LC-021), in the order bookmark, history, approvals, new session, session menu, and no Files edited button (owner 2026-12-23)', { skip }, async () => {
  const { t } = sample();
  const { page, done } = await open(t, { width: 900 });
  try {
    await page.post({ type: 'init', state: { title: 'Docs sweep' }, diff: { added: '+589', removed: '−77', aria: 'a', tip: 't' }, controls: { addDir: 'enabled', newChat: 'enabled' } });
    const boxes = JSON.parse(await page.evaluate("JSON.stringify([...document.querySelectorAll('.header .actions > button')].map((b) => { const r = b.getBoundingClientRect(); return [b.id, r.width, r.height, r.left + r.width / 2]; }))"));
    assert.deepEqual(boxes.map((b) => b[0]).filter((id) => id !== 'approvals'), ['bookmark', 'history', 'new-chat', 'session-menu-button']);
    assert.equal(boxes.findIndex((b) => b[0] === 'approvals'), 2, 'the approvals button (not yet named by the host) is after history');
    const shown = boxes.filter((b) => b[1] > 0);
    for (const [id, width, height] of shown) assert.deepEqual([width, height], [28, 28], `${id} is 28 square`);
    boxes.splice(0, boxes.length, ...shown);
    for (let i = 1; i < boxes.length; i += 1) assert.equal(boxes[i][3] - boxes[i - 1][3], 30, `${boxes[i][0]} is 30 from the one before`);
    assert.equal(await count(page, '#edited-files'), 0);
    const pill = JSON.parse(await page.evaluate("JSON.stringify(document.getElementById('pill').getBoundingClientRect().right <= document.getElementById('bookmark').getBoundingClientRect().left)"));
    assert.equal(pill, true, 'the pill sits before the bookmark');
    assert.equal(await page.evaluate("getComputedStyle(document.getElementById('pill-removed')).display !== 'none'"), true, 'both figures when both are non-zero');
    await page.post({ type: 'diff', diff: { added: '+12', removed: null, aria: 'a', tip: 't' } });
    assert.equal(await page.evaluate("document.getElementById('pill-removed').hidden"), true, 'no removed figure when none was removed');
  } finally {
    await done();
  }
});

/** The box of the first element matching `selector`, in CSS pixels. */
const box = (page, selector, index = 0) => page.evaluate(`(() => { const r = document.querySelectorAll(${JSON.stringify(selector)})[${index}].getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height }; })()`);
const opacity = (page, selector, index = 0) => page.evaluate(`getComputedStyle(document.querySelectorAll(${JSON.stringify(selector)})[${index}]).opacity`);
/** Screenshots are written only when FAMILIAR_SHOT_DIR names a folder. */
const SHOTS = process.env.FAMILIAR_SHOT_DIR;

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTS, `action-${name}.png`), Buffer.from(data, 'base64'));
}

function twoReplies() {
  const t = new Transcript({ start: Date.parse('2026-12-01T13:03:59.000Z') });
  t.user('first question');
  t.text('first answer');
  t.user('second question');
  t.text('second answer');
  return t;
}

test('action row (LC-048): copy, its options and bookmark one pitch apart, the first glyph on the column edge, the time at the right edge without a leading zero', { skip }, async () => {
  const { page, done } = await open(twoReplies(), { width: 600, height: 500, timezone: 'UTC' });
  try {
    const row = await box(page, '.actions-row', 1);
    const item = await box(page, '.tx-item.reply', 1);
    const copy = await box(page, '.actions-row [data-act="copy"]', 1);
    const more = await box(page, '.actions-row [data-act="copy-menu"]', 1);
    const mark = await box(page, '.actions-row [data-act="bookmark"]', 1);
    const time = await box(page, '.actions-row .msg-time', 1);
    assert.equal(row.h, 25 + 3, 'the row is one pitch high plus the 3 px gap above it, which is the row\'s own padding so the hover is not lost in it');
    assert.equal(copy.h, 25, 'the buttons are one pitch high');
    const body = await box(page, '.tx-item.reply .md', 1);
    assert.equal(Math.round((copy.top + copy.bottom) / 2 - (body.bottom - 10.5)), 26, 'row centre 26 below the last text line centre (FC-TRN-42)');
    const centre = (b) => (b.left + b.right) / 2;
    assert.deepEqual([centre(more) - centre(copy), centre(mark) - centre(more)], [25, 25], 'glyph centres 25 apart');
    assert.equal(Math.round(copy.left + (copy.w - 16) / 2), Math.round(item.left), 'the first glyph edge is the column edge');
    assert.equal(Math.round(time.right), Math.round(item.right), 'the time ends at the column edge');
    assert.deepEqual((await text(page, '.actions-row .msg-time')).slice(-1), ['1:04 PM']);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.actions-row .msg-time')).fontSize"), '12px');
    assert.equal(await page.evaluate("document.querySelector('.actions-row .icon-button svg').getBoundingClientRect().width"), 16);
    await shot(page, 'row-at-rest');
  } finally {
    await done();
  }
});

/** A group of every look: a read, an edit, commands (one blocked, one in the background), two running agents and a message. */
function mixedGroup() {
  const t = new Transcript();
  t.user('Run the checks and look around');
  const r = t.tool('Read', { file_path: '/w/repo/src/a.js' });
  t.result(r.id, 'x');
  const e = t.tool('Edit', { file_path: '/w/repo/src/a.js', old_string: 'let a = 1\nlet b = 1', new_string: 'let a = 2\nlet b = 2' });
  t.result(e.id, 'ok', { extra: { toolUseResult: { structuredPatch: [{ oldStart: 4, newStart: 4, lines: [' c', '-let a = 1', '-let b = 1', '+let a = 2', '+let b = 2', ' d'] }] } } });
  const c = t.tool('Bash', { command: 'npm test --silent', description: 'Run tests' });
  t.result(c.id, 'ok\n1 passing\n');
  const bad = t.tool('Bash', { command: 'rm -rf build', description: 'Clean' });
  t.result(bad.id, 'PreToolUse:Bash hook error: not allowed here', { isError: true });
  const bg = t.tool('Bash', { command: 'npm run watch', description: 'Watch', run_in_background: true });
  t.result(bg.id, 'started', { extra: { toolUseResult: { backgroundTaskId: 'b1' } } });
  const a1 = t.tool('Task', { subagent_type: 'Explore', description: 'map the parser', run_in_background: true });
  t.result(a1.id, 'launched', { extra: { toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'a1' } } });
  const a2 = t.tool('Task', { subagent_type: 'Plan', description: 'plan the split', run_in_background: true });
  t.result(a2.id, 'launched', { extra: { toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'a2' } } });
  const m = t.tool('SendMessage', { to: 'worker', summary: 'Status check', message: 'How far along are you?' });
  t.result(m.id, 'queued');
  return t;
}

const WORKING = { since: Date.now() - 5000, phase: 'run' };

test('TOL-P1: a running mixed group: one sentence of verbs, " · N running", a ring, kinds, dots by state, meta and the blocked badge', { skip }, async () => {
  const { page, done } = await open(mixedGroup(), { working: WORKING });
  try {
    assert.deepEqual(await text(page, '.group-head .sentence'), ['Read a file, started a command, ran 2 commands, started 2 agents, used a tool, edited a file']);
    assert.deepEqual(await text(page, '.group-head .suffix'), ['· 1 blocked · 3 running']);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.group-head .blocked-count')).color !== getComputedStyle(document.querySelector('.group-head .sentence')).color || getComputedStyle(document.documentElement).getPropertyValue('--familiar-warning').trim() === ''"), true, 'the blocked count has its own colour');
    assert.equal(await page.evaluate("document.querySelector('.group-head .mark').dataset.state"), 'running');
    assert.equal(await page.evaluate("document.querySelector('.group-head').getAttribute('aria-expanded')"), 'true', 'a running group is open');
    assert.equal(await page.evaluate("document.querySelector('.group-head').lastElementChild.classList.contains('group-chev')"), true, 'the chevron ends the header');
    assert.deepEqual(await text(page, '.row .kind'), ['Read', 'Edit', 'Bash', 'Bash', 'Bash', 'Send message'], 'an agent row shows its title only, no kind word (panel-spec-diff2, LC-142)');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.row')].map((r) => r.dataset.state)"), ['done', 'done', 'done', 'blocked', 'running', 'running', 'running', 'done']);
    assert.deepEqual(await text(page, '.row .badge'), ['Blocked']);
    assert.deepEqual(await text(page, '.row .figs'), ['+2−2']);
    assert.deepEqual(await text(page, '.row .tally'), [], 'a running agent shows no tally');
    assert.deepEqual(await text(page, '.row .meta .muted'), ['2 lines', 'Queued']);
    assert.equal(await count(page, '.row .chev'), 7, 'edit, three commands, the message and the two agents (their own transcript) have a chevron; reads do not');
  } finally {
    await done();
  }
});

test('gaps at rest (LC-038): the hidden time and the hidden action row take no height', { skip }, async () => {
  const { page, done } = await open(twoReplies(), { width: 600, height: 500 });
  try {
    const bubble = await box(page, '.bubble', 0);
    const answer = await box(page, '.tx-item.reply .md', 0);
    const nextBubble = await box(page, '.bubble', 1);
    assert.equal(Math.round(answer.top - bubble.bottom), 13, 'user bubble to the next block: the row of the message (12) and the reply\'s own 1 (the turn-end gap to its ink)');
    assert.equal(Math.round(nextBubble.top - answer.bottom), 40, 'a block to the next user bubble: the action row (3 + 25) and the turn-end gap from its glyphs (16 - 4.5)');
  } finally {
    await done();
  }
});

test('TOL-P2: the ring is hollow and the finished mark solid; the dots, label and description sit where LC-203 puts them', { skip }, async () => {
  const { page, done } = await open(mixedGroup(), { working: WORKING });
  try {
    await page.evaluate("document.documentElement.style.setProperty('--vscode-progressBar-background', 'rgb(200, 100, 50)'), true");
    const box = (selector, index = 0) => page.evaluate(`(() => { const e = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; const g = document.querySelector('.tx-item.group').getBoundingClientRect(); const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return { cx: r.left + r.width / 2 - g.left, left: r.left - g.left, w: r.width, h: r.height, bg: s.backgroundColor, border: s.borderTopWidth, shadow: s.boxShadow }; })()`);
    const ring = await box('.group-head .mark');
    assert.equal(ring.w, 8);
    assert.equal(ring.bg, 'rgba(0, 0, 0, 0)', 'hollow');
    assert.notEqual(ring.border, '0px');
    assert.ok(Math.abs(ring.cx - 7) < 0.6, `ring centre ${ring.cx}`);
    const text0 = await box('.group-head .sentence');
    assert.ok(Math.abs(text0.left - 20) < 0.6, `sentence starts ${text0.left}`);
    const dot = await box('.row .dot', 0);
    assert.equal(dot.w, 8);
    assert.ok(Math.abs(dot.cx - 22.6) < 0.6, `dot centre ${dot.cx}`);
    assert.ok(Math.abs((await box('.row .kind', 0)).left - 36.3) < 0.6, 'kind label start');
    const running = await box('.row[data-state="running"] .dot', 0);
    assert.notEqual(running.shadow, 'none', 'the running agent mark has a halo');
    assert.equal(await page.evaluate("(() => { const rows = document.querySelectorAll('.row'); const a = rows[5].getBoundingClientRect().top; return Math.round((rows[6].getBoundingClientRect().top - a) * 10) / 10; })()"), 24, 'agent pitch');
    assert.equal(await page.evaluate("(() => { const rows = document.querySelectorAll('.row'); return Math.round((rows[3].getBoundingClientRect().top - rows[2].getBoundingClientRect().top) * 10) / 10; })()"), 24, 'tool pitch');
  } finally {
    await done();
  }
});

test('action row colours (F5): the glyphs and the time are #989899 in the dark kind, the placeholder variable otherwise, in every state', { skip }, async () => {
  const colours = (page) => page.evaluate("(() => { const q = (s) => getComputedStyle(document.querySelector(s)).color; return [q('.actions-row [data-act=copy]'), q('.actions-row [data-act=bookmark]'), q('.actions-row .msg-time')]; })()");
  const dark = await open(twoReplies(), { width: 600, height: 500 });
  try {
    await dark.page.evaluate("document.documentElement.style.setProperty('--vscode-input-placeholderForeground', 'rgb(1, 2, 3)'), document.body.className = 'vscode-dark', true");
    assert.deepEqual(await colours(dark.page), ['rgb(152, 152, 153)', 'rgb(152, 152, 153)', 'rgb(152, 152, 153)']);
    await click(dark.page, '.actions-row [data-act="bookmark"]');
    await dark.page.waitFor("document.querySelector('.actions-row .bookmark').classList.contains('on')", { what: 'the bookmark set' });
    assert.deepEqual(await colours(dark.page), ['rgb(152, 152, 153)', 'rgb(95, 185, 131)', 'rgb(152, 152, 153)'], 'the bookmarked glyph is the done green (owner 2026-12-22); the others keep the colour');
    await dark.page.evaluate("document.documentElement.style.setProperty('--vscode-charts-green', 'rgb(10, 200, 10)'), document.body.className = 'vscode-dark vscode-high-contrast', true");
    assert.deepEqual(await colours(dark.page), ['rgb(1, 2, 3)', 'rgb(10, 200, 10)', 'rgb(1, 2, 3)'], 'high contrast keeps the theme variables (the bookmarked glyph the theme green)');
    await dark.page.evaluate("document.body.className = 'vscode-light', true");
    assert.deepEqual(await colours(dark.page), ['rgb(1, 2, 3)', 'rgb(10, 200, 10)', 'rgb(1, 2, 3)'], 'light keeps the theme variables');
  } finally {
    await dark.done();
  }
});

test('LC-240: scrolled to the end, the last reply\'s glyph centre is 61 above the composer top (53 clear)', { skip }, async () => {
  const t = new Transcript({ start: Date.parse('2026-12-01T13:03:59.000Z') });
  for (let n = 0; n < 12; n += 1) {
    t.user(`question ${n}`);
    t.text(`answer ${n}`);
  }
  const { page, done } = await open(t, { width: 600, height: 400 });
  try {
    await page.evaluate("(() => { const sc = document.querySelector('#tx-scroller, .tx-scroller, [id*=scroller]'); sc.scrollTop = sc.scrollHeight; return true; })()");
    await page.frames();
    await page.waitFor("(() => { const sc = document.querySelector('#tx-scroller, .tx-scroller, [id*=scroller]'); return sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 1; })()", { what: 'the end' });
    const got = await page.evaluate("(() => { const sc = document.querySelector('#tx-scroller, .tx-scroller, [id*=scroller]'); const rows = document.querySelectorAll('.actions-row'); const g = rows[rows.length - 1].querySelector('svg').getBoundingClientRect(); const end = document.getElementById('dock').getBoundingClientRect().top; return { centre: end - (g.top + g.bottom) / 2, clear: end - g.bottom }; })()");
    assert.ok(Math.abs(got.centre - 61) < 0.6, `glyph centre ${got.centre} above the end`);
    assert.ok(Math.abs(got.clear - 53) < 0.6, `clear ${got.clear}`);
  } finally {
    await done();
  }
});

test('action row: always on the last reply, on an earlier one only with a pointer over it', { skip }, async () => {
  const { page, done } = await open(twoReplies(), { width: 600, height: 500 });
  try {
    assert.equal(await count(page, '.actions-row'), 2);
    assert.equal(await opacity(page, '.actions-row [data-act="copy"]', 1), '1', 'the last reply');
    assert.equal(await opacity(page, '.actions-row [data-act="copy"]', 0), '0', 'an earlier reply at rest');
    const reply = await box(page, '.tx-item.reply', 0);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: reply.left + 20, y: reply.top + 5 });
    await page.waitFor("getComputedStyle(document.querySelectorAll('.actions-row')[0].firstElementChild).opacity === '1'", { what: 'the row on hover' });
    await shot(page, 'row-hover');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    await page.waitFor("getComputedStyle(document.querySelectorAll('.actions-row')[0].firstElementChild).opacity === '0'", { what: 'the row hidden again', ms: 3000 });
  } finally {
    await done();
  }
});

test('TOL-P3: when the session no longer works, a background call shows as done, the mark is solid and no running count shows', { skip }, async () => {
  const { page, done } = await open(mixedGroup());
  try {
    assert.equal(await page.evaluate("document.querySelector('.group-head .mark').dataset.state"), 'done');
    assert.deepEqual(await text(page, '.group-head .suffix'), ['· 1 blocked']);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.group-head .mark')).borderTopWidth"), '0px', 'solid, not a ring');
    await click(page, '.group-head');
    await page.frames();
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.row')].map((r) => r.dataset.state)"), ['done', 'done', 'done', 'blocked', 'done', 'done', 'done', 'done']);
  } finally {
    await done();
  }
});

test('action row: the bookmark glyph is filled while it is on and an outline while it is off', { skip }, async () => {
  const { t } = sample();
  const { page, done } = await open(t, { width: 600, height: 500, bookmarks: [] });
  try {
    await page.evaluate("document.documentElement.style.setProperty('--vscode-input-placeholderForeground', 'rgb(204, 204, 204)'), document.documentElement.style.setProperty('--vscode-charts-green', 'rgb(10, 200, 10)'), true");
    const shown = () => page.evaluate("[...document.querySelectorAll('.actions-row .bookmark .glyph')].filter((g) => getComputedStyle(g).display !== 'none').map((g) => g.className)");
    assert.deepEqual(await shown(), ['glyph outline']);
    await click(page, '[data-act="bookmark"]');
    await page.waitFor("document.querySelector('.actions-row .bookmark').classList.contains('on')", { what: 'the bookmark set' });
    assert.deepEqual(await shown(), ['glyph solid']);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.actions-row .bookmark .solid svg')).fill"), 'rgb(10, 200, 10)', 'solid in the done green (the theme variable here), not the accent');
    await shot(page, 'bookmark-on');
  } finally {
    await done();
  }
});

test('user bubble: the rewind icon is at its left and the time under it, both show on hover or focus, and the icon posts the rewind', { skip }, async () => {
  const { page, stand, done } = await open(twoReplies(), { width: 600, height: 500, timezone: 'UTC' });
  try {
    const bubble = await box(page, '.bubble', 0);
    await page.evaluate("document.querySelectorAll('.tx-item.user .bubble').forEach((b) => b.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))), true");
    const icon = await box(page, '.rewind', 0);
    assert.equal(await opacity(page, '.rewind', 0), '0');
    assert.ok(icon.right <= bubble.left && icon.top >= bubble.top - 1 && icon.bottom <= bubble.bottom + 1, 'at the left of its own bubble');
    assert.equal(await page.evaluate("document.querySelector('.rewind').getAttribute('aria-label')"), 'Rewind to here');
    assert.equal(await page.evaluate("document.querySelector('.rewind').hasAttribute('aria-haspopup')"), false);
    await click(page, '.rewind', 1);
    await stand.idle();
    assert.equal(stand.received.find((m) => m.type === 'transcript.rewind').item, 2, 'the item index of the second user message');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: bubble.left + 20, y: bubble.top + 5 });
    await page.waitFor("getComputedStyle(document.querySelector('.rewind')).opacity === '1'", { what: 'the rewind icon on hover' });
    const time = await box(page, '.user-row .msg-time', 0);
    assert.ok(time.top >= bubble.bottom && Math.abs(time.right - bubble.right) <= 1, `the time is under the bubble, on its edge (${time.top} against ${bubble.bottom})`);
    await shot(page, 'user-hover');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    await page.evaluate("document.querySelectorAll('.rewind')[1].focus(), true");
    await page.waitFor("getComputedStyle(document.querySelectorAll('.rewind')[1]).opacity === '1'", { what: 'the rewind icon on keyboard focus' });
  } finally {
    await done();
  }
});

test('TOL-P5: blocked badge 58 wide on the column edge with no visible chevron, muted meta, chevron right for a message body, block gap, collapse indent', { skip }, async () => {
  const { page, done } = await open(mixedGroup(), { working: WORKING });
  try {
    await page.evaluate("document.documentElement.style.setProperty('--vscode-descriptionForeground', 'rgb(157, 157, 157)'), document.documentElement.style.setProperty('--vscode-foreground', 'rgb(204, 204, 204)'), true");
    const geo = await page.evaluate(`(() => { const g = document.querySelector('.tx-item.group').getBoundingClientRect(); const b = document.querySelector('.badge').getBoundingClientRect(); const rows = [...document.querySelectorAll('.row')]; const edit = rows[1]; const blk = edit.querySelector('.block').getBoundingClientRect(); const next = rows[2].getBoundingClientRect(); return { w: b.width, right: b.right - g.left, ghost: getComputedStyle(document.querySelector('.chev.ghost')).opacity, meta: getComputedStyle(rows[2].querySelector('.meta')).color, gap: (next.top + next.height / 2) - blk.bottom }; })()`);
    assert.equal(geo.w, 58);
    assert.equal(geo.right, 720);
    assert.equal(geo.ghost, '0');
    assert.equal(geo.meta, 'rgb(157, 157, 157)');
    assert.ok(Math.abs(geo.gap - 22) < 0.6, `block bottom to next row centre (block gap 10, half a 24 row) ${geo.gap}`);
    assert.equal(await page.evaluate("[...document.querySelectorAll('.row')].at(-1).querySelector('.chev svg') !== null"), true);
  } finally {
    await done();
  }
});

test('TOL-C: computed colours: meta #989899 in a dark theme and the theme variable in a light one; ring, halo, timeline rule and dots from the stand-ins and variables', { skip }, async () => {
  const vars = "(() => { const v = { '--vscode-descriptionForeground': '#8C8C8C', '--vscode-progressBar-background': '#0e70c0', '--vscode-editorGroup-border': '#272829', '--vscode-charts-green': '#89d185', '--vscode-editorWarning-foreground': '#cca700' }; for (const k in v) document.documentElement.style.setProperty(k, v[k]); return true; })()";
  const read = `(() => { const css = (e, p) => getComputedStyle(e)[p]; const rows = [...document.querySelectorAll('.row')]; return { meta: css(rows[2].querySelector('.meta'), 'color'), queued: css(rows.at(-1).querySelector('.meta .muted'), 'color'), label: css(rows[2].querySelector('.kind'), 'color'), ring: css(document.querySelector('.mark'), 'borderTopColor'), rule: getComputedStyle(document.querySelector('.group-rows'), '::before').borderLeftColor, halo: css(rows[5].querySelector('.dot'), 'boxShadow'), done: css(rows[2].querySelector('.dot'), 'backgroundColor'), blocked: css(rows[3].querySelector('.dot'), 'backgroundColor'), running: css(rows[5].querySelector('.dot'), 'backgroundColor') }; })()`;
  const dark = await open(mixedGroup(), { working: WORKING, theme: 'vscode-dark' });
  try {
    await dark.page.evaluate(vars);
    const c = await dark.page.evaluate(read);
    assert.equal(c.meta, 'rgb(152, 152, 153)', 'F5: fixed #989899 in a dark theme');
    assert.equal(c.queued, 'rgb(152, 152, 153)');
    assert.equal(c.label, 'rgb(152, 152, 153)', 'the kind label is the muted role, fixed #989899 in a dark theme (SR-04)');
    assert.equal(c.ring, 'rgb(255, 154, 31)', 'the activity role is the FIXED amber in a dark theme, not the brand orange');
    assert.equal(c.running, 'rgb(255, 154, 31)');
    assert.match(c.halo, /^(rgba\(255, 154, 31, 0\.3\)|color\(srgb 1 0\.60\d* 0\.12\d* \/ 0\.3\))/, 'the halo is the same colour at 30 %');
    assert.equal(c.rule, 'rgb(39, 40, 41)');
    assert.equal(c.done, 'rgb(137, 209, 133)');
    assert.equal(c.blocked, 'rgb(225, 192, 141)', 'the blocked dot is the measured amber (LC-204)');
  } finally {
    await dark.done();
  }
  const light = await open(mixedGroup(), { working: WORKING, theme: 'vscode-light' });
  try {
    await light.page.evaluate(vars);
    const lightColours = await light.page.evaluate(read);
    assert.equal(lightColours.meta, 'rgb(140, 140, 140)', 'other theme kinds keep the variable');
    assert.equal(lightColours.ring, 'rgb(186, 108, 0)', 'the activity role is the darker FIXED amber in a light theme');
  } finally {
    await light.done();
  }
  const contrast = await open(mixedGroup(), { working: WORKING, theme: 'vscode-dark vscode-high-contrast' });
  try {
    await contrast.page.evaluate(vars);
    await contrast.page.evaluate("document.documentElement.style.setProperty('--vscode-contrastActiveBorder', 'rgb(243, 133, 24)'), true");
    const contrastColours = await contrast.page.evaluate(read);
    assert.equal(contrastColours.ring, 'rgb(243, 133, 24)', 'high contrast: the theme own contrast colour, not the amber');
    assert.equal(contrastColours.running, 'rgb(243, 133, 24)');
  } finally {
    await contrast.done();
  }
});

test('TOL-L1: an idle session with a live process still shows its background calls running; one with no process shows them done', { skip }, async () => {
  const idleLive = await open(mixedGroup(), { working: null, live: true });
  try {
    assert.equal(await idleLive.page.evaluate("document.querySelector('.group-head .mark').dataset.state"), 'running');
    assert.deepEqual(await text(idleLive.page, '.group-head .suffix'), ['\u00b7 1 blocked \u00b7 3 running']);
    assert.equal(await count(idleLive.page, '.working'), 0, 'the working line stays hidden: the session is idle');
    await idleLive.page.post({ type: 'transcript.working', working: null, live: false });
    await idleLive.page.frames();
    assert.deepEqual(await text(idleLive.page, '.group-head .suffix'), ['\u00b7 1 blocked'], 'the process ended: the calls read done');
    await idleLive.page.post({ type: 'transcript.working', working: null, live: true });
    await idleLive.page.frames();
    assert.deepEqual(await text(idleLive.page, '.group-head .suffix'), ['\u00b7 1 blocked \u00b7 3 running']);
  } finally {
    await idleLive.done();
  }
  const idleDead = await open(mixedGroup(), { working: null, live: false });
  try {
    assert.equal(await idleDead.page.evaluate("document.querySelector('.group-head .mark').dataset.state"), 'done');
    assert.deepEqual(await text(idleDead.page, '.group-head .suffix'), ['\u00b7 1 blocked']);
  } finally {
    await idleDead.done();
  }
});

test('TOL-P4: a notification in the transcript ends the agent and gives its tally; the running count falls', { skip }, async () => {
  const t = mixedGroup();
  const { page, stand, done } = await open(t, { working: WORKING });
  try {
    const ix = stand.session.index;
    const more = new Transcript({ start: Date.parse('2026-12-02T00:00:00Z') });
    more.leaf = ix.uuid[ix.chain[ix.chain.length - 1]];
    more.user('<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<summary>s</summary>\n<usage>\ntotal_tokens: 74700\ntool_uses: 18\nduration_ms: 68000\n</usage>\n</task-notification>');
    fs.appendFileSync(stand.session.file, more.text_());
    await stand.grew();
    await page.waitFor("document.querySelector('.group-head .suffix').textContent.includes('2 running')", { what: 'the running count to fall' });
    assert.deepEqual(await text(page, '.row .tally'), ['74.7k tokens · 18 tools · 1m 8s']);
    assert.equal(await page.evaluate("document.querySelectorAll('.row')[5].dataset.state"), 'done');
  } finally {
    await done();
  }
});

test('tool bodies draw: a multi-line command with the continuation glyph, stderr and the exit state, a result, a key and value body and the hook band of a blocked call', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  const b = t.tool('Bash', { command: 'npm test \\\n  --silent' });
  t.result(b.id, 'Exit code 1\nok\nbad', { isError: true, extra: { toolUseResult: { stdout: 'ok', stderr: 'bad' } } });
  const g = t.tool('Glob', { pattern: '*.js' });
  t.result(g.id, 'a.js\nb.js');
  const m = t.tool('mcp__db__query', { sql: 'select 1' });
  t.result(m.id, 'rows: 1');
  const sm = t.tool('SendMessage', { to: 'reviewer', summary: 'Hi', message: 'Please look' });
  t.result(sm.id, 'queued for reviewer');
  const r = t.tool('Read', { file_path: '/w/repo/.env' });
  t.result(r.id, 'PreToolUse:Read hook blocking error from command: "guard.sh": no secrets', { isError: true });
  const { page, done } = await open(t);
  try {
    await click(page, '.group-head');
    await page.frames();
    assert.equal(await count(page, '.hook-box .hook'), 1, 'a blocked row starts open with the hook text');
    for (const index of [0, 1, 2]) {
      await click(page, '.row .chev', index);
      await page.frames();
    }
    assert.deepEqual(await text(page, '.cmd-line .prompt'), ['$', '↳']);
    assert.deepEqual(await text(page, '.cmd .out'), ['ok', 'bad', 'a.js\nb.js']);
    assert.deepEqual(await text(page, '.exit-state'), ['Exit code 1']);
    assert.deepEqual(await text(page, '.kv dt'), ['sql']);
    assert.deepEqual(await text(page, '.kv dd'), ['select 1']);
    assert.match((await text(page, '.hook-box'))[0], /no secrets/);
    assert.deepEqual([await text(page, '.msg-foot'), await text(page, '.msg-status')], [['queued for reviewer'], ['Done']], 'a message card has its reply strip and its status line');
    assert.equal(await count(page, '.group-head .mark.warn'), 1, 'a group with a blocked call leads with the amber mark');
    assert.deepEqual([await count(page, '.row[data-state="blocked"] .dot'), await count(page, '.badge.blocked')], [1, 1], 'a blocked row has its dot and the pill');
    assert.deepEqual(await text(page, '.path-line'), ['.env'], 'a read row puts its path on its own line');
  } finally {
    await done();
  }
});

test('the compaction divider: a wavy rule on both sides, the label with the share of the window and the time, the full time and the UTC time in its tooltip, the summary folded', { skip }, async () => {
  const t = new Transcript();
  t.user('a');
  t.compact({ trigger: 'manual', pre: 977000, post: 15000 });
  t.summary('A very long summary '.repeat(500));
  t.compact({ trigger: 'auto', pre: 90000 });
  const { page, stand, done } = await open(t);
  try {
    const first = await page.evaluate("(() => { const d = [...document.querySelectorAll('.divider.wavy')][0]; const l = d.querySelector('.label'); return { label: l.textContent, title: l.title, waves: d.querySelectorAll('.rule svg.wave').length, pattern: d.querySelectorAll('.rule pattern').length, stroke: getComputedStyle(d.querySelector('.rule svg path')).stroke, opacity: getComputedStyle(d.querySelector('.rule')).opacity, h: Math.round(d.querySelector('.rule').getBoundingClientRect().height), wide: Math.round(d.getBoundingClientRect().width) }; })()");
    assert.match(first.label, /^Compacted · 98% of 1M context · \d{2}:\d{2}$/, '977k of the large window, rounded to a whole percent');
    assert.match(first.title, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} [+-]\d{2}:\d{2} \(\d{4}-\d{2}-\d{2} \d{2}:\d{2}Z\) · 977k tokens before, 15k after$/);
    assert.deepEqual([first.waves, first.pattern, first.h], [2, 2, 6]);
    assert.equal(first.opacity, '0.5');
    assert.notEqual(first.stroke, 'none');
    const second = await text(page, '.divider.wavy .label');
    assert.match(second[1], /^Auto-compacted · 45% of 200k context · \d{2}:\d{2}$/);
    assert.equal(await count(page, '.compact .summary'), 0, 'the summary is folded, never a bubble');
    assert.equal(await count(page, '.tx-item.user'), 1, 'the summary record is not a user bubble');
    assert.equal(await count(page, '.divider.wavy [data-act="compact"]'), 1, 'only the compaction with a summary has the chevron');
  } finally {
    await done();
    assert.ok(stand);
  }
});

test('the compacting row: a wavy line and the words replace the working line; its wave moves, and stands still under reduced motion', { skip }, async () => {
  for (const reduced of [false, true]) {
    const t = new Transcript();
    t.user('a');
    t.text('b');
    const { page, done } = await open(t);
    try {
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
      await page.evaluate('window.familiarTranscript.setCompacting(true), true');
      await page.frames();
      const row = await page.evaluate("(() => { const r = document.querySelector('.compacting-row'); const f = r && r.querySelector('.wave-fill'); return r ? { text: r.textContent, role: r.getAttribute('role'), anim: getComputedStyle(f).animationName, dur: getComputedStyle(f).animationDuration, working: document.querySelectorAll('.working').length } : null; })()");
      assert.equal(row.text, 'Compacting conversation…');
      assert.equal(row.role, 'status');
      assert.equal(row.working, 0, 'the working line gives way to the compacting row');
      assert.equal(row.anim, reduced ? 'none' : 'mo-wave-slide');
      if (!reduced) assert.equal(row.dur, '1.6s');
      await page.evaluate('window.familiarTranscript.setCompacting(false), true');
      await page.frames();
      assert.equal(await count(page, '.compacting-row'), 0);
    } finally {
      await done();
    }
  }
});

test('a boundary the host names as its own draws "Auto-compacted" though the record says manual, on a divider already on screen; other dividers stay "Compacted"', { skip }, async () => {
  const t = new Transcript();
  t.user('a');
  const ours = t.compact({ trigger: 'manual', pre: 190000 });
  t.compact({ trigger: 'manual', pre: 90000 });
  const { page, done } = await open(t);
  try {
    assert.match((await text(page, '.divider.wavy .label'))[0], /^Compacted /);
    await page.evaluate(`window.familiarTranscript.setOwnCompactions([${JSON.stringify(ours)}]), true`);
    await page.frames();
    const labels = await text(page, '.divider.wavy .label');
    assert.match(labels[0], /^Auto-compacted · 95% of 200k context · \d{2}:\d{2}$/);
    assert.match(labels[1], /^Compacted · 45% /);
  } finally {
    await done();
  }
});

test('compaction is reachable at 320 and 900 px: the session menu has Compact Conversation on screen, and a "Prompt is too long" row has Compact now; both post to the host', { skip }, async () => {
  for (const width of [320, 900]) {
    const t = new Transcript();
    t.user('Review this');
    t.raw({ type: 'assistant', isApiErrorMessage: true, error: 'invalid_request', message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'Prompt is too long' }] } });
    const { page, done } = await open(t, { width });
    const posted = [];
    const forward = page.onMessage;
    page.onMessage = (message) => {
      posted.push(message);
      return forward(message);
    };
    try {
      await click(page, '#session-menu-button');
      await page.frames();
      const item = await page.evaluate("(() => { const n = document.querySelector('#session-menu [data-item=\"compact\"]'); const r = n.getBoundingClientRect(); return { text: n.textContent, left: r.left, right: r.right, width: r.width, vw: innerWidth }; })()");
      assert.equal(item.text, 'Compact Conversation');
      assert.ok(item.width > 0 && item.left >= 0 && item.right <= item.vw, `on screen at ${width}: ${JSON.stringify(item)}`);
      await click(page, '#session-menu [data-item="compact"]');
      const button = await page.evaluate("(() => { const n = document.querySelector('.tx-item.error [data-act=\"compact-now\"]'); const r = n.getBoundingClientRect(); return { text: n.textContent, left: r.left, right: r.right, vw: innerWidth }; })()");
      assert.equal(button.text, 'Compact now');
      assert.ok(button.left >= 0 && button.right <= button.vw, `the error row button is on screen at ${width}`);
      await click(page, '.tx-item.error [data-act="compact-now"]');
      await page.frames();
      assert.ok(posted.some((m) => m.type === 'menu.run' && m.item === 'compact'), 'menu.run compact');
      assert.ok(posted.some((m) => m.type === 'composer.compact'), 'composer.compact from the row');
    } finally {
      await done();
    }
  }
});
