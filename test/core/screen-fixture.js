'use strict';
// A synthetic screen of the CLI (layout observed on 2.1.348, 2026-12-23), written into the same terminal emulator the reader uses.
const { Terminal } = require('@xterm/headless');
const { countAsCli } = require('../../src/core/cell-widths');

const fg = (rgb, text) => `\x1b[38;2;${rgb.join(';')}m${text}\x1b[39m`;
const WHITE = [255, 255, 255];
const GREY = [168, 168, 168];
const CORAL = [215, 119, 87];
const YELLOW = [255, 193, 7];

const said = (text, rgb = WHITE) => `${fg(rgb, '●')} ${text}`;
const more = (text) => (text ? `  ${text}` : '');
const prompt = (text) => `\x1b[48;2;50;50;50m${fg(GREY, '❯')} ${text}\x1b[49m`;
const tool = (text) => `  ${fg(GREY, `⎿  ${text}`)}`;
const quiet = (text) => `  ${fg(GREY, text)}`;
const status = (text = 'Thinking… (3s · ↓ 9 tokens)') => fg(CORAL, `✻ ${text}`);
const box = (width, label = '') => [fg([136, 136, 136], '─'.repeat(width - label.length) + label), '❯ ', fg([136, 136, 136], '─'.repeat(width)), '  model │ footer'];

/** A conversation: `rows` above the status row and the input box. */
const screen = (rows, { width = 60, working = status() } = {}) => [...rows, '', ...(working ? [working] : []), '', ...box(width)];

/** A terminal `width` x `height` showing `lines`. */
async function terminal(lines, { width = 60, height = 30 } = {}) {
  const term = countAsCli(new Terminal({ cols: width, rows: height, scrollback: 0, allowProposedApi: true }));
  await new Promise((resolve) => term.write(`\x1b[?1049h${lines.join('\r\n')}`, resolve));
  return term;
}

module.exports = { terminal, screen, said, more, prompt, tool, quiet, status, box, fg, WHITE, GREY, CORAL, YELLOW };
