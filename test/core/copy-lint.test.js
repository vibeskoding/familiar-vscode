'use strict';
// AR-1 of the E5b plan: no string that a user reads may name the terminal as the only place to answer a request of the CLI. The key
// `act.openTerminal` ("Open terminal") stays as an optional action; what is refused is text that sends the user there to answer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cardCopy = require('../../src/core/card-copy');
const composerCopy = require('../../src/core/composer-copy');

/** Patterns of copy that makes the terminal the only answer path. */
const ONLY_TERMINAL = Object.freeze([
  /in the terminal/i, /terminal only/i, /only in the terminal/i, /use the terminal/i, /answer it there/i, /appear in the terminal/i, /answered in the terminal/i,
]);

// The tables that carry requests of the CLI (AR-1 names these two). Other tables, such as the agents list, are not requests.
const TABLES = Object.freeze({ 'card-copy': cardCopy.COPY, 'composer-copy': composerCopy.COPY });

/**
 * The one exception (plan E5b B6d, R4): the line of the read-only card of a session Familiar cannot answer, which says where the request waits.
 * It is a separate key, used only by that card; an exception for any other key fails the build.
 */
const EXCEPTIONS = Object.freeze({ 'card-copy:card.terminal.waiting': 'This request is waiting in the terminal where the session started' });

test('no copy key names the terminal as the only place to answer, except the one key of the read-only card', () => {
  const found = [];
  for (const [table, copy] of Object.entries(TABLES)) {
    for (const [key, value] of Object.entries(copy)) {
      if (typeof value === 'string' && ONLY_TERMINAL.some((re) => re.test(value)) && EXCEPTIONS[`${table}:${key}`] !== value) found.push(`${table}:${key}: ${value}`);
    }
  }
  assert.deepEqual(found, []);
});

test('the exception stays exactly one key with exactly its text, and only the read-only card uses it', () => {
  assert.deepEqual(Object.keys(EXCEPTIONS), ['card-copy:card.terminal.waiting']);
  assert.equal(cardCopy.COPY['card.terminal.waiting'], EXCEPTIONS['card-copy:card.terminal.waiting']);
  const users = [];
  const root = path.resolve(__dirname, '..', '..');
  for (const dir of ['src', 'media/panel']) {
    for (const file of fs.readdirSync(path.join(root, dir), { recursive: true }).map(String).filter((f) => f.endsWith('.js'))) {
      if (fs.readFileSync(path.join(root, dir, file), 'utf8').includes('card.terminal.waiting')) users.push(`${dir}/${file.split(path.sep).join('/')}`);
    }
  }
  assert.deepEqual(users.sort(), ['media/panel/cards.js', 'src/core/card-copy.js', 'src/core/card-model.js']);
});

test('the exception does not hide the old strings: a variant of the exception text that sends the user there to answer is still refused', () => {
  for (const text of ['This request is waiting in the terminal where the session started. Answer it there', 'Answer it in the terminal', 'This request is waiting in the terminal']) {
    assert.ok(ONLY_TERMINAL.some((re) => re.test(text)) && EXCEPTIONS['card-copy:card.terminal.waiting'] !== text, text);
  }
});

test('the removed keys stay removed, and the optional terminal action is still there', () => {
  for (const key of ['card.notice.terminal', 'card.notice.hookoff', 'card.term.only', 'card.too.large']) assert.equal(Object.prototype.hasOwnProperty.call(cardCopy.COPY, key), false, key);
  assert.equal(cardCopy.COPY['act.openTerminal'], 'Open terminal');
  assert.equal(composerCopy.COPY['cmp.note.waiting'], 'Answer the request first');
});

test('the lint catches the old strings (true positives) and lets the new ones through (true negatives)', () => {
  const old = ['Approvals for this session appear in the terminal', 'This request is too large to show here. Answer it in the terminal', 'The session is waiting for an answer. Answer it in the terminal first', 'This question can only be answered in the terminal'];
  for (const text of old) assert.ok(ONLY_TERMINAL.some((re) => re.test(text)), text);
  const fine = [...Object.entries(cardCopy.COPY).filter(([key]) => key.startsWith('card.appr.')).map(([, text]) => text), cardCopy.COPY['card.large.title'], cardCopy.COPY['card.partial'], 'Open terminal', 'This step needs the terminal. Come back here when it is done'];
  for (const text of fine) assert.ok(!ONLY_TERMINAL.some((re) => re.test(text)), text);
});

test('the card page and the host carry no literal string that names the terminal as the answer path', () => {
  for (const file of ['media/panel/cards.js', 'src/core/card-model.js', 'src/vscode/panel-cards.js']) {
    const source = fs.readFileSync(path.resolve(__dirname, '..', '..', file), 'utf8');
    for (const re of ONLY_TERMINAL) assert.doesNotMatch(source.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*')).join('\n'), re, `${file} ${re}`);
  }
});
