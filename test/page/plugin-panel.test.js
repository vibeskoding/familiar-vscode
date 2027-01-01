'use strict';
// The plugin tray (what plugins of the CLI draw above its input box), as the chat panel shows it in a real browser: at 320 and 760 px, in dark, light, high contrast
// and forced colours, behind the message box, hidden and shown with its button and under a card that waits, by keyboard, without moving a reader of the transcript.
// Set FAMILIAR_SHOTS_DIR to also write screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { composerSession } = require('../support/composer-session');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const { understand } = require('../../src/core/plugin-panel');
const { BANDS, wordsOf } = require('../support/plugin-bands');
const { DARK } = require('./dark-theme');
const browser = require('./browser');
const { StandIn } = require('./stand-in');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);

const LIGHT = {
  '--vscode-font-family': 'system-ui, sans-serif', '--vscode-font-size': '13px', '--vscode-editor-font-family': 'monospace',
  '--vscode-foreground': '#3b3b3b', '--vscode-descriptionForeground': '#3b3b3bb3', '--vscode-editor-background': '#ffffff',
  '--vscode-editorWidget-background': '#f8f8f8', '--vscode-editorWidget-border': '#e5e5e5', '--vscode-widget-border': '#e5e5e5',
  '--vscode-panel-border': '#e5e5e5', '--vscode-input-background': '#ffffff', '--vscode-input-foreground': '#3b3b3b', '--vscode-input-border': '#cecece',
  '--vscode-focusBorder': '#005fb8', '--vscode-button-background': '#005fb8', '--vscode-button-foreground': '#ffffff',
};
const HIGH_CONTRAST = { ...DARK, '--vscode-editor-background': '#000000', '--vscode-input-background': '#000000', '--vscode-foreground': '#ffffff', '--vscode-descriptionForeground': '#ffffffb3', '--vscode-contrastBorder': '#6fc3df', '--vscode-contrastActiveBorder': '#f38518', '--vscode-focusBorder': '#f38518' };
const THEMES = { dark: ['vscode-dark', DARK, '#1f1f1f'], light: ['vscode-light', { ...LIGHT, '--vscode-progressBar-background': '#005fb8', '--vscode-charts-green': '#388a34' }, '#ffffff'], contrast: ['vscode-high-contrast', HIGH_CONTRAST, '#000000'] };
const WIDTHS = [320, 760];
const plain = (text) => text.replace(/\u001b\[[0-9;]*m/g, '');
/** The blocks the host sends for the rows of a band. */
const blocksOf = (rows) => understand(rows.map((row) => ({ text: plain(row), ansi: row, bold: /^\u001b\[1m[^\u001b]*\u001b\[22m$/.test(row) })), { budgetMs: Infinity });
const rowsOf = (name) => BANDS.find(([n]) => n === name)[1];
const banded = (name) => blocksOf(rowsOf(name));
const STEPS = [['1-2', 'Read the config, Ask for the format', '0m/5m', '13:02', '✅'], ['3', 'Write the parser', '~3m/4m', '13:08', '🔄'], ['4', 'Update the docs', '~4m/5m', '13:09', '🔄'], ['5', 'Run the tests', '~6m/6m', '13:15', '⏳'], ['6-7', 'Review, Release', '~7m/7m', '13:22', '⏳']];
const line = (cells) => `│ ${cells.join(' │ ')} │`;
const RULE = '├───┼───┤';
const TOTAL = ['', '✅ 2 · 🔄 2 · ⏳ 3 · 28%', '~14m/27m', '13:22', '🔄'];
/** The table a progress plugin draws, with or without the names of its columns. */
const stepsRows = (head) => [...(head ? [line(head), RULE] : []), ...STEPS.flatMap((cells) => [line(cells), RULE]), line(TOTAL)];
const HEAD = ['#', 'Step', 'Left', 'End', 'Status'];
const TABLE = blocksOf(stepsRows(HEAD))[0];
const NAMED = 'Show plugin panel, 28%';
const BRIEF = { percent: 28, counts: [], text: '' };
const HOSTILE = { kind: 'drawn', text: '<img src=x onerror=window.__pwned=1> **not bold** [x](https://example.com)' };
const LINKED = { kind: 'table', columns: [{ kind: 'text', align: 'start' }], head: ['a'], rows: [['<a href="https://example.com/x">here</a>']], summary: null };
const ROWS = { kind: 'drawn', text: Array.from({ length: 40 }, (_, i) => `⏳ step ${i + 1}     ~1m`).join('\n') };
const CARD = {
  id: '17660000000000000001-1', kind: 'permission', toolName: 'Edit', state: 'pending', t: 1766000000000, subject: 'parser.js', terminalOnly: false,
  title: 'Make a change to parser.js?', input: '/work/app/src/parser.js', canOpen: true, risks: [], meta: { file: 'parser.js', folder: '/work/app/src', added: '+2' },
  preview: { rows: [{ k: '+', text: 'const depth = 2;' }], more: 0 }, options: [{ key: 'once', label: 'Allow once' }, { key: 'no', label: 'Deny' }], fields: [],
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

async function open(width, { theme = 'dark', height = 800 } = {}) {
  const [kind, variables, background] = THEMES[theme];
  const transcript = new Transcript();
  for (let i = 0; i < 20; i += 1) {
    transcript.user(`Question ${i}`);
    transcript.text(`Answer ${i}. ${'A line of the reply that is long enough to wrap on a narrow panel. '.repeat(3)}`);
  }
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const page = await browser.openPage(chrome, server, { width, height, theme: kind });
  const posted = [];
  const answer = new StandIn({ file }).attach(page);
  page.onMessage = (message) => { posted.push(message); return answer(message); };
  page.posted = posted;
  await browser.load(page);
  await page.evaluate(`(() => { const v = ${JSON.stringify(variables)}; for (const k in v) document.documentElement.style.setProperty(k, v[k]); document.body.style.background = '${background}'; return true; })()`);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.waitFor('window.familiarComposer', { what: 'the composer' });
  await page.post({ type: 'composer.session', ...composerSession({ working: true }) });
  await page.post({ type: 'card.init', notice: 'none' });
  await page.evaluate('window.familiarTranscript.scrollToEnd(), true');
  await page.frames();
  return page;
}

const band = async (page, blocks, { brief = BRIEF, folded = false, sign = '0123456789abcdef' } = {}) => {
  await page.post(protocol.message('transcript.pluginPanel', { blocks, folded, brief, sign }));
  await page.frames();
};

async function shot(page, name) {
  const dir = process.env.FAMILIAR_SHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(data, 'base64'));
}

const MEASURE = `(() => {
  const box = (e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, width: r.width, left: r.left, right: r.right }; };
  const q = (s) => document.querySelector(s);
  const body = q('.plg-in');
  const toggle = q('#plg-toggle');
  const deny = [...document.querySelectorAll('.crd-card button')].find((b) => b.textContent.includes('Deny'));
  return { tray: box(q('#plugin-panel')), message: box(q('#cmp-box')), text: box(q('#cmp-text')), panel: box(q('#panel')), toggle: box(toggle),
    textEnd: parseFloat(getComputedStyle(q('#cmp-text')).paddingRight), pressed: toggle.getAttribute('aria-pressed'), label: toggle.getAttribute('aria-label'), title: toggle.title,
    ring: !q('.plg-dial').hasAttribute('hidden'), icon: !q('.plg-tray').hasAttribute('hidden'), words: toggle.textContent,
    hidden: q('#plugin-panel').hidden, card: q('.crd-card') ? box(q('.crd-card')) : null, deny: deny ? box(deny) : null,
    scrolls: body.scrollHeight > body.clientHeight + 1,
    overflow: [document.documentElement, body, ...body.querySelectorAll('.plg-scroll')].some((e) => e.scrollWidth > e.clientWidth) };
})()`;

const press = "document.getElementById('plg-toggle').click(), true";
const key = async (page, name, code, text) => {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code, ...(text ? { text } : {}) });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code });
  await page.frames();
};

for (const theme of Object.keys(THEMES)) {
  for (const width of WIDTHS) {
    test(`the tray comes out from behind the message box, is hidden with the button and under a card, ${width} px, ${theme}`, { skip }, async () => {
      const page = await open(width, { theme });
      await band(page, [TABLE]);
      const seen = await page.evaluate(MEASURE);
      assert.ok(!seen.hidden && !seen.overflow, JSON.stringify(seen));
      // Narrower than the box by the same inset on each side, no gap to it, a third of the panel at most.
      assert.ok(Math.abs(seen.tray.left - seen.message.left - 14) < 1 && Math.abs(seen.message.right - seen.tray.right - 14) < 1, JSON.stringify(seen));
      assert.ok(Math.abs(seen.tray.bottom - seen.message.top - 1) < 1 && seen.tray.height <= seen.panel.height / 3 + 1, JSON.stringify(seen));
      // The button stands at the corner of the box and the text keeps clear of it.
      assert.ok(seen.toggle.top - seen.message.top < 10 && seen.message.right - seen.toggle.right < 10 && seen.text.right - seen.textEnd <= seen.toggle.left, JSON.stringify(seen));
      assert.deepEqual([seen.pressed, seen.label, seen.icon, seen.ring, seen.words], ['true', 'Hide plugin panel', true, false, '']);
      await shot(page, `steps-open-${theme}-${width}`);
      await page.evaluate(press);
      await page.frames();
      const away = await page.evaluate(MEASURE);
      assert.deepEqual([away.hidden, away.pressed, away.label, away.title, away.icon, away.ring, away.words], [true, 'false', NAMED, NAMED, false, true, '']);
      assert.ok(away.text.right - away.textEnd <= away.toggle.left, JSON.stringify(away));
      await shot(page, `steps-hidden-${theme}-${width}`);
      await page.evaluate(press);
      await page.post({ type: 'card.upsert', card: CARD });
      await page.frames();
      const carded = await page.evaluate(MEASURE);
      assert.ok(carded.hidden && carded.pressed === 'false' && carded.card.bottom <= carded.message.top + 1 && carded.deny.top >= 0, JSON.stringify(carded));
      await shot(page, `steps-card-${theme}-${width}`);
      await page.close();
    });
  }
}

test('under a card the button still shows the tray, which is not the choice that is kept; the choice comes back when the card is answered', { skip }, async () => {
  const page = await open(760);
  await band(page, [TABLE]);
  await page.post({ type: 'card.upsert', card: CARD });
  await page.frames();
  await page.evaluate(press);
  assert.equal((await page.evaluate(MEASURE)).hidden, false);
  await page.evaluate(press);
  await page.evaluate(press);
  await page.post({ type: 'card.upsert', card: { ...CARD, state: 'allowed', readOnly: true } });
  await page.post({ type: 'card.remove', id: CARD.id });
  await page.frames();
  assert.equal((await page.evaluate(MEASURE)).hidden, false);
  assert.deepEqual(page.posted.filter((m) => m.type === 'plugin.fold'), []);
  await page.close();
});

test('the summary is one line at the top: the share, a segment for each step named by the counts, and the measures', { skip }, async () => {
  const page = await open(760);
  await band(page, [TABLE]);
  const read = `(() => { const q = (s) => [...document.querySelectorAll('.plg-in ' + s)];
    const middle = (e) => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2);
    return { share: q('.plg-sum b')[0].textContent, steps: q('.plg-steps i').map((i) => i.dataset.state[0]).join(''), name: q('.plg-steps')[0].getAttribute('aria-label'), title: q('.plg-steps')[0].title,
      counts: q('.plg-counts').length, measures: q('.plg-sum > .plg-m').map((s) => s.textContent), total: q('.plg-sum > .sr-only').map((s) => s.textContent),
      lines: new Set(q('.plg-sum > *:not(.sr-only)').map(middle)).size, segmentsBelow: q('.plg-steps')[0].getBoundingClientRect().top > q('.plg-sum b')[0].getBoundingClientRect().bottom }; })()`;
  const seen = await page.evaluate(read);
  const said = '✅ 2 done, 🔄 2 running, ⏳ 3 waiting';
  assert.deepEqual([seen.share, seen.steps, seen.name, seen.title, seen.counts, seen.measures, seen.total], ['28%', 'ddrrwww', said, said, 0, ['~14m/27m', '13:22'], ['🔄']]);
  assert.deepEqual([seen.lines, seen.segmentsBelow], [1, false]);
  // The summary stands above its table, and both take the tray's whole width.
  const stacked = await page.evaluate(`(() => { const [sum, table] = ['.plg-sum', '.plg-scroll'].map((s) => document.querySelector(s).getBoundingClientRect());
    return [sum.bottom <= table.top, Math.round(sum.width - table.width)]; })()`);
  assert.deepEqual(stacked, [true, 0]);
  await page.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 800, deviceScaleFactor: 1, mobile: false });
  await page.frames();
  assert.equal((await page.evaluate(read)).segmentsBelow, true);
  await page.close();
});

test('without a share in the summary the counts are written, each with its mark', { skip }, async () => {
  const page = await open(760);
  await band(page, [{ ...TABLE, summary: { ...TABLE.summary, percent: undefined } }], { brief: { counts: [], text: '' } });
  assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.plg-counts > span')].map((s) => s.firstChild.getAttribute('aria-label') + s.textContent)"), ['✅2', '🔄2', '⏳3']);
  await page.evaluate(press);
  const away = await page.evaluate(MEASURE);
  assert.deepEqual([away.label, away.icon, away.ring], ['Show plugin panel', true, false]);
  await page.close();
});

test('a table with states shows no column names and no numbers; both are there as titles and names, and states are marks', { skip }, async () => {
  const page = await open(760);
  await band(page, [TABLE]);
  const seen = await page.evaluate(`(() => { const q = (s) => [...document.querySelectorAll('.plg-table ' + s)]; const box = (e) => e.getBoundingClientRect();
    const colour = (e) => getComputedStyle(e).color;
    return { head: q('th').map((th) => th.textContent), headHeight: Math.round(box(q('thead')[0]).height), numbers: q('td.plg-index').map((td) => [td.textContent, Math.round(box(td).width)]).slice(0, 2),
      titles: q('tbody tr:first-child span[title]').map((n) => n.title), marks: q('tbody tr').map((tr) => tr.querySelector('.plg-mark').getAttribute('aria-label')),
      full: q('tbody tr').map((tr) => colour(tr.querySelector('.plg-words').parentNode) === colour(document.querySelector('.plg-in'))) }; })()`);
  assert.deepEqual(seen.head, ['Status', '#', 'Step', 'Left', 'End']);
  assert.ok(seen.headHeight <= 1, String(seen.headHeight));
  assert.deepEqual(seen.numbers, [['1-2', 0], ['3', 0]]);
  assert.deepEqual(seen.titles, ['✅', '1-2 Read the config, Ask for the format', 'Left', 'End']);
  assert.deepEqual(seen.marks, ['✅', '🔄', '🔄', '⏳', '⏳']);
  // Running rows in the full text colour, done and waiting rows muted.
  assert.deepEqual(seen.full, [false, true, true, false, false]);
  await page.close();
});

test('at 320 px a step takes two lines at most and the measures stand a blank apart', { skip }, async () => {
  const page = await open(320);
  await band(page, [TABLE]);
  const seen = await page.evaluate(`(() => { const q = (s) => [...document.querySelectorAll('.plg-table ' + s)];
    return { lines: q('.plg-words').map((n) => Math.round(n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight))), gap: getComputedStyle(q('tbody td:last-child')[0]).paddingLeft }; })()`);
  assert.ok(seen.lines.every((lines) => lines <= 2) && seen.gap === '4px', JSON.stringify(seen));
  await page.close();
});

test('well-known words are icons named by the word, every other word stays text', { skip }, async () => {
  const page = await open(760);
  await band(page, [...banded('music-player'), { kind: 'buttons', labels: ['Rewind', 'STOP', 'constructor', 'yes', 'Cancel'] }, { kind: 'pairs', items: [{ key: 'Branch:', value: 'main' }, { key: 'toString:', value: 'x' }] }]);
  const buttons = await page.evaluate("[...document.querySelectorAll('.plg-btn')].map((b) => [b.textContent, b.title, b.getAttribute('aria-label'), Boolean(b.querySelector('svg'))])");
  const icon = (word) => ['', word, word, true];
  const text = (word) => [word, '', null, false];
  assert.deepEqual(buttons, [icon('prev'), icon('pause'), icon('next'), text('Rewind'), icon('STOP'), text('constructor'), text('yes'), text('Cancel')]);
  // Each row of drawn buttons has the plug before it, which says whose they are, in no words on the page.
  const plugs = await page.evaluate("[...document.querySelectorAll('.plg-btns')].map((row) => [row.firstChild.title, row.firstChild.getAttribute('aria-label'), row.firstChild.textContent])");
  const drawnBy = 'Buttons of a plugin';
  assert.deepEqual(plugs, [[drawnBy, drawnBy, ''], [drawnBy, drawnBy, '']]);
  const keys = await page.evaluate("[...document.querySelectorAll('.plg-pairs dt')].map((dt) => [dt.textContent, dt.querySelector('[role=img]')?.getAttribute('aria-label') ?? null])");
  assert.deepEqual(keys, [['', 'Title'], ['', 'Artist'], ['', 'Branch'], ['toString', null]]);
  const off = await page.evaluate("[...document.querySelectorAll('.plg-pairs > div')].filter((pair) => pair.querySelector('svg')).map((pair) => { const [icon, text] = [pair.querySelector('svg'), pair.querySelector('dd')].map((n) => n.getBoundingClientRect()); return Math.abs(icon.top + icon.height / 2 - text.top - text.height / 2); })");
  assert.ok(off.length === 3 && off.every((px) => px <= 0.5), JSON.stringify(off));
  // Every icon of the sprite that a word stands for has its symbol on the page.
  assert.equal(await page.evaluate("[...document.querySelectorAll('.plg-in use')].every((use) => document.querySelector(use.getAttribute('href')))"), true);
  await page.close();
});

test('a heading, pairs and buttons share one line when they fit, the buttons at its end', { skip }, async () => {
  const page = await open(760);
  await band(page, banded('music-player'));
  const read = `(() => { const box = (s) => document.querySelector('.plg-in ' + s).getBoundingClientRect(); const line = box('.plg-line');
    return { middles: ['h3', '.plg-pairs', '.plg-btns'].map((s) => Math.round(box(s).top + box(s).height / 2)), end: Math.round(line.right - box('.plg-btns').right) }; })()`;
  const wide = await page.evaluate(read);
  assert.ok(Math.max(...wide.middles) - Math.min(...wide.middles) <= 2 && wide.end === 0, JSON.stringify(wide));
  await page.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 800, deviceScaleFactor: 1, mobile: false });
  await page.frames();
  const narrow = await page.evaluate(read);
  assert.ok(narrow.middles[2] > narrow.middles[0], JSON.stringify(narrow));
  await page.close();
});

test('a ring of a full share is green', { skip }, async () => {
  const page = await open(760);
  await band(page, [TABLE], { brief: { percent: 100, counts: [], text: '' }, folded: true });
  const seen = await page.evaluate("(() => { const arc = document.querySelector('.plg-dial-arc'); return [arc.getAttribute('stroke-dasharray'), getComputedStyle(arc).stroke, getComputedStyle(document.documentElement).getPropertyValue('--vscode-charts-green').trim()]; })()");
  assert.equal(seen[0], '100 100');
  assert.equal(seen[1], await page.evaluate(`(() => { const probe = document.body.appendChild(document.createElement('i')); probe.style.color = '${seen[2]}'; const colour = getComputedStyle(probe).color; probe.remove(); return colour; })()`));
  await page.close();
});

const SHAPE_ROWS = {
  steps: stepsRows(HEAD), 'steps-unnamed': stepsRows(), music: rowsOf('music-player'), ci: rowsOf('ci-status'), pomodoro: rowsOf('pomodoro'), kanban: rowsOf('kanban'),
  drawn: rowsOf('token-graph'), 'git-status': rowsOf('git-status'), 'progress-table': rowsOf('progress-table'), japanese: rowsOf('japanese'), rtl: rowsOf('rtl'),
};
const SHAPES = Object.fromEntries(Object.entries(SHAPE_ROWS).map(([name, rows]) => [name, blocksOf(rows)]));

for (const [name, rows] of Object.entries(SHAPE_ROWS)) {
  test(`every word ${name} draws is in the tray as text, title or accessible name`, { skip }, async () => {
    const page = await open(760);
    await band(page, SHAPES[name]);
    const found = await page.evaluate(`(() => { const all = [...document.querySelectorAll('.plg-in *')];
      return [document.querySelector('.plg-in').textContent, ...all.flatMap((n) => [n.getAttribute('title'), n.getAttribute('aria-label')]).filter(Boolean)].join(' \\n '); })()`);
    // A middle dot separates; the colon of a key goes with its icon or its column of words.
    const words = wordsOf(rows.map(plain)).filter((word) => word !== '·').map((word) => word.replace(/:$/, ''));
    assert.deepEqual(words.filter((word) => !found.includes(word)), []);
    await page.close();
  });
}

for (const [name, blocks] of Object.entries(SHAPES)) {
  for (const [theme, width] of [['dark', 760], ['light', 760], ['dark', 320]]) {
    test(`${name} fits the tray, ${width} px, ${theme}`, { skip }, async () => {
      const page = await open(width, { theme });
      await band(page, blocks);
      const seen = await page.evaluate(MEASURE);
      // Only what is drawn as the terminal drew it may scroll sideways.
      assert.ok(seen.tray.height <= seen.panel.height / 3 + 1 && !(name !== 'drawn' && seen.overflow), JSON.stringify(seen));
      await shot(page, `${name}-${theme}-${width}`);
      await page.close();
    });
  }
}

test('a check list is tiles with their measures at the end, a table of words has equal columns, and nothing but the plugin\'s content is in the tray', { skip }, async () => {
  const page = await open(760);
  await band(page, SHAPES.ci);
  const tiles = await page.evaluate(`(() => { const items = [...document.querySelectorAll('.plg-tiles > li')]; const box = (e) => e.getBoundingClientRect();
    return { tops: new Set(items.map((li) => Math.round(box(li).top))).size, ends: items.map((li) => Math.round(box(li).right - box(li.lastChild).right)), chrome: document.querySelectorAll('#plugin-panel button, #plugin-panel .icon').length }; })()`);
  assert.deepEqual(tiles, { tops: 1, ends: [0, 0, 0], chrome: 0 });
  await band(page, SHAPES.kanban);
  const widths = await page.evaluate("[...document.querySelectorAll('.plg-even tbody tr:first-child td')].map((td) => Math.round(td.getBoundingClientRect().width))");
  assert.ok(widths.length === 3 && Math.max(...widths) - Math.min(...widths) <= 12, JSON.stringify(widths));
  await page.close();
});

test('forced colours keep every mark and bar visible, with failed told apart by its shape', { skip }, async () => {
  const page = await open(760);
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
  await band(page, [TABLE, ...SHAPES.ci]);
  const seen = await page.evaluate(`(() => { const of = (s) => getComputedStyle(document.querySelector('.plg-in ' + s));
    return { canvas: getComputedStyle(document.body).backgroundColor, done: of('.plg-mark[data-state="done"]').backgroundColor, running: of('.plg-mark[data-state="running"]').backgroundColor,
      waiting: of('.plg-mark[data-state="waiting"]').borderTopColor, failed: of('.plg-mark[data-state="failed"]').borderRadius, quiet: of('.plg-steps i[data-state="waiting"]').backgroundColor }; })()`);
  for (const name of ['done', 'running', 'waiting', 'quiet']) assert.ok(!/rgba\(0, 0, 0, 0\)|transparent/.test(seen[name]), `${name} ${seen[name]}`);
  assert.equal(seen.failed, '0px');
  await shot(page, 'steps-forced-colors-760');
  await page.close();
});

test('forty rows take a third of the panel at most and scroll inside; a short and narrow panel keeps the message box and the card\'s choices', { skip }, async () => {
  const page = await open(320, { height: 500 });
  await band(page, [ROWS]);
  const tall = await page.evaluate(MEASURE);
  assert.ok(tall.scrolls && tall.tray.height <= tall.panel.height / 3 + 1, JSON.stringify(tall));
  await shot(page, 'forty-rows-dark-320');
  await page.post({ type: 'card.upsert', card: CARD });
  await page.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 420, deviceScaleFactor: 1, mobile: false });
  await page.frames();
  await page.evaluate(press);
  await page.frames();
  const short = await page.evaluate(MEASURE);
  assert.ok(!short.hidden && short.tray.height >= 47 && short.text.bottom <= short.panel.bottom + 1 && short.deny.top >= 0, JSON.stringify(short));
  await shot(page, 'short-with-card-dark-320');
  await page.close();
});

test('the button works by keyboard and says its state, the choice is asked of the host, and nothing is a live region', { skip }, async () => {
  const page = await open(760);
  await band(page, [TABLE]);
  await page.evaluate("document.getElementById('cmp-text').focus(), true");
  await key(page, 'Tab', 9);
  assert.equal(await page.evaluate('document.activeElement.id'), 'plg-toggle');
  await key(page, 'Enter', 13, '\r');
  assert.equal((await page.evaluate(MEASURE)).pressed, 'false');
  await key(page, 'Enter', 13, '\r');
  assert.equal((await page.evaluate(MEASURE)).pressed, 'true');
  assert.equal(await page.evaluate("Boolean(document.querySelector('#plugin-panel').closest('[aria-live], [role=\"status\"], [role=\"log\"]') || document.querySelector('#plugin-panel [aria-live], #plugin-panel [role=\"status\"]'))"), false);
  assert.deepEqual(page.posted.filter((m) => m.type.startsWith('plugin.')).map((m) => [m.type, m.folded]), [['plugin.fold', true], ['plugin.fold', false]]);
  await page.close();
});

test('a panel the CLI hides has its button and no tray; a press asks the host once, and the tray is there when the host has it', { skip }, async () => {
  const page = await open(760);
  const post = async (more) => { await page.post(protocol.message('transcript.pluginPanel', { blocks: [], folded: false, ...more })); await page.frames(); };
  const state = async () => { const seen = await page.evaluate(MEASURE); return [seen.hidden, seen.pressed, seen.label, seen.icon]; };
  const busy = "document.getElementById('plg-toggle').getAttribute('aria-busy')";
  for (let i = 1; i <= 3; i += 1) {
    await post({ shut: true });
    assert.deepEqual([await state(), await page.evaluate(busy)], [[true, 'false', 'Show plugin panel', true], 'false']);
    await page.evaluate(press);
    await page.evaluate(press);
    await page.frames();
    assert.equal(await page.evaluate(busy), 'true');
    assert.deepEqual(page.posted.filter((m) => m.type === 'plugin.fold').map((m) => m.folded), Array(i).fill(false));
    await post({ shut: true, opening: true });
    assert.equal(await page.evaluate(busy), 'true');
    await band(page, [TABLE]);
    assert.deepEqual([await state(), await page.evaluate(busy)], [[false, 'true', 'Hide plugin panel', true], 'false']);
  }
  // Nothing on the page sends the user to the terminal for it.
  assert.equal(await page.evaluate("/terminal/i.test(document.getElementById('plg-toggle').outerHTML + document.querySelector('.plg-in').textContent)"), false);
  await page.close();
});

test('a line after its label, over a table of nothing but its total: a tag, words that wrap and one line', { skip }, async () => {
  const page = await open(320);
  const rows = ['\u001b[0;7m a mod \u001b[0m Now reading what the long test on the small screen said', '┌──┬──────┬──────┬────┐', '│  │ ✅ 16 · 🔄 2 · 88% │ ~0s/3h 41m │ 17:14 │ 🔄 │', '└──┴──────┴──────┴────┘'];
  await band(page, blocksOf(rows));
  const seen = await page.evaluate(`(() => { const q = (s) => document.querySelector('.plg-in ' + s); return { kinds: [...document.querySelectorAll('.plg-in > *')].map((e) => e.className || e.localName), tag: q('.plg-tag').textContent, words: q('p').textContent, share: q('.plg-sum b').textContent, tables: document.querySelectorAll('.plg-in table, .plg-drawn').length }; })()`);
  assert.deepEqual(seen, { kinds: ['p', 'plg-sum'], tag: 'a mod', words: 'a mod Now reading what the long test on the small screen said', share: '88%', tables: 0 });
  assert.equal((await page.evaluate(MEASURE)).overflow, false);
  await shot(page, 'label-total-320');
  await page.close();
});

test('a click on the button leaves the focus in the text being written', { skip }, async () => {
  const page = await open(760);
  await band(page, [TABLE]);
  await page.evaluate("document.getElementById('cmp-text').focus(), true");
  const at = (await page.evaluate(MEASURE)).toggle;
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at.left + at.width / 2, y: at.top + at.height / 2, button: 'left', clickCount: 1 });
  await page.frames();
  assert.deepEqual(await page.evaluate("[document.activeElement.id, document.getElementById('plugin-panel').hidden]"), ['cmp-text', true]);
  await page.close();
});

test('the same rows are not drawn again; nothing to show takes the tray and the button away and gives the focus and the room back', { skip }, async () => {
  const page = await open(760);
  await band(page, [TABLE]);
  await page.evaluate("window.__table = document.querySelector('#plugin-panel table'), true");
  await band(page, [TABLE]);
  assert.equal(await page.evaluate("window.__table === document.querySelector('#plugin-panel table')"), true);
  await page.evaluate("document.querySelector('.plg-in').focus(), true");
  await band(page, []);
  assert.deepEqual(await page.evaluate("[document.getElementById('plugin-panel').hidden, document.getElementById('plg-toggle').hidden, document.activeElement.id, 'plugin' in document.getElementById('cmp-box').dataset]"), [true, true, 'cmp-text', false]);
  await page.close();
});

test('a change draws only its own block again: another keeps its place, its sideways scroll and the focus on a button', { skip }, async () => {
  const page = await open(320);
  const wide = (word) => ({ kind: 'drawn', text: `${word} ${'-'.repeat(200)}` });
  const buttons = { kind: 'buttons', labels: ['Rewind', 'Forward'] };
  const title = (value) => ({ kind: 'pairs', items: [{ key: 'Title:', value }] });
  await band(page, [title('one'), buttons, wide('left'), wide('right')]);
  await page.evaluate("(() => { const [a, b] = document.querySelectorAll('.plg-drawn'); a.scrollLeft = 40; b.scrollLeft = 60; window.__kept = a; document.querySelectorAll('.plg-btn')[1].focus(); return true; })()");
  await band(page, [title('two'), buttons, wide('left'), wide('RIGHT')]);
  const seen = "(() => { const [a, b] = document.querySelectorAll('.plg-drawn'); return [a === window.__kept, a.scrollLeft, b.scrollLeft, b.textContent.slice(0, 5), document.activeElement.textContent, document.querySelector('.plg-pairs dd').textContent]; })()";
  assert.deepEqual(await page.evaluate(seen), [true, 40, 60, 'RIGHT', 'Forward', 'two']);
  // A block that comes above moves no other, and one that goes with the focus in it hands the focus on.
  await band(page, [{ kind: 'text', text: 'news' }, title('two'), buttons, wide('left'), wide('RIGHT')]);
  assert.equal(await page.evaluate("window.__kept === document.querySelector('.plg-drawn') && document.activeElement.textContent"), 'Forward');
  await band(page, [title('two'), wide('left')]);
  assert.deepEqual(await page.evaluate("[document.querySelectorAll('.plg-in > *').length, window.__kept === document.querySelector('.plg-drawn'), document.activeElement.className]"), [2, true, 'plg-in']);
  await page.close();
});

test('a row of buttons that changes keeps the focus in the tray: on the same button, else on the tray, never in the message box', { skip }, async () => {
  const page = await open(760);
  const buttons = (...labels) => [{ kind: 'buttons', labels }];
  await band(page, buttons('Rewind', 'Forward'));
  await page.evaluate("document.querySelectorAll('.plg-btn')[1].focus(), true");
  const focused = "[document.activeElement.className, document.activeElement.textContent]";
  await band(page, buttons('Stop', 'Forward'));
  assert.deepEqual(await page.evaluate(focused), ['plg-btn', 'Forward']);
  await band(page, buttons('Stop'));
  assert.equal(await page.evaluate("document.activeElement.className"), 'plg-in');
  await page.close();
});

test('counts that do not make the share are written beside the bar of the share', { skip }, async () => {
  const page = await open(760);
  const counts = [{ state: 'done', glyph: '\u2705', count: 1 }];
  await band(page, [{ ...TABLE, summary: { ...TABLE.summary, percent: 16, counts } }]);
  assert.deepEqual(await page.evaluate("[document.querySelectorAll('.plg-steps').length, document.querySelector('.plg-sum progress').value, document.querySelector('.plg-counts').textContent]"), [0, 0.16, '1']);
  await page.close();
});

test('the words are text, and a drawn button is pressed by the host: the one of that name, the n-th of several', { skip }, async () => {
  const page = await open(760);
  await band(page, [HOSTILE, LINKED]);
  const seen = await page.evaluate(`({ images: document.querySelectorAll('.plg-in img').length, links: document.querySelectorAll('.plg-in a').length, buttons: document.querySelectorAll('.plg-in button').length,
    text: document.querySelector('.plg-drawn').textContent, cell: document.querySelector('.plg-in td').textContent, ran: Boolean(window.__pwned) })`);
  assert.deepEqual(seen, { images: 0, links: 0, buttons: 0, text: HOSTILE.text, cell: LINKED.rows[0][0], ran: false });
  await band(page, SHAPES.music);
  await page.evaluate("document.querySelector('.plg-btn').click(), true");
  await band(page, [{ kind: 'buttons', labels: ['Next', 'Stop'] }, { kind: 'text', text: 'and below it' }, { kind: 'buttons', labels: ['Next'] }]);
  await page.evaluate("[...document.querySelectorAll('.plg-btn')].at(-1).click(), true");
  // A button that stays while another of its name goes is then the first of them.
  await band(page, [{ kind: 'buttons', labels: ['Stop'] }, { kind: 'text', text: 'and below it' }, { kind: 'buttons', labels: ['Next'] }]);
  await page.evaluate("[...document.querySelectorAll('.plg-btn')].at(-1).click(), true");
  assert.deepEqual(page.posted.filter((m) => m.type.startsWith('plugin.')).map((m) => [m.type, m.label, m.n, m.sign]), [['prev', 0], ['Next', 1], ['Next', 0]].map((button) => ['plugin.press', ...button, '0123456789abcdef']));
  assert.equal(await page.evaluate("/terminal/i.test(document.getElementById('plugin-panel').outerHTML)"), false);
  await page.close();
});

test('a reader at the end stays at the end, and one who scrolled up is not moved, as the tray comes, changes and goes', { skip }, async () => {
  const page = await open(760);
  const below = "(() => { const s = document.getElementById('tx-scroller'); return Math.round(s.scrollHeight - s.clientHeight - s.scrollTop); })()";
  // Where the first wholly shown item stands: what the reader sees, whatever the list measures above it.
  const place = "(() => { const top = document.getElementById('tx-scroller').getBoundingClientRect().top; const node = [...document.querySelectorAll('.tx-item[data-filled]')].find((n) => n.getBoundingClientRect().top >= top); return [node.dataset.i, Math.round(node.getBoundingClientRect().top)]; })()";
  await band(page, [TABLE]);
  await page.frames();
  assert.ok((await page.evaluate(below)) <= 1);
  await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop -= 400; s.dispatchEvent(new Event('scroll')); return true; })()");
  await page.frames();
  await page.frames();
  const before = await page.evaluate(place);
  for (const blocks of [[TABLE, HOSTILE], [], [TABLE]]) await band(page, blocks);
  assert.deepEqual(await page.evaluate(place), before);
  await page.close();
});
