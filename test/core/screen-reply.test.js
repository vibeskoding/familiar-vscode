'use strict';
// The reply read from a screen of the CLI: what is returned, and every case that must return nothing instead of terminal chrome.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readScreen, parseReply } = require('../../src/core/screen-reply');
const f = require('./screen-fixture');

async function read(lines, { width = 60, height = 30, previous } = {}) {
  const term = await f.terminal(lines, { width, height });
  return parseReply(readScreen(term).rows, width, previous);
}
const textOf = async (lines, options) => { const reply = await read(lines, options); return reply && reply.text; };

test('the latest reply block is returned without its marker and indent, with its paragraphs', async () => {
  const lines = f.screen([f.prompt('Ask'), '', f.said('First line.'), '', f.more('Second paragraph.'), f.more('- a'), f.more('- b'), f.more('    code()')]);
  assert.equal(await textOf(lines), 'First line.\n\nSecond paragraph.\n- a\n- b\n    code()');
});

test('an older block, the status row and the input box are not part of it', async () => {
  const lines = f.screen([f.said('Old reply.'), '', f.quiet('Ran 1 shell command'), '', f.said('New reply.')]);
  assert.equal(await textOf(lines), 'New reply.');
});

test('Unicode, wide characters and coloured words survive', async () => {
  const lines = f.screen([f.said(`Café 漢字 ${f.fg([80, 120, 255], 'let')} x`)]);
  assert.equal(await textOf(lines), 'Café 漢字 let x');
});

test('a wrapped paragraph is joined; a list, a table and a short line are not', async () => {
  const lines = f.screen([f.said('alpha beta gamma delta epsilon zeta eta theta iota'), f.more('kappalambdamu nu'), f.more('- item one two three four five six seven eight'), f.more('- next'), f.more('short'), f.more('line')]);
  assert.equal(await textOf(lines), 'alpha beta gamma delta epsilon zeta eta theta iota kappalambdamu nu\n- item one two three four five six seven eight\n- next\nshort\nline');
});

test('a tool row under its header is cut, and the header with it', async () => {
  const lines = f.screen([f.said('I will look.'), '', f.more('Running 1 shell command…'), f.tool('$ seq 1 3')]);
  assert.equal(await textOf(lines), 'I will look.');
});

test('the collapsed tool line, blinking or grey, is never reply text', async () => {
  assert.equal(await textOf(f.screen([f.said('I will look.'), '', f.more('Running 1 shell command…')])), 'I will look.');
  assert.equal(await textOf(f.screen([f.said('I will look.'), '', f.quiet('Ran 2 shell commands')])), 'I will look.');
  assert.equal(await textOf(f.screen([f.said('Running 1 shell command…', f.GREY), f.tool('$ ls')])), null);
});

test('a marker that is not in the text colour (a tool, an error) returns nothing', async () => {
  assert.equal(await textOf(f.screen([f.said('API Error: 529', [255, 80, 80])])), null);
  assert.equal(await textOf(f.screen([f.said('Old reply.'), '', f.said('Bash(ls -la)', [78, 186, 101])])), null);
  assert.equal(await textOf(f.screen([f.said('Bash(ls -la)')])), null, 'and a tool call header in the text colour');
});

test('black text of a light theme counts as the text colour', async () => {
  assert.equal(await textOf(f.screen([f.said('Light theme.', [0, 0, 0])])), 'Light theme.');
});

test('a dialog, in place of the input box or inside the block, returns nothing', async () => {
  assert.equal(await textOf(['', f.said('Reply.'), '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel']), null);
  assert.equal(await textOf(f.screen([f.said('Do you want to proceed?'), f.more('❯ 1. Yes')])), null);
});

test('only what follows the latest prompt counts', async () => {
  assert.equal(await textOf(f.screen([f.said('Previous answer.'), '', f.prompt('Next question')])), null);
});

test('the status row without its spinner and a right-aligned notice end the block', async () => {
  assert.equal(await textOf(f.screen([f.said('Reply.'), f.more('Metamorphosing… (21s · ↓ 5.2k tokens)')], { working: '' })), 'Reply.');
  assert.equal(await textOf(f.screen([f.said('Reply.'), `${' '.repeat(30)}${f.fg(f.YELLOW, 'login notice')}`], { working: '' })), 'Reply.');
});

test('a warning of the CLI, under the reply or above an empty stretch, is not part of it', async () => {
  const warning = `  ${f.fg(f.YELLOW, '⚠ connectors are disabled because…')}`;
  assert.equal(await textOf(f.screen([f.said('Reply.'), '', warning], { working: '' })), 'Reply.');
  assert.equal(await textOf(f.screen([f.said('Reply.'), '', '', '', `  ${f.fg(f.YELLOW, 'Some other notice')}`], { working: '' })), 'Reply.');
});

test('an empty screen, a marker alone and a screen drawn for another width return nothing', async () => {
  assert.equal(await textOf([]), null);
  assert.equal(await textOf(f.screen([f.said('')])), null);
  const term = await f.terminal(f.screen([f.said('Narrow.')], { width: 40 }), { width: 60 });
  assert.equal(parseReply(readScreen(term).rows, 60), null);
});

test('a reply whose head left the screen is continued from the block read before, and dropped without it', async () => {
  const head = [f.said('Intro.'), '', f.more('Para one.'), '', f.more('Para two.')];
  const first = await read(f.screen(head));
  const scrolled = f.screen([f.more('Para one.'), '', f.more('Para two.'), '', f.more('Para three.')]);
  assert.equal(await textOf(scrolled, { previous: first.lines }), 'Intro.\n\nPara one.\n\nPara two.\n\nPara three.');
  assert.equal(await textOf(scrolled), null, 'no earlier block');
  assert.equal(await textOf(scrolled, { previous: ['Something', 'else'] }), null, 'another block');
});

test('a screen that starts with chrome is not taken for the rest of a reply', async () => {
  const first = await read(f.screen([f.said('Intro.'), f.more('Para one.')]));
  assert.equal(await textOf(f.screen([f.quiet('Ran 1 shell command'), '', f.more('Para one.')]), { previous: first.lines }), null);
});

test('the summary of a thinking block is never reply text; a reply that only mentions a summary still is', async () => {
  assert.equal(await textOf(f.screen([f.said('Satu test gagal, lalu commit. · summary')])), null);
  assert.equal(await textOf(f.screen([f.said('A first line of the thought,'), f.more('then the last one. · summary')])), null);
  assert.equal(await textOf(f.screen([f.said('The summary is ready.')])), 'The summary is ready.');
  assert.equal(await textOf(f.screen([f.said('Read the · summary field')])), 'Read the · summary field');
  assert.equal(await textOf(f.screen([f.said('See x·summary')])), 'See x·summary');
});

test('a fragment of the CLI drawn under the reply (`· esc to interrupt`) and a tool row whose marker blinks are not reply text', async () => {
  const words = 'Saya perbaiki test-nya, lalu commit.';
  assert.equal(await textOf(f.screen([f.said(words), f.more('· esc to interrupt')])), words);
  assert.equal(await textOf(f.screen([f.said(words), '', f.more('Pause for 6 seconds · 3s')])), words);
  assert.equal(await textOf(f.screen([f.said('Run the tests · 1m 4s')])), null);
  assert.equal(await textOf(f.screen([f.said('Prices · 3 kinds'), f.more('a · b')])), 'Prices · 3 kinds\na · b', 'a middle dot inside words stays');
});

test('a table still being drawn is held back with the paragraphs before it; alone it shows nothing', async () => {
  const box = [f.more('┌───┬───┐'), f.more('│ a │ b │'), f.more('├───┼───┤')];
  const reply = await read(f.screen([f.said('Intro.'), '', ...box]));
  assert.deepEqual([reply.text, reply.held], ['Intro.', true]);
  assert.equal(await textOf(f.screen([f.said('┌───┬───┐'), f.more('│ a │ b │')])), null);
  const done = await read(f.screen([f.said('Intro.'), '', ...box, f.more('│ 1 │ 2 │'), f.more('└───┴───┘')]));
  assert.deepEqual([done.text, done.held], ['Intro.\n\n| a | b |\n|---|---|\n| 1 | 2 |', false]);
});
