'use strict';
// The CLI's prompt box as CLI 2.1.357 drew it (own throwaway sessions, 2026-12-29): only Familiar's own text may be cleared.
const test = require('node:test');
const assert = require('node:assert/strict');
const { boxText, boxHolds } = require('../../src/core/prompt-box');

const RULE = '─'.repeat(60);
const screen = (...box) => ['● done', RULE, ...box, RULE, '  ⏵⏵ accept edits on'].map((text) => ({ text }));
const holds = (typed, ...box) => boxHolds(boxText(screen(...box)), typed);
const THREE = 'Write an essay on rain.\nline two\nline three';
const FIVE = `${THREE}\nline four\nline five`;
const LONG = 'Write an essay on rain. '.repeat(40).trim();
/** A folded paste as the transcript records it. */
const recorded = (text) => `\n\n<pasted_content id="6328">\n${text}\n</pasted_content id="6328">\n`;

test('the restored prompt is ours: in rows, wrapped at a word, folded, and as the transcript records it', () => {
  assert.equal(holds(THREE, '❯ Write an essay on rain.', '  line two', '  line three'), 'ours');
  assert.equal(holds('one line that the box wraps', '❯ one line that', '  the box wraps'), 'ours');
  for (const typed of [FIVE, recorded(FIVE)]) assert.equal(holds(typed, '❯ [Pasted text #2 +4 lines]'), 'ours');
  for (const typed of [LONG, recorded(LONG)]) assert.equal(holds(typed, '❯ [Pasted text #4]'), 'ours');
  assert.equal(holds('/compact', '❯ /compact  <optional custom summarization instructions>'), 'ours');
});

test('anything else is a draft: alone, before or behind our text, another paste, or an argument typed after the command', () => {
  assert.equal(holds(THREE, '❯ my own draft', '  of two lines'), 'draft');
  assert.equal(holds(THREE, '❯ Write an essay on rain.', '  line two', '  line three and my draft'), 'draft');
  assert.equal(holds(THREE, '❯ Write an essay on rain.', '  line two'), 'draft', 'edited by the user');
  assert.equal(holds('one', '❯ my one'), 'draft');
  assert.equal(holds(FIVE, '❯ [Pasted text #2 +3 lines]'), 'draft');
  assert.equal(holds(FIVE, '❯ [Pasted text #2 +4 lines] and my draft'), 'draft');
  assert.equal(holds('short', '❯ [Pasted text #4]'), 'draft', 'a short line is never folded');
  assert.equal(holds('/compact', '❯ /compact <keep the plan>'), 'draft');
  assert.equal(holds('', '❯ [Image #1]'), 'draft');
});

test('an empty box and the CLI\'s own placeholder are empty; a screen without a box is unread', () => {
  assert.equal(holds(THREE, '❯ '), 'empty');
  assert.equal(holds(THREE, '❯ Press up to edit queued messages'), 'empty');
  assert.equal(boxHolds(boxText([{ text: '● done' }]), THREE), 'unread');
});
