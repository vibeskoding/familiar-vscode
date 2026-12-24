'use strict';
// "Don't ask again" on the key route: only the dialog rows whose words were seen to hold on the real CLI (what a key press saved and whether
// the same call asked again) are offered, and the key goes out only when the screen right before the write still shows that row.
const test = require('node:test');
const assert = require('node:assert/strict');
const { rememberOption, planAnswer } = require('../../src/core/answer-keys');
const { matchDialog } = require('../../src/core/dialog-signatures');
const SCREENS = require('../fixtures/dialogs-2.1.348.json');

const COMPOUND = "Yes, and don't ask again for python3 -c 'print(1)' and node -e 'console.log(2)' commands in /w/p";
const PREFIX = 'Yes, and don’t ask again for: python3 *';
const SESSION = 'Yes, allow reading from /etc during this session';
const HOST = "Yes, and don't ask again for example.com";
const sig = (tool, ...middle) => ({ tool, options: ['Yes', ...middle, 'No'].map((label, i) => ({ n: i + 1, label })) });
const AUTO = 'Yes, and switch to auto mode · auto mode handles these prompts for you';

test('the rows offered: those that name what and where, and those the CLI saves in the project (said by the card)', () => {
  assert.deepEqual(rememberOption(sig('Bash', COMPOUND, AUTO)), { n: 2, label: COMPOUND, local: false });
  assert.deepEqual(rememberOption(sig('Bash', PREFIX, AUTO)), { n: 2, label: PREFIX, local: true });
  assert.deepEqual(rememberOption(sig('Bash', SESSION)), { n: 2, label: SESSION, local: false });
  assert.deepEqual(rememberOption(sig('Read', SESSION)), { n: 2, label: SESSION, local: false });
  assert.deepEqual(rememberOption(sig('WebFetch', HOST)), { n: 2, label: HOST, local: true });
});

test('any other row is not offered: a mode switch, a folder access, a cut row, words that save nothing, another tool', () => {
  for (const [tool, label] of [
    ['Bash', AUTO],
    ['Bash', 'Yes, and always allow access to /w/p from this project'],
    ['Bash', 'Yes, allow reading from /etc from this project'],
    ['Write', 'Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session (shift+tab)'],
    ['Write', PREFIX],
    ['Bash', 'Yes, and don’t ask again for: python3 …'],
    ['Bash', HOST],
    ['WebFetch', PREFIX],
    ['WebFetch', "Yes, and don't ask again for two words"],
    ['Read', PREFIX],
    ['Bash', 'Yes, and always'],
  ]) assert.equal(rememberOption(sig(tool, label)), undefined, `${tool}: ${label}`);
  assert.equal(rememberOption(sig('Bash', PREFIX, COMPOUND)), undefined, 'two such rows: which is meant is not known');
  assert.equal(rememberOption({ tool: 'Bash', options: [{ n: 1, label: PREFIX }] }), undefined, 'never the first row');
  assert.equal(rememberOption({ tool: 'Bash', options: [{ n: 1, label: 'Yes' }, { n: 2, label: PREFIX, free: true }] }), undefined, 'a row a digit is typed into');
  assert.equal(rememberOption(undefined), undefined);
});

test('the planned key is the digit of that row, identified and signed with its exact words', () => {
  const card = { kind: 'permission', callId: 'toolu_01', fingerprint: 'f'.repeat(64) };
  const planned = planAnswer(card, { choice: 'always', label: PREFIX, digit: 2 });
  assert.equal(planned.frame, '2');
  assert.deepEqual([planned.precondition.identified, planned.precondition.signed, planned.precondition.digit, planned.precondition.label], [true, true, 2, PREFIX]);
  for (const bad of [{ label: PREFIX, digit: 1 }, { label: PREFIX, digit: 10 }, { label: PREFIX }, { digit: 2 }, { label: 'Yes', digit: 2 }, { label: AUTO, digit: 3 }]) {
    assert.equal(planAnswer(card, { choice: 'always', ...bad }), undefined, JSON.stringify(bad));
  }
  assert.equal(planAnswer({ ...card, kind: 'plan' }, { choice: 'always', label: PREFIX, digit: 2 }), undefined);
});

test('with the cursor on the editable row a digit would be typed into it: that row is marked and not offered', () => {
  const call = { name: 'Bash', input: { command: 'echo famspike-hello > out1.txt' } };
  const rows = SCREENS.bash.rows.map((r) => ({ ...r }));
  const second = rows.find((r) => r.text.includes('2. Yes, and always allow access'));
  second.text = `   2. ${PREFIX}`;
  const match = () => matchDialog(rows, SCREENS.bash.cols, call, { cwd: '/w/bash' });
  assert.deepEqual(rememberOption(match()), { n: 2, label: PREFIX, local: true });
  second.text = ` ❯ 2. ${PREFIX}`;
  rows.findLast((r) => r.text.includes('1. Yes')).text = '   1. Yes';
  assert.equal(match().options[1].free, true);
  assert.equal(rememberOption(match()), undefined);
});

test('2.1.357: on the captured screens, only the rows seen to hold on the real CLI are offered', () => {
  const screens = require('../fixtures/dialogs-2.1.357.json');
  const offered = Object.fromEntries(Object.entries(screens).map(([name, { rows, cols, call, agent }]) => {
    const found = rememberOption(matchDialog(rows, cols, { ...call, ...(agent ? { agentId: 'a1' } : {}) }, { cwd: `/w/${name}` }));
    return [name, found ? `${found.n} ${found.label}${found.local ? ' [local]' : ''}` : null];
  }));
  assert.deepEqual(offered, {
    bash: null,
    read: '2 Yes, allow reading from /etc during this session',
    fetch: "2 Yes, and don't ask again for example.com [local]",
    write: null,
    plan: null,
    question: null,
    bashml: "2 Yes, and don't ask again for echo one * and echo two * commands in /w/bashml",
    subagent: null,
    prefix: '2 Yes, and don’t ask again for: python3 * [local]',
    compound: "2 Yes, and don't ask again for python3 -c 'print(1)' and node -e 'console.log(2)' commands in /w/compound",
    outside: null,
    planCode: null,
  });
});
