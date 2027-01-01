'use strict';
// Plan comments and the "Send feedback" message (core/plan-review.js), and the plan answers of the hook protocol.
const test = require('node:test');
const assert = require('node:assert/strict');
const review = require('../../src/core/plan-review');
const hook = require('../../src/core/hook-protocol');
const items = require('../../src/core/transcript-items');

const SID = '11111111-1111-4111-8111-111111111111';
const memento = (data = {}) => ({ data, get(key) { return this.data[key]; }, update(key, value) { this.data[key] = JSON.parse(JSON.stringify(value)); } });
const request = { toolName: 'ExitPlanMode', toolInput: { plan: '# P', planFilePath: '/p.md' } };
const decisionOf = (answer) => { const raw = hook.buildDecision('plan', request, answer); return raw && JSON.parse(raw).hookSpecificOutput.decision; };

test('the message lists the comments in the order of the text, each with its quoted lines, then the note', () => {
  const comments = [{ start: 40, quote: 'second\nline', text: 'Later.' }, { start: 2, quote: '  first ', text: 'Héllo 👋' }];
  assert.equal(review.feedbackMessage(comments, ' Also this. '),
    `${review.FEEDBACK_HEADER}\n\n1. On:\n> first\n\nHéllo 👋\n\n2. On:\n> second\n> line\n\nLater.\n\nGeneral note:\nAlso this.`);
});

test('a note alone is a message; nothing at all is none', () => {
  assert.equal(review.feedbackMessage([], 'Shorter.'), `${review.FEEDBACK_HEADER}\n\nGeneral note:\nShorter.`);
  assert.equal(review.feedbackMessage([], '  ​ '), '');
});

test('comments are kept per session and plan, edited and deleted, and survive a new store', () => {
  const kept = memento();
  const store = new review.ReviewStore({ memento: kept });
  const key = review.planKey('# A');
  const a = store.add(SID, key, { start: 3, quote: 'word', text: 'x' });
  const b = store.add(SID, key, { start: 9, quote: 'other', text: 'y' });
  assert.equal(store.add(SID, key, { start: 1, quote: 'q', text: '   ' }), undefined);
  assert.equal(store.add(SID, key, { start: -1, quote: 'q', text: 'z' }), undefined);
  assert.equal(store.add(SID, key, { start: 0, quote: ' ', text: 'z' }), undefined);
  store.edit(SID, key, a.id, 'x2');
  store.remove(SID, key, b.id);
  store.setNote(SID, key, 'n');
  const again = new review.ReviewStore({ memento: kept });
  assert.deepEqual(again.read(SID, key), { comments: [{ id: a.id, start: 3, quote: 'word', text: 'x2' }], note: 'n' });
  assert.deepEqual(again.read(SID, review.planKey('# B')), { comments: [], note: '' });
  again.drop(SID);
  assert.deepEqual(new review.ReviewStore({ memento: kept }).read(SID, key), { comments: [], note: '' });
});

test('a session that goes on under a new id takes its comments along; other sessions keep theirs, and what the new id has is not replaced', () => {
  const OTHER = '22222222-2222-4222-8222-222222222222';
  const NEXT = '33333333-3333-4333-8333-333333333333';
  const kept = memento();
  const store = new review.ReviewStore({ memento: kept });
  store.setNote(SID, 'a', 'one');
  store.setNote(SID, 'b', 'two');
  store.setNote(OTHER, 'a', 'other');
  store.setNote(NEXT, 'b', 'newer');
  store.move(SID, NEXT);
  const again = new review.ReviewStore({ memento: kept });
  assert.deepEqual([[NEXT, 'a'], [NEXT, 'b'], [OTHER, 'a'], [SID, 'a'], [SID, 'b']].map(([id, key]) => again.read(id, key).note), ['one', 'newer', 'other', '', '']);
  store.move(SID, SID);
  store.move(NEXT, NEXT);
  assert.equal(store.read(NEXT, 'a').note, 'one', 'the same id changes nothing');
});

test('records untouched past the keep time go at the next write', () => {
  let now = 1000;
  const store = new review.ReviewStore({ memento: memento(), now: () => now });
  store.setNote(SID, 'old', 'a');
  now += review.KEEP_MS;
  store.setNote(SID, 'edge', 'b');
  assert.equal(store.read(SID, 'old').note, 'a');
  now += 1;
  store.setNote(SID, 'new', 'c');
  assert.equal(store.read(SID, 'old').note, '');
  assert.equal(store.read(SID, 'edge').note, 'b');
});

test('the summary marks a message that cannot be delivered, and it is refused, never cut', () => {
  const store = new review.ReviewStore({ memento: memento() });
  store.setNote(SID, review.planKey('# P'), 'n'.repeat(hook.LIMITS.DECISION_BYTES));
  assert.equal(store.summary(SID, '# P').tooLong, true);
  assert.equal(decisionOf({ choice: 'feedback', message: 'n'.repeat(hook.LIMITS.DECISION_BYTES) }), undefined);
  const long = 'é'.repeat(5000);
  assert.equal(decisionOf({ choice: 'feedback', message: long }).message, long);
});

test('the plan answers are the dialog choices: manual edits, auto mode, keep planning with or without feedback', () => {
  assert.deepEqual(decisionOf({ choice: 'approve' }), { behavior: 'allow', updatedInput: request.toolInput, updatedPermissions: [{ type: 'setMode', mode: 'default', destination: 'session' }] });
  assert.deepEqual(decisionOf({ choice: 'auto' }).updatedPermissions, [{ type: 'setMode', mode: 'auto', destination: 'session' }]);
  assert.equal(decisionOf({ choice: 'feedback', message: 'm' }).behavior, 'deny');
  assert.equal(decisionOf({ choice: 'feedback', message: '' }), undefined);
  assert.equal(decisionOf({ choice: 'session' }), undefined);
});

test('"ask before edits" leaves a looser mode: approve sets default whatever the session ran in', () => {
  for (const mode of ['auto', 'acceptEdits', 'bypassPermissions']) {
    const out = JSON.parse(hook.buildDecision('plan', { ...request, mode }, { choice: 'approve' })).hookSpecificOutput.decision;
    assert.deepEqual(out.updatedPermissions, [{ type: 'setMode', mode: 'default', destination: 'session' }], mode);
  }
});

test('the first approval sends the mode the CLI would offer: auto, accept edits without auto, bypass when bypass was on', () => {
  for (const mode of ['auto', 'acceptEdits', 'bypassPermissions']) {
    assert.equal(decisionOf({ choice: 'auto', mode }).updatedPermissions[0].mode, mode);
  }
  assert.equal(decisionOf({ choice: 'auto', mode: 'plan' }), undefined);
});

test('the transcript shows a refusal reason as feedback only when Familiar sent it, and finds the newest plan', () => {
  const use = (id, plan) => ({ message: { content: [{ type: 'tool_use', id, name: 'ExitPlanMode', input: { plan } }] } });
  const done = (id, content, isError) => ({ message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });
  const feedback = `${review.FEEDBACK_HEADER}\n\n1. On:\n> a\n\nb`;
  const found = (call, text, more) => ({ text, use: { call, plan: review.planKey(text) }, ...more });
  assert.deepEqual(items.planOf([use('t1', 'old'), done('t1', feedback, true)]), found('t1', 'old', { outcome: 'rejected', feedback }));
  assert.deepEqual(items.planOf([use('t1', 'old'), done('t1', feedback, true), use('t2', 'new')]), found('t2', 'new'));
  assert.deepEqual(items.planOf([use('t1', 'p'), done('t1', [{ type: 'text', text: 'The user does not want to proceed' }], true)]), found('t1', 'p', { outcome: 'rejected' }));
  assert.deepEqual(items.planOf([use('t1', 'p'), done('t1', 'User has approved your plan.')]), found('t1', 'p', { outcome: 'approved' }));
  // The CLI's result names the plan it went on with: an edited one is shown, known by the one it was asked about.
  const ran = (plan) => ({ ...done('t1', 'User has approved your plan.'), toolUseResult: { plan }, timestamp: '2027-01-01T00:00:05.000Z' });
  const edited = items.planOf([{ ...use('t1', 'asked'), timestamp: '2027-01-01T00:00:00.000Z' }, ran('changed')]);
  assert.deepEqual(edited, { text: 'changed', use: { call: 't1', plan: review.planKey('asked'), from: Date.parse('2027-01-01T00:00:00.000Z'), to: Date.parse('2027-01-01T00:00:05.000Z') }, outcome: 'approved', edited: true });
  assert.equal(items.planOf([use('t1', 'asked'), ran('asked')]).edited, undefined);
  assert.equal(items.planOf([use('t1', 'asked'), { ...ran('changed'), message: done('t1', 'x', true).message }]).text, 'asked', 'a refused call ran nothing');
  assert.equal(items.planOf([done('t1', 'x')]), undefined);
});

test('auto mode reads as unavailable only when the capability snapshot shows it for exactly this model', () => {
  const { autoUnavailable } = require('../../src/core/cli-capabilities');
  const snapshot = { models: [{ id: 'claude-a-2', value: 'a', autoMode: true }, { id: 'claude-b-1', value: 'b', autoMode: false }] };
  assert.equal(autoUnavailable(snapshot, 'claude-b-1'), true);
  assert.equal(autoUnavailable(snapshot, 'claude-b-1[1m]'), true);
  for (const raw of ['claude-a-2', 'claude-b-0', undefined]) assert.equal(autoUnavailable(snapshot, raw), false, String(raw));
  assert.equal(autoUnavailable(undefined, 'claude-b-1'), false);
  assert.equal(autoUnavailable({ models: [{ id: 'claude-b-1', autoMode: false }] }, 'claude-b-1'), false, 'a CLI that reports no auto mode says nothing');
});
