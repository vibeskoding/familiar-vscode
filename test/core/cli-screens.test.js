'use strict';
// The screens Familiar may close with Esc, as read on CLI 2.1.348 (2026-12-23), and the ones it must not touch.
const test = require('node:test');
const assert = require('node:assert/strict');
const { closableScreen } = require('../../src/core/cli-screens');

const rows = (...lines) => lines.map((text) => ({ text }));
const BAR = '▔'.repeat(60);
const screen = (title, footer, body = ['  text']) => rows('● OK', BAR, `  ${title}`, ...body, `  ${footer}`, '');

test('each screen a command opens is named by its title and its Esc footer', () => {
  const cases = [
    ['rewind', 'Rewind', '↑/↓ to navigate · enter to continue · esc to cancel'],
    ['settings', 'Settings  Status   Config   Usage   Stats', '↓ to navigate · ↑ to switch tabs · esc to go back'],
    ['help', 'Help  General   Commands   Custom commands', '←/→ to switch · esc to close'],
    ['model', 'Select model', '↑/↓ to navigate · s to use this session only · enter to save · esc to cancel'],
    ['autocompact', 'Auto-compact window', '←/→ to adjust · enter to apply · esc to cancel'],
    ['mcp', 'MCP servers', 'enter to view · esc to close'],
    ['permissions', 'Permissions  Recently blocked   Allow   Ask   Deny   Auto mode   Workspace', '↓ to navigate · esc to close'],
    ['tasks', 'Background', 'esc to close'],
  ];
  for (const [name, title, footer] of cases) assert.equal(closableScreen(screen(title, footer)), name, name);
});

test('a footer that wrapped is still read', () => {
  assert.equal(closableScreen(rows(BAR, '  Resume session', '  ❯ one', '  space to preview · ctrl+w to', '  show all worktrees · ctrl+r to rename · esc to close')), 'resume');
});

test('a permission prompt, a trust dialog, the prompt box and plain output are never closable', () => {
  const rule = '─'.repeat(60);
  assert.equal(closableScreen(rows(rule, '  Bash command', '  rm -r build', '  Do you want to proceed?', '  ❯ 1. Yes', '  Esc to cancel · Tab to amend')), undefined);
  assert.equal(closableScreen(rows(rule, '  Do you trust the files in this folder?', '  Esc to cancel')), undefined);
  assert.equal(closableScreen(rows(rule, '  Memory', '  Do you want to proceed?', '  esc to cancel')), undefined, 'a question under a known title');
  assert.equal(closableScreen(rows('● done', rule, '❯ ', rule, '  ⏵⏵ auto mode on')), undefined);
  assert.equal(closableScreen(rows('● Rewind', '  the reply says esc to close')), undefined, 'no rule above the title');
  assert.equal(closableScreen(rows(BAR, '  Rewind', '  esc to cancel', '● one', '● two', '● three')), undefined, 'the footer is not at the bottom');
  const reply = ['● here', '  ──────────────', '  Rewind', '  Esc to cancel', '● main'];
  assert.equal(closableScreen(rows(...reply, rule, '  Bash command', '  Do you want to proceed?', '  ❯ 1. Yes', '  Esc to cancel')), undefined, 'a reply that looks like a screen above a real question');
  assert.equal(closableScreen([]), undefined);
});
