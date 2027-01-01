'use strict';
// Twelve bands of plausible plugins, made by hand, as their rows stand between the CLI's `[-]` row and the input box, with the kind of every
// block the panel makes of them. The core test asserts the kinds; the page test takes pictures of some.
const BOLD = (text) => `\u001b[1m${text}\u001b[22m`;

const BANDS = Object.freeze([
  ['progress-table', ['┌─────┬──────────────────┬──────────┬───────┐', '│  #  │       Step       │   Left   │ Status│', '├─────┼──────────────────┼──────────┼───────┤', '│ 1   │ Read the config  │ 0m/2m    │ ✅    │', '├─────┼──────────────────┼──────────┼───────┤', '│ 2   │ Write the parser │ ~5m/6m   │ 🔄    │', '└─────┴──────────────────┴──────────┴───────┘'], ['table']],
  ['music-player', [BOLD('Now playing'), 'Title: Nocturne in E-flat', 'Artist: Frédéric Chopin', '[##########------------] 45%', '[ prev ]  [ pause ]  [ next ]'], ['heading', 'pairs', 'bar', 'buttons']],
  ['ci-status', ['CI for feat/mod-band', '✓ lint          12s', '✓ unit          1m 04s', '✗ page          2m 11s', '2 of 3 jobs passed'], ['heading', 'table', 'text']],
  ['git-status', ['branch: feat/mod-band', 'ahead: 3', ' M src/core/plugin-panel.js', '?? test/support/plugin-bands.js'], ['pairs', 'drawn']],
  ['pomodoro', ['Pomodoro 2 of 4', 'Focus ████████████░░░░░░░░ 14:32', '☑ Draft the guide', '☐ Record the decision'], ['heading', 'bar', 'table']],
  ['token-graph', ['tokens per turn', '  8k ┤        ╭─╮', '  4k ┤   ╭────╯ ╰──╮', '   0 ┼───╯           ╰───', '     └──────────────────'], ['heading', 'drawn']],
  ['kanban', ['TODO        DOING       DONE', 'docs        parser      reader', 'release     tests       fixtures'], ['table']],
  ['japanese', ['ビルドの状態 ✅', '・テスト 12件成功', '・警告 0件', '🎉 完了しました 🎉'], ['heading', 'drawn']],
  ['rtl', ['مرحبا بكم في لوحة الحالة', 'שלום עולם, הבנייה הצליחה'], ['text', 'text']],
  ['long-line', [`deploy ${'https://example.com/a-very-long-address-that-never-ends/'.repeat(4)}`], ['text']],
  ['one-glyph', ['●'], ['drawn']],
  ['sixty-rows', ['queue', '', ...Array.from({ length: 58 }, (_, i) => `job ${String(i + 1).padEnd(4)}  waiting`)], ['drawn', 'table']],
]);

/** What is drawing and not a word: table lines and their rules, bars, and the brackets of a button. */
const DRAWING = /^[ \t]*[|+]?[ \t]*:?-{3,}[-:|+ \t]*$|\[[#=>]*[-.·]+\]|\[[#=>]+[-.· ]*\]|\[ {3,}\]|\[ (?=[^\]\s])|(?<=[^[\s]) \](?=\s|$)|[\u2500-\u257F\u2580-\u259F\u25A0\u25A1\u25B0\u25B1|]/g;
const wordsOf = (texts) => texts.flatMap((text) => text.replace(DRAWING, ' ').split(/\s+/)).filter(Boolean);

module.exports = { BANDS, wordsOf };
