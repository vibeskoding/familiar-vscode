'use strict';
// The columns a character takes, and what the emulator shows after the CLI draws a part of a row again (it places the cursor by its own count).
const test = require('node:test');
const assert = require('node:assert/strict');
const { Terminal } = require('@xterm/headless');
const { countAsCli, columnsOf, wcwidth } = require('../../src/core/cell-widths');
const { readScreen } = require('../../src/core/screen-reply');

async function shown(...writes) {
  const term = countAsCli(new Terminal({ cols: 60, rows: 4, scrollback: 0, allowProposedApi: true }));
  for (const bytes of writes) await new Promise((resolve) => term.write(bytes, resolve));
  const { text } = readScreen(term).rows[0];
  term.dispose();
  return text.trimEnd();
}

test('an emoji and an East Asian character take two columns, a mark and a joiner none, every other one', () => {
  for (const char of ['✅', '🔄', '⏳', '❌', '漢', '한', 'ｗ', '👍']) assert.equal(wcwidth(char.codePointAt(0)), 2, char);
  for (const char of ['a', 'é', '─', '│', '█', '●', '▸', '⚠', '…', '✓', '→', 'ж']) assert.equal(wcwidth(char.codePointAt(0)), 1, char);
  for (const code of [0x301, 0x200D, 0xFE0F, 0x200B, 0x1F3FD]) assert.equal(wcwidth(code), 0, code.toString(16));
});

test('a figure drawn again after emoji lands on the old one', async () => {
  assert.equal(await shown('✅ 13 · 🔄 6 · 65%', '\x1b[12G5\x1b[16G8'), '✅ 13 · 🔄 5 · 85%');
});

test('a table drawn narrower leaves nothing of the wider one behind', async () => {
  assert.equal(await shown('│ ✅ one  │ 🔄   │', '\r│ ✅ one│ 🔄 │\x1b[K'), '│ ✅ one│ 🔄 │');
  assert.equal(await shown('│ ✅ one  │ 🔄   │', '\r│ ✅ one│ 🔄 │\x1b[16G    '), '│ ✅ one│ 🔄 │');
});

test('a sign made an emoji by its selector, a joined emoji and an accent keep what follows in its column', async () => {
  assert.equal(await shown('⚠️ 1', '\x1b[4G2'), '⚠️ 2');
  assert.equal(await shown('👩\u200d💻 1', '\x1b[4G2'), '👩\u200d💻 2');
  assert.equal(await shown('👨\u200d👩\u200d👧 1', '\x1b[4G2'), '👨\u200d👩\u200d👧 2');
  assert.equal(await shown('🇮🇩 1', '\x1b[4G2'), '🇮🇩 2');
  assert.equal(await shown('e\u0301 1', '\x1b[3G2'), 'e\u0301 2');
});

test('the columns of a text are those the emulator counts', async () => {
  for (const text of ['plain', '✅ 13 · 🔄 6', '⚠️ x', '👩\u200d💻 and 👨\u200d👩\u200d👧', '🇮🇩🇯🇵', 'e\u0301', '漢字', 'a\u200db', '👍🏽', '']) {
    const term = countAsCli(new Terminal({ cols: 60, rows: 2, scrollback: 0, allowProposedApi: true }));
    await new Promise((resolve) => term.write(text, resolve));
    assert.equal(columnsOf(text), term.buffer.active.cursorX, JSON.stringify(text));
    term.dispose();
  }
});
