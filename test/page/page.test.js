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

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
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
async function open(transcript, { width, height, scroll = null, working = null, bookmarks = [], dpr } = {}) {
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file, scroll, working, bookmarks });
  const page = await browser.openPage(chrome, server, { width, height, dpr });
  page.onMessage = stand.attach(page);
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
    assert.equal(await count(page, '.tx-item.user .bubble-chev'), 1, 'a long message shows the clamp chevron');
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
    assert.deepEqual(await text(page, '.row .kind'), ['Read', 'Edit', 'Command']);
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
    const unnamed = await page.evaluate("[...document.querySelectorAll('#transcript button')].filter((b) => !(b.getAttribute('aria-label') || b.textContent.trim() || b.title)).length");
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
    assert.deepEqual(tables, [[50, 50, false], [50, 51, true]]);
    assert.deepEqual(await text(page, '[data-act="table-more"]'), ['Show all 51 rows']);
    await click(page, '[data-act="table-more"]');
    const visibleRows = (n) => page.evaluate(`document.querySelectorAll('.table')[1].querySelectorAll('tbody tr:not([hidden])').length === ${n}`);
    assert.equal(await visibleRows(51), true);
    assert.deepEqual(await text(page, '[data-act="table-more"]'), ['Show fewer rows']);
    await click(page, '[data-act="table-more"]');
    assert.equal(await visibleRows(50), true, 'Show fewer rows returns to 50');
    await click(page, '[data-act="table-copy"]', 1);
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

test('FC-TRN-26: a diagram draws as an image on first sight and loads the library then; Source and Preview switch; the choice survives a redraw; a bad diagram selects Source with one error line', { skip }, async () => {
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
    await click(page, 'figure.diagram [data-seg="source"]', 0);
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

test('FC-TRN-26: a diagram of 201 nodes is held back with its message and a Show preview button; 200 draw at once', { skip }, async () => {
  const flow = (n) => `graph LR\n${Array.from({ length: n - 1 }, (_, i) => `N${i}-->N${i + 1}`).join('\n')}\n`;
  const t = new Transcript();
  t.user('big');
  t.text(`\`\`\`mermaid\n${flow(201)}\`\`\`\n`);
  const { page, done } = await open(t);
  try {
    await page.waitFor("document.querySelector('figure.diagram .diagram-status').dataset.state === 'gated'", { what: 'the gate', ms: 30000 });
    assert.match((await text(page, 'figure.diagram .diagram-status'))[0], /^Large diagram \(201 nodes\)\. The preview may be slow\./);
    assert.equal(await count(page, 'figure.diagram img'), 0);
    assert.deepEqual(await text(page, 'figure.diagram .diagram-status button'), ['Show preview']);
  } finally {
    await done();
  }
  const exact = new Transcript();
  exact.user('big');
  exact.text(`\`\`\`mermaid\n${flow(200)}\`\`\`\n`);
  const second = await open(exact);
  try {
    await second.page.waitFor("document.querySelector('figure.diagram img')", { what: 'the 200-node diagram', ms: 60000 });
    assert.equal(await count(second.page, 'figure.diagram .diagram-status button'), 0);
  } finally {
    await second.done();
  }
});

test('compaction, unsupported and large items are rows; the rest of the transcript still draws', { skip }, async () => {
  const t = new Transcript();
  t.user('a');
  t.compact({ trigger: 'auto', pre: 168000, post: 21000 });
  t.summary('The **summary** text');
  t.raw({ type: 'future-thing', n: 1 });
  t.text('x'.repeat(1048576 + 10));
  t.text('after the large item');
  const { page, stand, done } = await open(t);
  try {
    assert.deepEqual(await text(page, '.divider .label'), ['Conversation compacted \u00b7 168k \u2192 21k tokens \u00b7 auto']);
    assert.equal(await count(page, '.compact .summary'), 0, 'the summary starts closed');
    await click(page, '[data-act="compact"]');
    await page.frames();
    assert.match((await text(page, '.compact .summary'))[0], /The summary text/);
    assert.deepEqual(await text(page, '.tx-item.note.unsupported .note-text'), ['Unsupported item: future-thing']);
    assert.match((await text(page, '.tx-item.note.large .note-text'))[0], /^Large item \(1\.0 MiB\)$/);
    assert.deepEqual(await text(page, '.tx-item.reply .md'), ['after the large item'], 'the rest draws');
    await click(page, '.tx-item.large [data-act="open"]');
    await stand.idle();
    assert.deepEqual(stand.calls.opens.length, 1);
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
    assert.match((await text(page, '.working .verb'))[0], /^.+\u2026 [5-9]s$/);
    assert.deepEqual(await text(page, '.working kbd'), ['Esc']);
    assert.equal(await count(page, '.group-rows'), 1, 'a running group lists its rows');
    assert.deepEqual(await text(page, '.group-head .sentence'), ['Running a command']);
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
const topOf = (page) => page.evaluate(`(() => {
  const view = document.getElementById('tx-scroller').getBoundingClientRect();
  const el = [...document.querySelectorAll('#tx-rows > .tx-item')].find((e) => e.getBoundingClientRect().bottom > view.top + 1);
  return el ? { i: Number(el.dataset.i), offset: Math.round(view.top - el.getBoundingClientRect().top) } : null;
})()`);

test('D-1: scrolling away and a rebuilt page (a tab hidden and shown again) loses nothing: the same entry at the same offset, and the end stays the end', { skip }, async () => {
  const t = longTranscript(300);
  const first = await open(t, { height: 700 });
  let before;
  let after;
  let scroll;
  try {
    await first.page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight * 0.4; return true; })()");
    await first.page.waitFor('true');
    await new Promise((r) => setTimeout(r, 700));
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
    await new Promise((r) => setTimeout(r, 500));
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

test('FC-TRN-21: the composer can draw a message that is not in the transcript yet with its delivery line; Not sent offers Retry, which raises an event; Sent removes it', { skip }, async () => {
  const { t } = sample();
  const { page, done } = await open(t);
  try {
    await page.evaluate("window.__retries = []; window.addEventListener('familiar:retry', (e) => window.__retries.push(e.detail.clientId)), true");
    await page.evaluate("window.familiarTranscript.setDelivery('c1', 'sending', 'Hello there'), true");
    assert.deepEqual(await text(page, '.pending .bubble-text'), ['Hello there']);
    assert.deepEqual(await text(page, '.pending .delivery'), ['Sending\u2026']);
    await page.evaluate("window.familiarTranscript.setDelivery('c1', 'queued'), true");
    assert.deepEqual(await text(page, '.pending .delivery'), ['Queued']);
    await page.evaluate("window.familiarTranscript.setDelivery('c1', 'failed'), true");
    assert.deepEqual(await text(page, '.pending .delivery'), ['Not sent Retry']);
    assert.equal(await page.evaluate("document.querySelector('.pending .delivery').dataset.state"), 'failed');
    await click(page, '.pending [data-act="retry"]');
    assert.deepEqual(await page.evaluate('window.__retries'), ['c1']);
    await page.evaluate("window.familiarTranscript.setDelivery('c1', 'sent'), true");
    assert.equal(await count(page, '.pending'), 0);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await done();
  }
});

test('FC-CMP-13: a selection in the transcript offers Quote and hands the text to the composer; a selection elsewhere or none offers nothing', { skip }, async () => {
  const { t } = sample();
  const { page, done } = await open(t);
  try {
    await page.evaluate("window.__quotes = []; window.familiarComposer = { insertQuote: (text) => window.__quotes.push(text) }, true");
    assert.equal(await page.evaluate("document.querySelector('.tx-quote').hidden"), true);
    await page.evaluate("(() => { const p = document.querySelector('.md p'); getSelection().selectAllChildren(p); return true; })()");
    await page.waitFor("!document.querySelector('.tx-quote').hidden", { what: 'the quote button' });
    assert.deepEqual(await text(page, '.tx-quote'), ['Quote']);
    await click(page, '.tx-quote');
    const quotes = await page.evaluate('window.__quotes');
    assert.equal(quotes.length, 1);
    assert.match(quotes[0], /^Here is bold, code, a link and a table:$/);
    assert.equal(await page.evaluate("document.querySelector('.tx-quote').hidden && getSelection().isCollapsed"), true);
    await page.evaluate("(() => { getSelection().selectAllChildren(document.querySelector('.header .title')); return true; })()");
    await page.frames();
    await page.frames();
    assert.equal(await page.evaluate("document.querySelector('.tx-quote').hidden"), true, 'a selection outside the transcript offers nothing');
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
    assert.match((await text(page, '#tx-pinned .pinned-bar'))[0], /^Pinned question about the parser$/);
    await page.evaluate("(() => { document.getElementById('tx-scroller').scrollTop = 0; return true; })()");
    await page.waitFor("document.getElementById('tx-pinned').hidden", { what: 'the pin hidden at the top' });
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
