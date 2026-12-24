'use strict';
// The token counter of the CLI's status line, read from a session's screen. The rows are those of CLI 2.1.357 (spike 2026-12-24): the line shows
// while the turn thinks or runs a tool and is gone while reply text streams.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseStatus, tokenCount } = require('../../src/core/screen-reply');

const WIDTH = 120;
const RULE = '─'.repeat(WIDTH);
const rows = (...above) => [...above, '', RULE, '❯ ', RULE, '  ⏸ manual mode on · esc to interrupt'].map((text) => ({ text, indent: text.length - text.trimStart().length, tone: 'text', bg: false }));

test('the count of the status line above the input box, as the CLI wrote it', () => {
  assert.equal(parseStatus(rows('● Reading', '· Noodling… (1s · ↓ 25 tokens)', '  ⎿  Tip: Send a message mid-task to steer Claude'), WIDTH), '25');
  assert.equal(parseStatus(rows('✽ Noodling… (50s · ↓ 3.4k tokens · thinking)'), WIDTH), '3.4k');
  assert.equal(parseStatus(rows('✶ Lollygagging… (1m 1s · ↓ 5.2k tokens)', '  Set effort level to high (saved as your default for new sessions): words'), WIDTH), '5.2k');
});

test('nothing where the screen shows no counter: a spinner without one, streaming text, a finished turn, another width, reply words', () => {
  assert.equal(parseStatus(rows('✽ Noodling…'), WIDTH), null);
  assert.equal(parseStatus(rows('● 1. A line about the sea.', '  2. Another line.'), WIDTH), null);
  assert.equal(parseStatus(rows('✻ Sautéed for 1m 2s · done 11:39 AM'), WIDTH), null);
  assert.equal(parseStatus(rows('✽ Noodling… (2s · ↓ 74 tokens)'), WIDTH - 1), null);
  assert.equal(parseStatus(rows('● The line reads', '  · Noodling… (1s · ↓ 25 tokens)'), WIDTH), null, 'an indented row is reply text');
  assert.equal(parseStatus(rows('✽ Old… (2s · ↓ 74 tokens)', '❯ a later prompt', '● answer'), WIDTH), null, 'nothing above the last block');
});

test('the CLI\'s count as a number, for comparing it with the transcript\'s', () => {
  assert.deepEqual(['82', '1,204', '3.4k', '2k', '1.2m'].map(tokenCount), [82, 1204, 3400, 2000, 1200000]);
});
