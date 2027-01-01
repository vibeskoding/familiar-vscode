'use strict';
// A mod's band above the input box (claude-crew's progress band on CLI 2.1.357, captured 2027-01-01; the samples hold no personal data):
// no reader takes it for the conversation, and it hides nothing the readers are after.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { readScreen, parseReply, parseStatus, inputBoxTop, aboveBand, MAX_BAND_ROWS } = require('../../src/core/screen-reply');
const { modeOfRows } = require('../../src/core/mode-screen');
const { boxText } = require('../../src/core/prompt-box');
const { readRewound } = require('../../src/core/rewound');
const { effortOnScreen } = require('../../src/core/input-probe');
const { closableScreen } = require('../../src/core/cli-screens');
const { readPanel } = require('../../src/core/plugin-panel');
const { wordsOf } = require('../support/plugin-bands');
const f = require('./screen-fixture');

/** `{ lines, width }` of a captured screen. */
function sample(name) {
  const lines = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'band-2.1.357', `${name}.txt`), 'utf8').replace(/\n$/, '').split('\n');
  return { lines, width: Number((/-(\d+)$/.exec(name) || [])[1]) || 120 };
}

/** The rows the readers get for `lines` drawn on a terminal `width` wide. */
async function rowsOf(lines, width) {
  const term = await f.terminal(lines, { width, height: Math.max(lines.length, 20) });
  const { rows } = readScreen(term);
  term.dispose();
  return rows;
}

const isRule = (line) => /^─{20,}/.test(line);

/** What the plugin panel of a sample shows, block by block, and the words of it. */
async function panelOf(name) {
  const { lines, width } = sample(name);
  const term = await f.terminal(lines, { width, height: Math.max(lines.length, 20) });
  const panel = readPanel(readScreen(term).rows, term);
  term.dispose();
  const said = (block) => {
    if (block.kind === 'drawn') return block.text.replace(/\u001b\[[0-9;]*m/g, '').split('\n');
    if (block.kind !== 'table') return [block.text];
    return [...(block.head || []), ...block.rows.flat(), ...(block.summary ? block.summary.cells : [])].map((cell) => (typeof cell === 'string' ? cell : cell.glyph));
  };
  return { kinds: panel.blocks.map((block) => block.kind), words: wordsOf(panel.blocks.flatMap(said)) };
}

/** The words of a sample's band as the screen has them, the CLI's mark and its own line under the band left out. */
function bandWords(name) {
  const own = /⚠ claude\.ai|tmux focus-events|\/effort/;
  return wordsOf(parts(name).band.filter((line) => !own.test(line)).map((line) => line.replace(/\[-\]$/, '')));
}

// The same progress band in its two views at three sizes of the terminal (columns x rows): 83x81, 60x40 and 40x30.
const SIZES = [
  ['band-83', ['drawn']], ['band-60', ['drawn']], ['band-40', ['drawn', 'table']],
  ['table-83', ['table']], ['table-60', ['drawn', 'more']], ['table-40', ['drawn', 'table']],
];

/** The band of a sample and what stands under it: the rows from its first one to the upper rule, then the box and the lines below it. */
function parts(name) {
  const { lines, width } = sample(name);
  const top = lines.findIndex((line) => line.endsWith('[-]'));
  const rule = lines.findIndex((line, i) => i > top && isRule(line));
  return { width, band: lines.slice(top, rule), foot: lines.slice(rule) };
}

const LEVEL = '  ⎿  Set effort level to high (this session only)';
const REPLY = [f.said('The sea is wide and deep.'), f.more('It keeps the light until evening.')];
const TEXT = 'The sea is wide and deep.\nIt keeps the light until evening.';
const SPINNER = [f.status('Billowing… (4s · ↓ 285 tokens · thinking)'), f.tool('Tip: esc twice to rewind the code')];
const PLACES = [['directly under it, with no spinner', []], ['under it after a blank row', ['']], ['under its spinner and tip', ['', ...SPINNER]]];
const BANDS = [['band-120', 'bypassPermissions', null], ['table-110', 'bypassPermissions', null], ['table-working-110', 'plan', '285'],
  ...SIZES.map(([name]) => [name, 'bypassPermissions', null])];

for (const [name, kinds] of SIZES) {
  test(`${name}: the panel finds the band, keeps its words and takes nothing else of the screen`, async () => {
    const panel = await panelOf(name);
    assert.deepEqual([panel.kinds, panel.words], [kinds, bandWords(name)]);
  });
}

for (const [name, mode, tokens] of BANDS) {
  test(`${name}: the mode, the empty box and the spinner are read, and the band is no reply`, async () => {
    const { lines, width } = sample(name);
    const rows = await rowsOf(lines, width);
    assert.deepEqual([modeOfRows(rows), boxText(rows), parseStatus(rows, width), parseReply(rows, width)], [mode, '', tokens, null]);
  });

  for (const [how, between] of PLACES) {
    test(`${name}: a reply being written shows without the band's text, the band ${how}`, async () => {
      const { width, band, foot } = parts(name);
      const reply = parseReply(await rowsOf([...REPLY, ...between, ...band, ...foot], width), width);
      assert.equal(reply.text, TEXT);
    });
  }

  test(`${name}: a long reply whose head left the screen is put together again above the band`, async () => {
    const { width, band, foot } = parts(name);
    const before = ['The first line.', 'The second line.', 'The third line.', 'The fourth line.'];
    const lines = [f.more(before[2]), f.more(before[3]), f.more('The fifth line.'), ...band, ...foot];
    const reply = parseReply(await rowsOf(lines, width), width, before);
    assert.deepEqual(reply.lines, [...before, 'The fifth line.']);
  });

  // The line of a level set is one row only where it fits.
  test(`${name}: with the agent tree under the status line the mode is read, and so is the line of a level set above the band`, { skip: sample(name).width < LEVEL.length }, async () => {
    const { width, band, foot } = parts(name);
    const rows = await rowsOf([LEVEL, ...band, ...foot, '', '● main', '◯ general-purpose  Task 1'], width);
    assert.deepEqual([modeOfRows(rows), effortOnScreen(rows)], [mode, 'high']);
  });

  test(`${name}: what the rewind reads of the conversation holds nothing of the band`, async () => {
    const { width, band, foot } = parts(name);
    const typed = foot.map((line) => (line.startsWith('❯') ? '❯ the text back in the box' : line));
    const seen = readRewound(await rowsOf([f.prompt('Tell me about the sea'), '', ...REPLY, ...band, ...typed], width));
    assert.deepEqual([seen.box, seen.prompts], ['the text back in the box', ['Tell me about the sea']]);
    assert.equal(seen.reply.trim(), '● The sea is wide and deep.\n  It keeps the light until evening.');
  });
}

test('the band is told by its place and mark: rows in it that look like a reply, a prompt or the spinner are still its own', async () => {
  const { width, foot } = parts('band-120');
  const band = [`a mod of any kind${' '.repeat(width - 20)}[-]`, '● not a reply', '❯ not a prompt', '✻ Fake… (1s · ↓ 9 tokens)'];
  const rows = await rowsOf([...REPLY, ...band, ...foot], width);
  assert.equal(parseReply(rows, width).text, TEXT);
  assert.equal(parseStatus(rows, width), null);
});

test('the mark counts at the right edge and in column 0 only: a reply that writes it stays whole', async () => {
  const { width, foot } = parts('band-120');
  const atTheEdge = `${'x '.repeat((width - 8) / 2)} [-]`;
  for (const second of ['then go on [-]', atTheEdge]) {
    const reply = parseReply(await rowsOf([f.said('press [-]'), f.more(second), '', ...foot], width), width);
    assert.equal(reply.lines.length, 2, second);
  }
});

test('a mod may set its first row in: by one column, or further with the mark the CLI drew', async () => {
  const { width, foot } = parts('band-120');
  const row = (indent, mark) => `${' '.repeat(indent)}my mod${' '.repeat(width - indent - 9)}${mark}`;
  const own = f.fg(f.GREY, '[-]');
  const bandAt = async (...lines) => {
    const rows = await rowsOf([...REPLY, f.status(), '', ...lines, ...foot], width);
    return [parseReply(rows, width).text === TEXT, inputBoxTop(rows, width) - aboveBand(rows, inputBoxTop(rows, width))];
  };
  assert.deepEqual(await bandAt(row(1, '[-]'), 'a row'), [true, 2]);
  for (const indent of [2, 5, 50]) assert.deepEqual(await bandAt(row(indent, own), '  a row'), [true, 2], `${indent} columns`);
  assert.equal((await bandAt(row(5, '[-]'), '  a row'))[1], 0, 'a mark in the colour of the words is not the CLI\'s');
  assert.equal((await bandAt(row(5, f.fg(f.CORAL, '[-]')), '  a row'))[1], 0);
  assert.equal((await bandAt(`  ${f.fg(f.GREY, `${'x'.repeat(width - 6)} [-]`)}`))[1], 0, 'nor is one that follows words');
  for (const status of ['✻ Worked for 3s', '· Thinking… (3s · ↓ 9 tokens)', '* Thinking… (3s · ↓ 9 tokens)']) assert.equal((await bandAt(row(5, own), '  a row', status))[1], 0, 'a row with the status of the turn under it is the conversation\'s');
  const rewoundUnder = async (indent) => readRewound(await rowsOf([f.prompt('one'), ...REPLY, '', row(indent, own), ...foot.map((line) => (line.startsWith('❯') ? '❯ one' : line))], width));
  assert.equal((await rewoundUnder(1)).box, 'one');
  assert.equal(await rewoundUnder(4), undefined, 'a rewind is not told from rows that are not certain');
});

test('with no band, a row of the CLI that ends with the mark at the right edge cuts nothing: a prompt, a shell line, a reply row', async () => {
  const { width, foot } = parts('band-120');
  const filled = (head) => `${head}${' '.repeat(width - head.length - 3)}[-]`;
  for (const row of [filled('❯ pasted'), filled('! make'), filled('✻ Fake… (1s · ↓ 9 tokens)')]) {
    const rows = await rowsOf([...REPLY, row, ...foot], width);
    assert.equal(parseStatus([...rows], width), row.startsWith('✻') ? '9' : null, row);
    assert.equal(aboveBand(rows, inputBoxTop(rows, width)), inputBoxTop(rows, width), row);
  }
});

test('the band is looked for a bounded way up, and never above a prompt the CLI highlights', async () => {
  const { width, foot } = parts('band-120');
  const header = `not a band${' '.repeat(width - 13)}[-]`;
  const filler = (n) => Array.from({ length: n }, (_, i) => f.more(`line ${i}`));
  const near = await rowsOf([header, ...filler(MAX_BAND_ROWS - 1), ...foot], width);
  assert.equal(aboveBand(near, inputBoxTop(near, width)), 0);
  const far = await rowsOf([header, ...filler(MAX_BAND_ROWS), ...foot], width);
  assert.equal(aboveBand(far, inputBoxTop(far, width)), inputBoxTop(far, width));
  const prompted = await rowsOf([header, f.prompt('and then'), ...REPLY, ...foot], width);
  assert.equal(aboveBand(prompted, inputBoxTop(prompted, width)), inputBoxTop(prompted, width));
  assert.equal(parseReply(prompted, width).text, TEXT);
});

for (const [name, closable] of [['dialog-model-120', 'model'], ['dialog-plan-110', undefined], ['dialog-trust', undefined]]) {
  test(`${name}: with a dialog open there is no box, mode, spinner or reply to read`, async () => {
    const { lines, width } = sample(name);
    const rows = await rowsOf(lines, width);
    assert.deepEqual([boxText(rows), modeOfRows(rows), parseStatus(rows, width), parseReply(rows, width)], [undefined, undefined, null, null]);
    assert.equal(closableScreen(rows), closable);
  });
}
