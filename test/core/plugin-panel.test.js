'use strict';
// The plugin panel read from a screen: the captured bands of CLI 2.1.357 (test/fixtures/band-2.1.357), the twelve hand-made ones and random ones.
// The rule that holds for all of them: the words shown are the words drawn, in order.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { readScreen } = require('../../src/core/screen-reply');
const { panelReader, buttonAt, understand: understandBand } = require('../../src/core/plugin-panel');
const { BANDS, wordsOf } = require('../support/plugin-bands');
const f = require('./screen-fixture');

const plain = (text) => text.replace(/\u001b\[[0-9;]*m/g, '');
// The time budget is tested by itself: a slow machine must not turn a band of another test into one drawn block.
const understand = (lines) => understandBand(lines, { budgetMs: Infinity });
const asLines = (rows) => rows.map((row) => ({ text: plain(row), ansi: row, bold: /^\u001b\[1m[^\u001b]*\u001b\[22m$/.test(row) }));

const glyphOf = (cell) => (typeof cell === 'string' ? cell : cell.glyph);

/** Every string a block shows, in the order it shows them. */
function shownTexts(block) {
  const said = {
    table: () => [...(block.head || []), ...block.rows.flat(), ...(block.summary ? block.summary.cells : [])].map(glyphOf),
    buttons: () => block.labels,
    bar: () => [block.before, block.after],
    list: () => block.items.map((item) => item.text),
    pairs: () => block.items.flatMap((item) => [item.key, item.value]),
    drawn: () => plain(block.text).split('\n'),
  }[block.kind] || (() => (block.label ? [block.label, block.text] : [block.text]));
  return said();
}

/** The words shown are the words of the rows: none lost, none added, the same order. */
function assertNothingLost(rows, blocks, label) {
  assert.deepEqual(wordsOf(blocks.flatMap(shownTexts)), wordsOf(rows.map(plain)), label);
  const spaced = blocks.filter((block) => block.kind !== 'drawn').flatMap(shownTexts).filter((text) => /\s{2}/.test(text));
  assert.deepEqual(spaced, [], `${label}: a run of blanks in a proportional font`);
}

async function panelOf(lines, width) {
  const term = await f.terminal(lines, { width, height: Math.max(lines.length, 20) });
  const panel = panelReader({ read: understand })(readScreen(term).rows, term);
  term.dispose();
  return panel;
}

const sample = (name) => fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'band-2.1.357', `${name}.txt`), 'utf8').replace(/\n$/, '').split('\n');
const WIDTH = 80;
const head = (text, width = WIDTH) => `${text}${' '.repeat(width - text.length - 3)}[-]`;
const screen = (band, width = WIDTH) => [f.said('The sea is wide.'), '', f.status(), '', ...band, ...f.box(width)];

for (const [name, rows, kinds] of BANDS) {
  test(`${name}: ${kinds.join(', ')}`, () => {
    const blocks = understand(asLines(rows));
    assert.deepEqual(blocks.map((block) => block.kind), kinds, JSON.stringify(blocks));
    assertNothingLost(rows, blocks, name);
  });
}

test('the captured bands: a list, the CLI\'s warning under it left out; a table, the CLI\'s notice under it left out; the totals are the one line', async () => {
  const list = await panelOf(sample('band-120'), 120);
  assert.deepEqual(list.blocks.map((block) => block.kind), ['drawn', 'table']);
  assert.deepEqual(list.blocks[1].columns.map((column) => column.kind), ['state', 'text', 'measure', 'measure']);
  assert.deepEqual([list.blocks[1].rows[0], list.blocks[1].rows[1]], [[{ state: 'done', glyph: '✅' }, 'Read the config', '', ''], [{ state: 'running', glyph: '🔄' }, 'Write the parser', '~6m', '12:55']]);
  assert.doesNotMatch(JSON.stringify(list.blocks), /connectors/);
  assert.equal(list.brief.text, '⏳ Review, Release (2) ~7m 13:05');
  for (const name of ['table-110', 'table-working-110']) {
    const panel = await panelOf(sample(name), 110);
    assert.deepEqual(panel.blocks.map((block) => block.kind), ['table'], name);
    const [table] = panel.blocks;
    assert.deepEqual([table.head, table.rows.length], [['#', 'Langkah', 'Sisa', 'Selesai', 'Status'], 5]);
    assert.deepEqual(table.columns, [{ kind: 'index', align: 'end' }, { kind: 'text', align: 'start' }, { kind: 'measure', align: 'end' }, { kind: 'measure', align: 'end' }, { kind: 'state', align: 'center' }]);
    assert.deepEqual([table.rows[0][4], table.rows[3][4]], [{ state: 'done', glyph: '✅' }, { state: 'waiting', glyph: '⏳' }]);
    assert.deepEqual([table.summary.percent, table.summary.counts], [16, [{ state: 'done', glyph: '✅', count: 1 }, { state: 'running', glyph: '🔄', count: 2 }, { state: 'waiting', glyph: '⏳', count: 3 }]]);
    assert.deepEqual(panel.brief, { percent: 16, counts: table.summary.counts, text: '✅ 1 · 🔄 2 · ⏳ 3 · 16% · ~15m/16m · 13:05 · 🔄' });
    assert.deepEqual([table.summary.rest, table.summary.mark], [['~15m/16m', '13:05'], { state: 'running', glyph: '🔄' }]);
    assert.doesNotMatch(JSON.stringify(panel.blocks), /tmux/);
  }
});

test('no band is null; a screen without the input box tells nothing', async () => {
  assert.equal(await panelOf(screen([]), WIDTH), null);
  assert.equal(await panelOf(screen(['just a line']), WIDTH), null);
  assert.equal(await panelOf(sample('dialog-model-120'), 120), undefined);
});

test('a plugin row that looks like a warning or a notice stays: only the CLI\'s own known lines are left out', async () => {
  const panel = await panelOf(screen([head('build'), '  ⚠ 3 tests failed']), WIDTH);
  assert.match(panel.blocks[0].text, /3 tests failed/);
});

test('a block of no known shape keeps its colours, its weights and its columns', async () => {
  const panel = await panelOf(screen([head('art'), `  ${f.fg([215, 119, 87], '/\\_/\\')}   \u001b[1m(o.o)\u001b[22m`]), WIDTH);
  assert.equal(panel.blocks[0].kind, 'drawn');
  assert.match(panel.blocks[0].text, /\u001b\[0;38;2;215;119;87m\/\\_\/\\/);
  assert.match(panel.blocks[0].text, /\u001b\[0;1m\(o\.o\)/);
});

test('words that look like a reply, a prompt or markup are the panel\'s own words, taken as they are', async () => {
  const words = ['● Not a reply', '❯ not a prompt', '<img src=x onerror=alert(1)> **not bold**'];
  const panel = await panelOf(screen([head('a mod'), ...words]), WIDTH);
  assert.equal(panel.blocks.map((block) => plain(block.text)).join('\n'), ['a mod', ...words].join('\n'));
});

test('a check list in columns is a table without lines, its indent kept; columns that do not agree stay as drawn', () => {
  const [grid] = understand(asLines(['✓ lint      12s', '  ✗ unit    1m 04s', '✅ page     2m']));
  assert.deepEqual([grid.kind, grid.head, grid.levels], ['table', null, [0, 1, 0]]);
  assert.deepEqual(grid.columns.map((column) => column.kind), ['state', 'text', 'measure']);
  assert.deepEqual(grid.rows.map((row) => [row[0].state, row[1], row[2]]), [['done', 'lint', '12s'], ['failed', 'unit', '1m 04s'], ['done', 'page', '2m']]);
  const ragged = understand(asLines(['- a        1', '- bb            2']));
  assert.deepEqual(ragged.map((block) => block.kind), ['drawn']);
  assert.deepEqual(understand(asLines(['key: two  values'])).map((block) => block.kind), ['drawn']);
});

test('a column is what its cells say it is, never what its head says', () => {
  const kinds = (rows) => understand(asLines(rows))[0].columns.map((column) => column.kind);
  assert.deepEqual(kinds(['State | # | Time', '--- | --- | ---', 'write the guide | soon | 5 files', 'read | 2 | now']), ['text', 'text', 'text']);
  assert.deepEqual(kinds(['a | b | c | d | e', '--- | --- | --- | --- | ---', '1 | done | one | 1.5 GB | +12', '2-4 | failed | two | ~5m/6m | 13:05']), ['index', 'state', 'text', 'measure', 'measure']);
});

test('the row under a rule of its own sums up the rows; so does a last row with no number where the others have one', () => {
  const [ruled] = understand(asLines(['name | done', '--- | ---', 'a | 1', 'b | 2', '--- | ---', 'both | 100%']));
  assert.deepEqual([ruled.rows.length, ruled.summary.cells, ruled.summary.percent], [2, ['both', '100%'], 100]);
  const [unnumbered] = understand(asLines(['# | step', '--- | ---', '1 | a', '2 | b', '  | 50% of 80%']));
  // With no count and no single share it is no summary: it stays in its place, under its columns.
  assert.deepEqual([unnumbered.rows.length, unnumbered.summary, unnumbered.rows[2]], [3, null, ['', '50% of 80%']]);
});

test('drawn buttons are their labels; a checkbox is not one', () => {
  assert.deepEqual(understand(asLines(['[ prev ]  [ pause ]  [ next ]']))[0], { kind: 'buttons', labels: ['prev', 'pause', 'next'] });
  assert.deepEqual(understand(asLines(['1: Open  2: Close']))[0], { kind: 'buttons', labels: ['1: Open', '2: Close'] });
  assert.deepEqual(understand(asLines(['[ ] one', '[x] two']))[0].rows.map((row) => row[0].state), ['waiting', 'done']);
});

test('more rows than the CLI gave its band are said as it says it', () => {
  const blocks = understand(asLines(['job one', '… 12 more']));
  assert.deepEqual(blocks.at(-1), { kind: 'more', text: '… 12 more' });
});

test('a table that does not add up is shown as drawn', () => {
  for (const rows of [['┌───┬───┐', '│ a │ b │', '│ c │', '└───┴───┘'], ['a | b', '--- | ---', 'c | d | e']]) {
    const blocks = understand(asLines(rows));
    assert.deepEqual(blocks.map((block) => block.kind), ['drawn'], JSON.stringify(blocks));
    assertNothingLost(rows, blocks, rows[0]);
  }
});

const PIECES = Object.freeze([
  () => ['┌──────┬──────┐', '│ name │ done │', '├──────┼──────┤', '│ a b  │ 3    │', '└──────┴──────┘'],
  () => ['name | done', '--- | ---', 'x | -5', '| y z | 6 |'],
  (n) => [`step ${n} ████████░░░░ ${n % 101}%`],
  () => ['[###-------] loading files'],
  () => ['████ a drawing ████'],
  (n) => [`☑ item ${n}`, '☐ item two   with gap', '  ✗ nested'],
  () => ['1. first', '2. second'],
  () => ['alpha   beta   gamma', 'one     two    three', 'four    five   six'],
  (n) => [`key: value ${n}`, 'other key:  two  values'],
  () => ['Heading', '─────────'],
  () => [BOLD_ROW('Bold heading')],
  () => ['Plain words of a sentence that a plugin writes.'],
  () => ['  /\\_/\\  ( o.o )', '  > ^ <'],
  () => ['[ Run ]  [ Stop ]', '1: Open  2: Close'],
  () => ['│ a lonely bar', '---', '|', '││││'],
  () => ['', '日本語の行 テキスト', 'مرحبا'],
  () => ['│ a │ b │', '│ c │ d │ e │'],
  (n) => [`… ${n} more`],
  (n) => [`✓ a    ${n}s`, '✗ bb   1m 04s'],
  () => ['- x    y   z', '- longer name     2'],
]);
function BOLD_ROW(text) {
  return `\u001b[1m${text}\u001b[22m`;
}

/** A small seeded generator (mulberry32): the same seeds give the same bands on every machine. */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The same rows cut and mixed, so that shapes meet in ways nobody planned. */
function randomBand(seed) {
  const next = random(seed);
  const rows = Array.from({ length: 1 + Math.floor(next() * 6) }, () => PIECES[Math.floor(next() * PIECES.length)](Math.floor(next() * 200))).flat();
  return rows.filter(() => next() > 0.08);
}

test('600 random bands: no word is lost, added or moved', () => {
  for (let seed = 1; seed <= 600; seed += 1) {
    const rows = randomBand(seed);
    assertNothingLost(rows, understand(asLines(rows)), `seed ${seed}: ${JSON.stringify(rows)}`);
  }
});

test('the time grows with the rows, not with their square', () => {
  const traps = ['┌──────┬──────┐', '│ a │ b │', '[########----] x', 'a   b   c', '- item', 'key: value', '---'];
  const band = (rows) => asLines(Array.from({ length: rows }, (_, i) => traps[i % traps.length]));
  const time = (lines) => {
    const from = process.hrtime.bigint();
    for (let i = 0; i < 5; i += 1) understand(lines);
    return Number(process.hrtime.bigint() - from) / 1e6;
  };
  time(band(2000));
  const [small, large] = [time(band(4000)), time(band(32000))];
  assert.ok(large < small * 24 + 50, `${small} ms for 4000 rows, ${large} ms for 32000`);
});

/** Bands made to make a pattern that backtracks take seconds: cells that are almost measures, rules and marks that are almost whole. */
const HOSTILE_BANDS = {
  'cells almost measures': Array.from({ length: 15 }, () => {
    const cell = '1 -'.repeat(13).slice(0, 38) + 'x';
    const row = `│ ${[cell, cell, cell, cell].join(' │ ')} │`;
    return ['├───┼───┼───┼───┤', row, row, row];
  }).flat(),
  'a box rule that is none': Array.from({ length: 60 }, () => `${'─ '.repeat(100)}${'──'.repeat(50)}x`),
  'a dash rule that is none': Array.from({ length: 60 }, () => `${' '.repeat(150)}---${' '.repeat(150)}x`),
  'a mark and a notice that are none': Array.from({ length: 60 }, () => `${' '.repeat(300)}[- ⚠ x`),
};

for (const [name, rows] of Object.entries(HOSTILE_BANDS)) {
  test(`no pattern backtracks on ${name}`, () => {
    const from = process.hrtime.bigint();
    understand(asLines(rows));
    const ms = Number(process.hrtime.bigint() - from) / 1e6;
    assert.ok(ms < 500, `${ms} ms`);
  });
}

test('a band that is not understood in time changes nothing and is tried again; after three times in a row it is shown as drawn, whole', async () => {
  let slow = false;
  let reads = 0;
  let clock = 0;
  const read = panelReader({ read: (lines) => { reads += 1; return understandBand(lines, { now: () => (clock += slow ? 15 : 0), budgetMs: 20 }); } });
  const on = async (...rows) => { const term = await f.terminal(screen([head('a mod'), ...rows]), { width: WIDTH, height: 20 }); return () => read(readScreen(term).rows, term); };
  const [one, two] = [await on('Title: one', 'Artist: me'), await on('Title: two', 'Artist: me')];
  slow = true;
  assert.equal(one(), undefined, 'nothing is known yet');
  slow = false;
  const first = one();
  slow = true;
  assert.deepEqual([two(), two()], [first, first]);
  const drawn = two();
  assert.deepEqual(drawn.blocks.map((block) => block.kind), ['drawn']);
  assert.match(drawn.blocks[0].text, /a mod[^]*Title: two/);
  const before = reads;
  assert.equal(two(), drawn);
  assert.equal(reads, before);
  assert.equal(understandBand(asLines(BANDS.find(([name]) => name === 'music-player')[1]), { now: () => (clock += 15), budgetMs: 20 }), undefined);
});

test('a band whose rows are the ones of last time is not understood again', async () => {
  let calls = 0;
  const read = panelReader({ read: (lines) => { calls += 1; return understand(lines); } });
  const first = await f.terminal(screen([head('a mod'), 'Title: one']), { width: WIDTH, height: 20 });
  const other = await f.terminal(screen([head('a mod'), 'Title: two']), { width: WIDTH, height: 20 });
  const panel = read(readScreen(first).rows, first);
  assert.equal(read(readScreen(first).rows, first), panel);
  assert.equal(calls, 1);
  assert.notEqual(read(readScreen(other).rows, other), panel);
  assert.equal(calls, 2);
  first.dispose();
  other.dispose();
});

test('outside what is drawn as drawn, a character that hides or reorders is shown as its code; right-to-left words stay', () => {
  const blocks = understand(asLines(['Title: a\u202eb\u200bc', 'File: שלום']));
  assert.deepEqual(blocks[0].items, [{ key: 'Title:', value: 'a<U+202E>b<U+200B>c' }, { key: 'File:', value: 'שלום' }]);
});

const kindsIn = (rows) => understand(asLines(rows)).map((block) => block.kind);

test('numbers are hidden only as row numbers: they run on from 0 or 1 and words stand beside them', () => {
  const [ports] = understand(asLines(['port | up', '--- | ---', '3000 | \u2713', '8080 | \u2717']));
  assert.deepEqual([ports.columns.map((column) => column.kind), ports.rows.map((row) => row[0])], [['measure', 'state'], ['3000', '8080']]);
  const first = (cells) => understand(asLines(['n | name | up', '--- | --- | ---', ...cells.map((cell) => `${cell} | a | ok`)]))[0].columns[0].kind;
  assert.deepEqual([['1', '2', '3'], ['0', '1'], ['1-2', '3', '4-7', '8']].map(first), ['index', 'index', 'index']);
  assert.deepEqual([['2', '3'], ['1', '3'], ['1', '1'], ['404']].map(first), ['measure', 'measure', 'measure', 'measure']);
  assert.equal(understand(asLines(['n | up', '--- | ---', '1 | ok', '2 | ok']))[0].columns[0].kind, 'measure', 'no words beside them');
});

test('what colour or style alone says stays as drawn', () => {
  for (const rows of [['api   \u25cf', 'db    \u25cf', 'web   \u25cf'], ['name | up', '--- | ---', 'api | \u25cf', 'db | \u25cb'], ['\u25cf api   ready', '\u25cb db    ready'], ['api: \u25cf'], ['services \u25a0 \u25aa']]) {
    assert.deepEqual(kindsIn(rows), ['drawn'], rows[0]);
  }
  for (const code of ['7', '9', '1;9']) assert.deepEqual(kindsIn([`Title: \u001b[0;${code}mdone\u001b[0m`]), ['drawn'], code);
  assert.deepEqual(kindsIn(['Title: \u001b[0;38;5;9mred\u001b[0m and \u001b[0;38;2;7;9;7mdark\u001b[0m']), ['pairs'], 'a colour is no style');
});

test('the drawn bar decides what it shows; a figure sharpens it only when it is the one share and agrees within a cell', () => {
  const value = (row) => understand(asLines([row]))[0].value;
  assert.equal(value('[#####-----] 5.1/10 GB (+2%)'), 0.5);
  assert.equal(value('[##########------------] 45%'), 0.45);
  assert.equal(value('\u2593\u2593\u2593\u2593\u2591\u2591\u2591\u2591'), 0.5);
  assert.equal(value('[#####-----] 48% of 60%'), 0.5);
  for (const row of ['\u2588\u2588\u2588\u2588\u2588\u2588 45%', '\u2588\u2588\u2588\u2592\u2592\u2591\u2591\u2591 40%']) assert.deepEqual(kindsIn([row]), ['drawn'], row);
  const total = (cell) => understand(asLines(['name | done', '--- | ---', 'a | 1', 'b | 2', '--- | ---', `\u2705 1 | ${cell}`]))[0].summary;
  assert.deepEqual([total('[####----] 50%').percent, total('[####----] 50%').rest], [50, []]);
  assert.deepEqual([total('[#####-----] 5.1/10 GB (+2%)').percent, total('[#####-----] 5.1/10 GB (+2%)').rest], [undefined, ['[#####-----] 5.1/10 GB (+2%)']]);
  assert.deepEqual([total('[######--] 10%').percent, total('[######--] 10%').rest], [undefined, ['[######--] 10%']]);
});

test('a summary loses none of its cells: marks of nothing and arrows stay', () => {
  const [table] = understand(asLines(['name | was | now', '--- | --- | ---', 'a | 1 | 2', 'b | 3 | 4', '--- | --- | ---', '\u2705 2 \u00b7 - | ... | =>']));
  assert.deepEqual([table.summary.counts.length, table.summary.rest], [1, ['-', '...', '=>']]);
  const [plain] = understand(asLines(['name | was | now', '--- | --- | ---', 'a | 1 | 2', 'b | 3 | 4', '--- | --- | ---', 'total | - | ... =>']));
  assert.deepEqual([plain.summary, plain.rows.at(-1)], [null, ['total', '-', '... =>']]);
});

test('a numbered line alone is words; numbered buttons are two or more, on one row or running on', () => {
  assert.deepEqual(kindsIn(['1: some error']), ['text']);
  assert.deepEqual(understand(asLines(['1: Open', '2: Close'])), [{ kind: 'buttons', labels: ['1: Open', '2: Close'] }]);
  assert.deepEqual(kindsIn(['2: some error', '7: another one']), ['text', 'text']);
});

test('a row that may be data is never taken for the names of columns, and lines that fill every column are rows of their own', () => {
  const [services] = understand(asLines(['API   UP', 'DB    OK', 'WEB   OK']));
  assert.deepEqual([services.head, services.rows.length], [null, 3]);
  const [stated] = understand(asLines(['API   OK', 'db    ok', 'web   ok']));
  assert.deepEqual([stated.head, stated.rows.length], [null, 3]);
  assert.deepEqual(kindsIn(['a | b', '--- | ---', '1 | x', '2 | y', '--- | ---', '3 | z', '4 | w']), ['drawn']);
  const [wrap] = understand(asLines(['a | b', '--- | ---', 'one | long', '| words', '--- | ---', 'two | short', '--- | ---', 'three | s']));
  assert.deepEqual(wrap.rows[0], ['one', 'long words']);
});

test('a panel the CLI hides is told as such, with whether the row names the keys Familiar presses; only the CLI\'s own row does', async () => {
  const shown = async (...rows) => { const panel = await panelOf(screen(rows), WIDTH); return panel && panel.shut ? { blocks: panel.blocks, shut: panel.shut } : panel; };
  const row = '▸ plugin panel hidden · ctrl+x ctrl+a or click to show';
  const hidden = { blocks: [], shut: 'keys' };
  assert.deepEqual(await shown(f.fg(f.GREY, row)), hidden);
  assert.deepEqual(await shown(f.fg(f.GREY, row), '  ⚠ claude.ai connectors are disabled'), hidden);
  const notice = '1% until auto-compact · ✘ Auto-update failed · Run claude doctor';
  assert.deepEqual(await shown(f.fg(f.GREY, row), notice.padStart(WIDTH - 1)), hidden);
  for (const edge of ['◐ medium · /effort', 'ctrl+y to paste deleted text', 'any other notice of the CLI']) assert.deepEqual(await shown(f.fg(f.GREY, row), f.fg(f.GREY, edge.padStart(WIDTH - 1))), hidden, edge);
  for (const other of ['▸ plugin panel hidden', row.replace('ctrl+a', 'ctrl+k'), row.replace('ctrl+x ctrl+a', 'ctrl+c')]) assert.deepEqual(await shown(f.fg(f.GREY, other)), { blocks: [], shut: 'other' }, other);
  for (const other of [row, `  ${f.fg(f.GREY, row)}`, f.fg(f.GREY, `${row} <b>now</b>`), f.fg(f.GREY, 'plugin panel hidden')]) assert.equal(await shown(other), null, other);
  const said = async (...rows) => (await shown(...rows)).blocks.map((block) => block.text);
  assert.deepEqual(await said(head('a mod'), 'its row', 'Checking for updates… ✘ Auto-update failed'.padStart(WIDTH - 1)), await said(head('a mod'), 'its row'));
  for (const edge of ['◐ medium · /effort', 'ctrl+y to paste deleted text']) assert.deepEqual(await said(head('a mod'), 'its row', edge.padStart(WIDTH - 1)), await said(head('a mod'), 'its row'), edge);
  assert.match((await said(head('a mod'), '  1% until auto-compact, says the mod')).join(), /says the mod/, 'a row of the plugin that does not end at the edge stays');
  assert.match((await said(head('log'), 'the plugin panel hidden by a rule')).join(), /hidden by a rule/);
});

const LABELLED = '\u001b[0;7m a mod \u001b[0m';
const BOXED = ['┌───┬──────┬────┐', '│ # │ step │ st │', '├───┼──────┼────┤', '│ 1 │ read │ ✅ │', '└───┴──────┴────┘'];

test('a line after a label keeps the label as its tag, its wrapped rows are one line, and the edge of the table under it is the table\'s', () => {
  const blocks = understandBand(asLines([`${LABELLED} Now reading the answers of the test on the`, 'emulator.', ...BOXED]), { budgetMs: Infinity, width: 50 });
  assert.deepEqual(blocks.map((block) => block.kind), ['text', 'table'], JSON.stringify(blocks));
  assert.deepEqual(blocks[0], { kind: 'text', label: 'a mod', text: 'Now reading the answers of the test on the emulator.' });
  assert.deepEqual([blocks[1].head, blocks[1].rows.length], [['#', 'step', 'st'], 1]);
});

test('a label says nothing more than its words: another style after it, or a label alone, stays as drawn', () => {
  for (const row of [`${LABELLED} was \u001b[0;9mstruck\u001b[0m out`, `${LABELLED}`, `${LABELLED} \u001b[0;7mon\u001b[0m and off`, `Now ${LABELLED} reading it`]) assert.deepEqual(kindsIn([row]), ['drawn'], row);
});

test('a row goes on in the next one only where the next word had no room', () => {
  const texts = (rows, width) => understandBand(asLines(rows), { budgetMs: Infinity, width }).map((block) => block.text);
  assert.deepEqual(texts(['one two three', 'four five'], 16), ['one two three four five']);
  assert.deepEqual(texts(['one two three', 'four five'], 18), ['one two three', 'four five']);
  assert.deepEqual(texts(['one two three', 'four five']), ['one two three', 'four five']);
});

test('words over a plain rule are a heading, and the edge of a table is never taken from it', () => {
  assert.deepEqual(kindsIn(['Deploy', '──────', 'all is well']), ['heading', 'text']);
  const [name, table] = understand(asLines(['The steps', ...BOXED]));
  assert.deepEqual([name, table.kind, table.rows.length], [{ kind: 'heading', text: 'The steps' }, 'table', 1]);
});

test('a table of nothing but its total is the line that sums it up', () => {
  const [table, ...rest] = understand(asLines(['┌──┬──────┬──────┬────┐', '│  │ ✅ 16 · 🔄 2 · 88% │ ~0s/3h 41m │ 17:14 │ 🔄 │', '└──┴──────┴──────┴────┘']));
  assert.deepEqual([rest, table.rows, table.summary.percent, table.summary.counts.length, table.summary.mark.state], [[], [], 88, 2, 'running']);
  const [plainRow] = understand(asLines(['┌──┬──────┬──────┐', '│  │ one │ two │', '└──┴──────┴──────┘']));
  assert.deepEqual([plainRow.rows.length, plainRow.summary], [1, null]);
});

/** The character in the cell `{ col, row }` of a screen, and the cell, for the button `label`, `n` of the band `rows`. */
async function buttonOn(rows, label, n, { mouse = true, working = '', footer = '' } = {}) {
  const lines = [f.said('The sea is wide.'), '', working || f.status('Worked for 3s'), '', head('a mod'), ...rows, ...f.box(WIDTH), footer];
  const term = await f.terminal(lines, { width: WIDTH, height: 24 });
  if (mouse) await new Promise((resolve) => term.write('\u001b[?1003h\u001b[?1006h', resolve));
  const at = buttonAt(readScreen(term).rows, term, label, n);
  const text = at && term.buffer.active.getLine(term.buffer.active.baseY + at.row - 1).translateToString(true);
  term.dispose();
  return at && { col: at.col, text };
}

test('a drawn button is found again on the screen: by its name and place, after emoji, and only where the CLI takes clicks', async () => {
  const rows = ['· Indexing… of the plugin itself', '[ Prev ]  [ Next ]', 'Title: one', '漢字 and words', '[ Next ]'];
  assert.deepEqual(await buttonOn(rows, 'Next', 0), { col: 15, text: '[ Prev ]  [ Next ]' });
  assert.deepEqual(await buttonOn(rows, 'Next', 1), { col: 5, text: '[ Next ]' });
  assert.equal(await buttonOn(rows, 'Next', 2), undefined);
  assert.equal(await buttonOn(rows, 'Stop', 0), undefined);
  assert.equal(await buttonOn(rows, 'Next', 0, { mouse: false }), null);
  for (const turn of [{ working: f.status() }, { working: f.status('Sketching…') }, { footer: '  bypass permissions on · esc to interrupt · ↓ to manage' }]) assert.equal(await buttonOn(rows, 'Next', 0, turn), null, JSON.stringify(turn));
  assert.equal((await buttonOn(['🔄 now playing', '[ Prev ]'], 'Prev', 0)).col, 5);
  assert.deepEqual(await buttonOn(['1: some error', 'Title: one', '[ 漢 ]  [ Next ]'], 'Next', 0), { col: 13, text: '[ 漢 ]  [ Next ]' });
  assert.deepEqual((await buttonOn(['1: Open', '2: Close'], '2: Close', 0)).text, '2: Close');
  assert.equal(await buttonOn(['1: some error'], '1: some error', 0), undefined, 'a line that is no button');
  assert.deepEqual(await buttonOn(['[ \u001b[0;9mYes\u001b[0m ]', 'Delete it all', '[ Yes ]  [ No ]'], 'Yes', 0), { col: 4, text: '[ Yes ]  [ No ]' }, 'one that is shown as drawn is no button of the panel');
});

test('a first row full of emoji still ends at the edge', async () => {
  const words = '✅ ✅ ✅ ✅ ✅ ✅ ✅ ✅ steps';
  const panel = await panelOf(screen([`${words}${' '.repeat(WIDTH - 29 - 3)}[-]`, 'Title: one']), WIDTH);
  assert.equal(panel && panel.blocks.length > 0, true, JSON.stringify(panel));
});

test('the sign of a panel is the same while it says the same: only a spinner, a clock and a progress bar run on, never another question or choice', async () => {
  const sign = async (...rows) => (await panelOf(screen([head('a mod'), ...rows]), WIDTH)).sign;
  const same = [
    [['Deploy to staging?', '[####----] 50% 0:12', '[ Yes ]'], ['Deploy to staging?', '[######--] 75% 0:13', '[ Yes ]']],
    [['Focus ████████░░░░ 3m 20s', '[ Stop ]'], ['Focus █████████░░░ 2m 59s', '[ Stop ]']],
    [['⠋ Playing 1:05', '[ Stop ]'], ['⠙ Playing 1:06', '[ Stop ]']],
  ];
  const other = [
    ['Deploy to staging?', 'Delete the production database?'], ['Merge request 12?', 'Merge request 13?'], ['Delete 1 file and 23 rows?', 'Delete 12 files and 3 rows?'],
    ['Move by 5?', 'Move by -5?'], ['Roll out to 5%?', 'Roll out to 100%?'], ['Roll out to 5%', 'Roll out to 100%'], ['Logs older than 90d', 'Logs older than 1d'],
    ['Restart at 17:05?', 'Restart at 03:05?'], ['● staging  ○ production', '○ staging  ● production'], ['■ all', '□ all'],
  ];
  for (const [one, two] of same) assert.equal(await sign(...one), await sign(...two), one.join());
  for (const [one, two] of other) assert.notEqual(await sign(one, '[ Yes ]'), await sign(two, '[ Yes ]'), one);
  assert.notEqual(await sign('Go on?', '[ Yes ]  [ No ]'), await sign('Go on?', '[ No ]  [ Yes ]'));
  assert.match(await sign('Go on?', '[ Yes ]'), /^[0-9a-f]{16}$/);
});

test('the button is a ring of the one share there is', async () => {
  const brief = async (rows) => (await panelOf(screen([head('a mod'), ...rows]), WIDTH)).brief.percent;
  assert.equal(await brief(['[#####-----] disk']), 50);
  assert.equal(await brief(['[#####-----] disk', 'and then', '[##--------] memory']), undefined);
});

test('emoji joined into one stay one; a joiner anywhere else is shown as its code', () => {
  const value = (text) => understand(asLines([`Title: ${text}`]))[0].items[0].value;
  for (const joined of ['\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', '\u{1F469}\u{1F3FD}\u200D\u{1F4BB}', '\u{1F3F3}\uFE0F\u200D\u{1F308}']) assert.equal(value(joined), joined);
  assert.equal(value('a\u200Db \u{1F468}\u200Dx y\u200D\u{1F468}'), 'a<U+200D>b \u{1F468}<U+200D>x y<U+200D>\u{1F468}');
  assert.equal(value('\u{1F468}\u200D\u200D\u{1F469}'), '\u{1F468}<U+200D><U+200D>\u{1F469}');
});

test('bullets that differ in colour stay as drawn; bullets of one colour are a list', () => {
  const coloured = (code, text) => `\u001b[0;${code}m\u2022\u001b[0m ${text}`;
  assert.deepEqual(kindsIn([coloured('32', 'api'), coloured('31', 'db')]), ['drawn']);
  assert.deepEqual(kindsIn([coloured('38;5;2', 'api'), '\u2022 db']), ['drawn']);
  assert.deepEqual(kindsIn([coloured('32', 'api'), coloured('1;32', 'db')]), ['list']);
  assert.deepEqual(kindsIn(['- api', '- \u001b[0;31mdb is down\u001b[0m']), ['list']);
  assert.deepEqual(kindsIn([`api    ${coloured('32', '')}`, `db     ${coloured('31', '')}`, `web    ${coloured('31', '')}`]), ['drawn']);
});
