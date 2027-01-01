'use strict';
// The plugin panel read from a screen: the captured bands of CLI 2.1.357 (test/fixtures/band-2.1.357), the twelve hand-made ones and random ones.
// The rule that holds for all of them: the words shown are the words drawn, in order.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { readScreen } = require('../../src/core/screen-reply');
const { readPanel, understand } = require('../../src/core/plugin-panel');
const { BANDS } = require('../support/plugin-bands');
const f = require('./screen-fixture');

const plain = (text) => text.replace(/\u001b\[[0-9;]*m/g, '');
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
  }[block.kind] || (() => [block.text]);
  return said();
}

/** What only draws: box lines and blocks, the pipes and rules of a table, the run of a progress bar. */
const DRAWING = /^[ \t]*[|+]?[ \t]*:?-{3,}[-:|+ \t]*$|\[[#=>]*[-.·]+\]|\[[#=>]+[-.· ]*\]|\[ {3,}\]|\[ (?=[^\]\s])|(?<=[^[\s]) \](?=\s|$)|[\u2500-\u257F\u2580-\u259F\u25A0\u25A1\u25B0\u25B1|]/g;
const wordsOf = (texts) => texts.flatMap((text) => text.replace(DRAWING, ' ').split(/\s+/)).filter(Boolean);

/** The words shown are the words of the rows: none lost, none added, the same order. */
function assertNothingLost(rows, blocks, label) {
  assert.deepEqual(wordsOf(blocks.flatMap(shownTexts)), wordsOf(rows.map(plain)), label);
  const spaced = blocks.filter((block) => block.kind !== 'drawn').flatMap(shownTexts).filter((text) => /\s{2}/.test(text));
  assert.deepEqual(spaced, [], `${label}: a run of blanks in a proportional font`);
}

async function panelOf(lines, width) {
  const term = await f.terminal(lines, { width, height: Math.max(lines.length, 20) });
  const panel = readPanel(readScreen(term).rows, term);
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

test('no band and a hidden one are null; a screen without the input box tells nothing', async () => {
  assert.equal(await panelOf(screen([]), WIDTH), null);
  assert.equal(await panelOf(screen(['just a line']), WIDTH), null);
  assert.equal(await panelOf(screen([head('plugin panel hidden (press x to show)')]), WIDTH), null);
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
  assert.deepEqual(kinds(['a | b | c | d', '--- | --- | --- | ---', '1 | done | 1.5 GB | +12', '2-4 | failed | ~5m/6m | 13:05']), ['index', 'state', 'measure', 'measure']);
});

test('the row under a rule of its own sums up the rows; so does a last row with no number where the others have one', () => {
  const [ruled] = understand(asLines(['name | done', '--- | ---', 'a | 1', 'b | 2', '--- | ---', 'both | 100%']));
  assert.deepEqual([ruled.rows.length, ruled.summary.cells, ruled.summary.percent], [2, ['both', '100%'], 100]);
  const [unnumbered] = understand(asLines(['# | step', '--- | ---', '1 | a', '2 | b', '  | 50% of 80%']));
  assert.deepEqual([unnumbered.rows.length, unnumbered.summary.percent, unnumbered.summary.counts], [2, undefined, []]);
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
