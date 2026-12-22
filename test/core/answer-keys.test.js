'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ANSWER_KEYS, KINDS, isAnswerFrame, digitFor, planAnswer } = require('../../src/core/answer-keys');

const card = (kind) => ({ kind, callId: 'toolu_01', fingerprint: 'f'.repeat(64) });
const sig = (...labels) => ({ options: labels.map((label, i) => ({ n: i + 1, label })) });

test('the table holds only Esc, 1 and the digits 1 to 9, frozen', () => {
  assert.ok(Object.isFrozen(ANSWER_KEYS));
  assert.ok(Object.isFrozen(ANSWER_KEYS.digits));
  assert.deepEqual(Object.keys(ANSWER_KEYS).sort(), ['allowOnce', 'deny', 'digits']);
  assert.deepEqual(Object.keys(ANSWER_KEYS.digits), ['1', '2', '3', '4', '5', '6', '7', '8', '9']);
  for (const value of [ANSWER_KEYS.allowOnce, ANSWER_KEYS.deny, ...Object.values(ANSWER_KEYS.digits)]) assert.ok(value.length === 1, JSON.stringify(value));
  assert.equal(ANSWER_KEYS.deny, '\u001b');
});

test('isAnswerFrame is true for table entries only', () => {
  for (const ok of ['1', '5', '9', '\u001b']) assert.equal(isAnswerFrame(ok), true, ok);
  for (const bad of ['', '0', '10', '\r', '\n', '\u0003', '\u0015', '\u001b[Z', '\u001b[200~1\u001b[201~', 'y', undefined, null, 1]) assert.equal(isAnswerFrame(bad), false, String(bad));
});

test('waitingFor of each kind', () => {
  assert.deepEqual(KINDS, { permission: 'permission prompt', plan: 'permission prompt', question: 'input needed' });
});

test('permission: Allow once is "1" with no signature, Deny is Esc', () => {
  const once = planAnswer(card('permission'), { choice: 'once' });
  assert.equal(once.frame, '1');
  assert.deepEqual(once.precondition, { kind: 'permission', waitingFor: 'permission prompt', callId: 'toolu_01', fingerprint: 'f'.repeat(64), identified: true, signed: false });
  const deny = planAnswer(card('permission'), { choice: 'no' });
  assert.equal(deny.frame, '\u001b');
  assert.equal(deny.precondition.identified, false, 'Esc never needs the identity of the request');
  assert.equal(planAnswer(card('plan'), { choice: 'revise' }).precondition.identified, false);
  assert.equal(planAnswer(card('question'), { choice: 'skip' }).precondition.identified, false);
});

test('permission: with a signature option 1 must be exactly "Yes"', () => {
  const ok = planAnswer(card('permission'), { choice: 'once' }, sig('Yes', 'Yes, and always allow access', 'No'));
  assert.equal(ok.frame, '1');
  assert.equal(ok.precondition.signed, true);
  assert.equal(ok.precondition.digit, 1);
  // false negatives and positives of the match: near-misses and a grant in the first place
  assert.equal(planAnswer(card('permission'), { choice: 'once' }, sig('Yes, and use auto mode', 'Yes', 'No')), undefined);
  assert.equal(planAnswer(card('permission'), { choice: 'once' }, sig('yes', 'No')), undefined);
  assert.equal(planAnswer(card('permission'), { choice: 'once' }, sig('Yes ', 'No')), undefined);
  assert.equal(planAnswer(card('permission'), { choice: 'once' }, sig('No', 'Yes')), undefined);
  assert.equal(planAnswer(card('permission'), { choice: 'once' }, sig('Yes', 'Yes')), undefined);
});

test('permission: session and tell have no key', () => {
  for (const choice of ['session', 'tell', 'approve', 'revise', 'skip', 'answer', '', undefined, 'rm -rf']) {
    assert.equal(planAnswer(card('permission'), { choice }, sig('Yes', 'No')), undefined, String(choice));
  }
});

test('plan: Keep planning is Esc; Approve needs a signature that shows the promised label', () => {
  assert.equal(planAnswer(card('plan'), { choice: 'revise' }).frame, '\u001b');
  assert.equal(planAnswer(card('plan'), { choice: 'approve', label: 'Yes, manually approve edits' }), undefined);
  const layout = sig('Yes, and use auto mode', 'Yes, manually approve edits', 'Tell Claude what to change');
  const manual = planAnswer(card('plan'), { choice: 'approve', label: 'Yes, manually approve edits' }, layout);
  assert.equal(manual.frame, '2');
  assert.equal(manual.precondition.identified, true, 'a digit needs the identity of the request');
  assert.deepEqual([manual.precondition.digit, manual.precondition.label, manual.precondition.signed], [2, 'Yes, manually approve edits', true]);
  // plan-reordered: the same promise lands on another digit, never on a remembered one
  assert.equal(planAnswer(card('plan'), { choice: 'approve', label: 'Yes, manually approve edits' }, sig('Yes, manually approve edits', 'Yes, and use auto mode')).frame, '1');
  // a label that is not in the layout, a near miss, and a layout that holds it twice
  assert.equal(planAnswer(card('plan'), { choice: 'approve', label: 'Yes, and use auto mode' }, sig('Yes, manually approve edits', 'No')), undefined);
  assert.equal(planAnswer(card('plan'), { choice: 'approve', label: 'yes, manually approve edits' }, layout), undefined);
  assert.equal(planAnswer(card('plan'), { choice: 'approve', label: 'Yes' }, sig('Yes', 'Yes')), undefined);
  assert.equal(planAnswer(card('plan'), { choice: 'once' }, layout), undefined);
});

test('question: the digit is the line whose label equals the picked label', () => {
  const layout = sig('Alpha', 'Beta', 'Type something else');
  const beta = planAnswer(card('question'), { choice: 'answer', label: 'Beta' }, layout);
  assert.equal(beta.frame, '2');
  assert.equal(beta.precondition.waitingFor, 'input needed');
  assert.equal(planAnswer(card('question'), { choice: 'skip' }).frame, '\u001b');
  assert.equal(planAnswer(card('question'), { choice: 'answer', label: 'Beta' }), undefined);
  assert.equal(planAnswer(card('question'), { choice: 'answer', label: 'Gamma' }, layout), undefined);
});

test('question: Unicode, RTL and combining labels compare exactly, never folded', () => {
  const composed = 'caf\u00e9';
  const combining = 'cafe\u0301';
  assert.equal(planAnswer(card('question'), { choice: 'answer', label: composed }, sig('x', composed)).frame, '2');
  assert.equal(planAnswer(card('question'), { choice: 'answer', label: composed }, sig('x', combining)), undefined);
  const rtl = '\u05e9\u05dc\u05d5\u05dd';
  assert.equal(planAnswer(card('question'), { choice: 'answer', label: rtl }, sig(rtl)).frame, '1');
  assert.equal(planAnswer(card('question'), { choice: 'answer', label: '\u202e' + rtl }, sig(rtl)), undefined);
});

test('digit boundary: 9 is sent, 10 is not', () => {
  const nine = sig(...Array.from({ length: 9 }, (_, i) => `o${i + 1}`));
  assert.equal(planAnswer(card('question'), { choice: 'answer', label: 'o9' }, nine).frame, '9');
  const ten = sig(...Array.from({ length: 10 }, (_, i) => `o${i + 1}`));
  assert.equal(planAnswer(card('question'), { choice: 'answer', label: 'o10' }, ten), undefined);
  assert.equal(digitFor({ options: [{ n: 0, label: 'z' }] }, 'z'), undefined);
  assert.equal(digitFor({ options: [{ n: 1.5, label: 'z' }] }, 'z'), undefined);
  assert.equal(digitFor({ options: [{ n: '2', label: 'z' }] }, 'z'), undefined);
});

test('a card without a call id or fingerprint, an unknown kind or empty input gives no key', () => {
  assert.equal(planAnswer({ kind: 'permission', callId: '', fingerprint: 'x' }, { choice: 'once' }), undefined);
  assert.equal(planAnswer({ kind: 'permission', callId: 'a', fingerprint: '' }, { choice: 'once' }), undefined);
  assert.equal(planAnswer({ kind: 'dialog', callId: 'a', fingerprint: 'x' }, { choice: 'no' }), undefined);
  assert.equal(planAnswer({ kind: 'toString', callId: 'a', fingerprint: 'x' }, { choice: 'no' }), undefined);
  assert.equal(planAnswer(undefined, { choice: 'no' }), undefined);
  assert.equal(planAnswer(card('permission'), undefined), undefined);
  assert.equal(digitFor(undefined, 'a'), undefined);
  assert.equal(digitFor({ options: 'x' }, 'a'), undefined);
  assert.equal(digitFor(sig('a'), ''), undefined);
});

test('hostile text in a label never becomes a byte: the frame is always a table entry', () => {
  const hostile = '\u001b[200~rm -rf /\u001b[201~\r1';
  const out = planAnswer(card('question'), { choice: 'answer', label: hostile }, sig('Alpha', hostile));
  assert.equal(out.frame, '2');
  assert.ok(isAnswerFrame(out.frame));
});

test('a free-text line of the signature is never picked by label', () => {
  const layout = { options: [{ n: 1, label: 'Alpha' }, { n: 2, label: 'Type something else', free: true }] };
  assert.equal(planAnswer(card('question'), { choice: 'answer', label: 'Type something else' }, layout), undefined);
  assert.equal(planAnswer(card('question'), { choice: 'answer', label: 'Alpha' }, layout).frame, '1');
});
