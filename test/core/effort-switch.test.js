'use strict';
// The effort level the footer shows after a switch the panel saw the CLI take. CLI 2.1.357 writes no transcript record for `/effort` typed while
// a turn works (spike 2026-12-24), so the transcript alone still says the old level: the panel's own confirmation stands until the transcript
// tells something newer.
const test = require('node:test');
const assert = require('node:assert/strict');
const probes = require('../../src/core/input-probe');

const AT = Date.parse('2026-12-24T10:00:00.000Z');
const ts = (seconds) => new Date(AT + seconds * 1000).toISOString();
const prompt = (s, text = 'go') => ({ type: 'user', timestamp: ts(s), message: { role: 'user', content: text } });
const toolResult = (s) => ({ type: 'user', timestamp: ts(s), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } });
const reply = (s, effort) => ({ type: 'assistant', timestamp: ts(s), effort, message: { model: 'claude-sonnet-5-6', usage: { input_tokens: 1 } } });
const said = (s, text) => ({ type: 'user', timestamp: ts(s), message: { role: 'user', content: `<local-command-stdout>${text}</local-command-stdout>` } });
const set = { effort: 'high', at: AT };

test('with no confirmation the transcript decides', () => {
  assert.equal(probes.sessionInfo([prompt(-20), reply(-10, 'low')]).effort, 'low');
});

test('a switch confirmed mid-turn stands against the reply of the running turn, which still carries the old level', () => {
  const records = [prompt(-20), reply(-10, 'low'), toolResult(2), reply(5, 'low')];
  assert.equal(probes.sessionInfo(records, set).effort, 'high');
  assert.equal(probes.sessionInfo([], set).effort, 'high', 'no record in the tail: still the confirmed level');
});

test('a reply of a turn that began after the confirmation tells the truth again (a change made in a terminal)', () => {
  assert.equal(probes.sessionInfo([prompt(-20), reply(-10, 'low'), prompt(30), reply(40, 'medium')], set).effort, 'medium');
});

test('a later switch of the effort or of the model written in the transcript wins', () => {
  assert.equal(probes.sessionInfo([reply(-10, 'low'), said(30, 'Set effort level to max (this session only): x')], set).effort, 'max');
  assert.equal(probes.sessionInfo([reply(-10, 'low'), said(30, 'Set model to `claude-opus-5-6`')], set).effort, 'low');
});

test('a switch written before the confirmation does not undo it', () => {
  assert.equal(probes.sessionInfo([said(-30, 'Set effort level to low (this session only): x'), reply(-10, 'low')], set).effort, 'high');
});

test('the confirmation line on the screen names the level: only the CLI\'s own line counts, the newest one', () => {
  const rows = (...texts) => texts.map((text) => ({ text, indent: text.length - text.trimStart().length }));
  const line = (level) => `  Set effort level to ${level} (saved as your default for new sessions): words`;
  assert.equal(probes.effortOnScreen(rows(line('high'))), 'high');
  assert.equal(probes.effortOnScreen(rows(`  ⎿  Set effort level to low (this session only): words`)), 'low');
  assert.equal(probes.effortOnScreen(rows(line('low'), 'reply text', line('max'))), 'max');
  assert.equal(probes.effortOnScreen(rows('● Set effort level to high (saved as your default', 'Set effort level to high in the settings')), undefined);
});
