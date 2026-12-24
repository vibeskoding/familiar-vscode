'use strict';
// The tables of the reply being written, read back from the CLI's drawing: real screens of 2.1.357 (test/fixtures/screen-2.1.357/
// tables.json, captured 2026-12-25 from a session of a temporary home that resumed an invented transcript, and from a live session of
// its own) go through the same reader as the panel's, and must come out as the Markdown the transcript records.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readScreen, parseReply } = require('../../src/core/screen-reply');
const { restoreTables } = require('../../src/core/screen-tables');
const { screens } = require('../fixtures/screen-2.1.357/tables.json');
const f = require('./screen-fixture');

/** A fixture's rows as a screen: the marker row in the text colour, the others as drawn, then the status row and the input box. */
async function replyOf({ width, rows }, height = 100) {
  const drawn = rows.map((row) => (row.startsWith('● ') ? f.said(row.slice(2)) : row));
  const term = await f.terminal(f.screen(drawn, { width }), { width, height });
  return parseReply(readScreen(term).rows, width);
}

const LOCATIONS = [
  '|  | Lokasi |',
  '|---|---|',
  '| Source (git) | /home/someone/Developer/tool-crew, branch main, versi v0.4.6 (commit ca3cecc, 2026-12-22 13:10 +07:00), tidak ada perubahan yang belum di-commit |',
  '| Remote | git@github.com:someone/tool-crew.git, repo publik |',
  '| Hasil install (yang dipakai Claude Code) | /home/someone/.toolx/tool-crew/, skill-nya di ~/.toolx/skills/tc-* |',
].join('\n');
const FILES = '| Name | Kind | Size |\n|---|---|---|\n| a.js | file | 12 KB |\n| src | folder | - |';
const KEYS = '| Key | Value | Note |\n|---|---|---|\n| alpha | the first value which is quite long so that the table no longer fits the screen width at all | n1 |\n| beta |  | empty value before |\n| gamma | bold and code | done |';

test('a table drawn as records, its first header empty, is the Markdown table again (80 and 60 columns)', async () => {
  for (const name of ['records-80', 'records-60']) {
    const reply = await replyOf(screens[name]);
    const text = `Ini lokasinya:\n\n${LOCATIONS}\n\nSelesai.\n\n${FILES}\n\nAkhir.`;
    assert.equal(name === 'records-80' ? reply.text : reply.text.slice(0, text.length), text, name);
    assert.equal(reply.held, false);
    assert.doesNotMatch(reply.text, /─|│|┌/);
  }
});

test('on 36 columns a header wraps, a value starts on its own line and a word is broken at the edge: all are joined back', async () => {
  const reply = await replyOf(screens['records-36']);
  assert.equal(reply.text, `Ini lokasinya:\n\n${LOCATIONS}\n\nSelesai.\n\n${FILES}\n\nAkhir.\n\n${KEYS}`);
});

test('box tables with an empty header cell, centred and wrapped cells are the Markdown table again', async () => {
  const wide = await replyOf(screens['records-120']);
  assert.equal(wide.text, `Ini lokasinya:\n\n${LOCATIONS}\n\nSelesai.\n\n${FILES}\n\nAkhir.\n\n${KEYS}`);
  const narrow = await replyOf(screens['records-60']);
  assert.ok(narrow.text.endsWith(`Akhir.\n\n${KEYS}`), narrow.text);
});

test('a reply block that starts with a box table, as written live, and the tool row after it', async () => {
  const head = [
    '|  | Description |',
    '|---|---|',
    '| Lantern room | The lantern room sits atop the tower, housing the lamp and lens that produce the powerful, far-reaching main light signal. |',
  ].join('\n');
  // The tool row as its marker blinks: in the text colour and indented like the reply (seen 2.1.357).
  const screen = screens['box-live-100'];
  assert.equal(await replyOf(screen), null, 'a tool row with its result under it is the latest block: nothing');
  const live = await replyOf({ width: screen.width, rows: [...screen.rows.slice(0, -3), '', '  Pause for 4 seconds · 3s'] });
  assert.ok(live.text.startsWith(head), live.text);
  assert.ok(live.text.endsWith('| Gallery | The gallery is an open-air walkway encircling the lantern room, letting keepers carefully clean the glass and watch the horizon. |'), live.text);
});

test('a box still being drawn is not shown: the text stops before it and says so', () => {
  const top = ['Intro words.', '', '┌───┬───┐', '│ a │ b │', '├───┼───┤', '│ 1 │ 2 │'];
  assert.deepEqual(restoreTables(top, 60), { lines: ['Intro words.', ''], held: true });
  assert.deepEqual(restoreTables(top.slice(0, 3), 60), { lines: ['Intro words.', ''], held: true });
  assert.deepEqual(restoreTables([...top, '└───┴───┘', '', 'After.'], 60), { lines: ['Intro words.', '', '| a | b |', '|---|---|', '| 1 | 2 |', '', 'After.'], held: false });
});

test('records that cannot be read back are not shown; a lone record is prose; a drawn box and a tree are left alone', () => {
  const rule = '─'.repeat(40);
  for (const lines of [
    ['Name: a', rule, 'Other: b'],
    ['Name: a', 'Size: 1', rule, 'Name: b'],
    ['Name: a', rule, '  wrapped head', 'Name: b'],
    [rule, 'Name: a'],
  ]) assert.deepEqual(restoreTables(['Before.', '', ...lines], 60), { lines: ['Before.', ''], held: true }, lines.join('⏎'));
  for (const lines of [['Name: a', 'Size: 1'], ['┌─────┐', '│ box │', '└─────┘'], ['.', '├── src', '│   └── a.js', '└── test'], ['┌───┬───┐', '│ one cell │', 'x']]) {
    assert.deepEqual(restoreTables(lines, 60), { lines, held: false }, lines.join('⏎'));
  }
});

test('cells keep pipes, Unicode and colons of their own; an empty value is an empty cell', () => {
  const rule = '─'.repeat(20);
  const lines = ['Kunci: Ünï 漢字 a | b', 'Nilai: url: https://x.test', rule, 'Kunci: 😀', 'Nilai:'];
  assert.deepEqual(restoreTables(lines, 60).lines, ['| Kunci | Nilai |', '|---|---|', '| Ünï 漢字 a \\| b | url: https://x.test |', '| 😀 |  |']);
  assert.deepEqual(restoreTables(['┌────┬────┐', '│ x | y │ 2  │', '├────┼────┤', '│ 漢 │ ü  │', '└────┴────┘'], 60).lines, ['| x \\| y | 2 |', '|---|---|', '| 漢 | ü |']);
});

test('nothing is lost from text without tables, and a long text of tables is read in linear time', () => {
  const prose = ['First.', '', '- a: b', '  - c', '', '---', '▎ quote', '    code: x'];
  assert.deepEqual(restoreTables(prose, 60), { lines: prose, held: false });
  assert.deepEqual(restoreTables([], 60), { lines: [], held: false });
  const rule = '─'.repeat(40);
  const block = ['┌───┬───┐', '│ a │ b │', '├───┼───┤', '│ 1 │ 2 │', '└───┴───┘', '', 'Source', 'Lokasi: x', rule, 'Remote', 'Lokasi: y', ''];
  const lines = Array.from({ length: 5000 }, () => block).flat();
  const started = process.hrtime.bigint();
  const { held } = restoreTables(lines, 60);
  assert.equal(held, false);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 2000);
});
