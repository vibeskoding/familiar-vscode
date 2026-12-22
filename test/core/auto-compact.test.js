'use strict';
// The auto-compact state machine on the record shapes of the spike (docs/chat-panel/spikes/compaction.md, 2026-12-22).
const test = require('node:test');
const assert = require('node:assert/strict');
const ac = require('../../src/core/auto-compact');

const user = (text, extra = {}) => ({ type: 'user', uuid: `u-${text}`, message: { role: 'user', content: text }, ...extra });
const tooLong = (text = 'Prompt is too long', extra = {}) => ({ type: 'assistant', uuid: `e-${text}`, isApiErrorMessage: true, error: 'invalid_request', message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text }] }, ...extra });
const boundary = (uuid, trigger = 'auto') => ({ type: 'system', subtype: 'compact_boundary', uuid, timestamp: '2026-12-22T14:32:00.000Z', compactMetadata: { trigger, preTokens: 977000, postTokens: 16000 } });
const view = (records, extra = {}) => ({ records, working: false, enabled: true, now: 1000, ...extra });

test('findTooLong: the newest error, the message that failed, and what follows', () => {
  const found = ac.findTooLong([user('first'), tooLong('Prompt is too long', { uuid: 'old' }), user('second prompt'), tooLong()]);
  assert.equal(found.prompt, 'second prompt');
  assert.equal(found.key, 'e-Prompt is too long');
  assert.deepEqual([found.cliTried, found.notCompactable, found.boundaryAfter], [false, false, false]);
  assert.equal(ac.findTooLong([user('x'), tooLong(), boundary('b1')]).boundaryAfter, true);
  assert.equal(ac.findTooLong([]), undefined);
  assert.equal(ac.findTooLong([user('x'), { type: 'assistant', message: { content: [{ type: 'text', text: 'Prompt is too long' }] } }]), undefined, 'an ordinary reply that says it is not an error record');
  assert.equal(ac.findTooLong([user('x'), tooLong('Prompt is too long', { isSidechain: true })]), undefined);
});

test('findTooLong: longer forms of the error; the failed prompt is plain text only', () => {
  assert.equal(ac.findTooLong([user('x'), tooLong('Prompt is too long · automatic compaction failed: unavailable model')]).cliTried, true);
  assert.equal(ac.findTooLong([user('x'), tooLong('Prompt is too long · this conversation is a single exchange and cannot be compacted')]).notCompactable, true);
  const withImage = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image', source: {} }] } };
  assert.equal(ac.findTooLong([withImage, tooLong()]).prompt, undefined, 'an image cannot be sent again');
  assert.equal(ac.findTooLong([user('<command-name>/foo</command-name>'), tooLong()]).prompt, undefined, 'a command is not re-queued');
  assert.equal(ac.findTooLong([user('real'), user('meta', { isMeta: true }), user('sum', { isCompactSummary: true }), tooLong()]).prompt, 'real');
  const blocks = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] } };
  assert.equal(ac.findTooLong([blocks, tooLong()]).prompt, 'a\nb');
  assert.equal(ac.findTooLong([user('   '), tooLong()]).prompt, undefined);
});

test('waits about 2 s for the CLI, then sends /compact once and queues the failed message; no second send for the same error', () => {
  const records = [user('big paste'), tooLong()];
  let r = ac.step(ac.initial(), view(records, { now: 1000 }));
  assert.deepEqual(r.effects, [{ type: 'wait', ms: 2000 }]);
  r = ac.step(r.state, view(records, { now: 2500 }));
  assert.deepEqual(r.effects, [{ type: 'wait', ms: 500 }], 'still inside the 2 s');
  r = ac.step(r.state, view(records, { now: 3000 }));
  assert.deepEqual(r.effects, [{ type: 'compact', prompt: 'big paste', key: 'e-Prompt is too long' }]);
  assert.equal(r.state.phase, 'compacting');
  // The same error never fires again, even after the machine goes back to idle.
  let again = ac.step({ ...r.state, phase: 'idle' }, view(records, { now: 99000 }));
  assert.deepEqual(again.effects, []);
  again = ac.step(r.state, view(records, { now: 4000, working: true }));
  assert.deepEqual(again.effects, [], 'while compacting nothing more is sent');
});

test('the CLI compacts by itself: a boundary after the error in time means Familiar adds nothing', () => {
  let r = ac.step(ac.initial(), view([user('x'), tooLong()], { now: 1000 }));
  r = ac.step(r.state, view([user('x'), tooLong(), boundary('b1')], { now: 2200 }));
  assert.deepEqual(r.effects, []);
  assert.equal(r.state.phase, 'idle');
  assert.deepEqual(ac.step(r.state, view([user('x'), tooLong(), boundary('b1')], { now: 9000 })).effects, [], 'and not later either');
});

test('the CLI already tried and failed, or there is nothing to compact: a failure is reported once and nothing is sent', () => {
  const cli = [user('x'), tooLong('Prompt is too long · automatic compaction failed: model unavailable')];
  let r = ac.step(ac.initial(), view(cli));
  assert.deepEqual(r.effects, [{ type: 'failed', reason: 'cli' }]);
  assert.deepEqual(ac.step(r.state, view(cli, { now: 9000 })).effects, []);
  const single = [user('x'), tooLong('Prompt is too long · this conversation is a single exchange and cannot be compacted')];
  assert.deepEqual(ac.step(ac.initial(), view(single)).effects, [{ type: 'failed', reason: 'single' }]);
});

test('the setting off: the error is left alone and never acted on later when the setting turns on', () => {
  const records = [user('x'), tooLong()];
  let r = ac.step(ac.initial(), view(records, { enabled: false }));
  assert.deepEqual(r.effects, []);
  r = ac.step(r.state, view(records, { enabled: true, now: 99000 }));
  assert.deepEqual(r.effects, [], 'the old error is handled');
  r = ac.step(r.state, view([...records, user('y'), tooLong('Prompt is too long', { uuid: 'new', ...{} })].map((x, i) => (i === 3 ? { ...x, uuid: 'e2' } : x)), { now: 100000 }));
  assert.deepEqual(r.effects, [{ type: 'wait', ms: 2000 }], 'a new error starts a new wait');
});

test('compacting ends on a new boundary; a failure when the error comes back or the session goes idle with no boundary', () => {
  const base = [user('x'), tooLong()];
  const sent = ac.compactionSent(ac.initial(), base, 1000);
  assert.equal(sent.phase, 'compacting');
  assert.deepEqual(ac.step(sent, view([...base, boundary('b1')], { now: 5000 })).effects, [{ type: 'done' }]);
  // Working: no verdict, however long.
  assert.deepEqual(ac.step(sent, view(base, { now: 999999, working: true })).effects, []);
  // Idle without a boundary: a wait first, then the failure.
  let r = ac.step(sent, view(base, { now: 2000 }));
  assert.deepEqual(r.effects, [{ type: 'wait', ms: 2000 }]);
  r = ac.step(r.state, view(base, { now: 3500 }));
  assert.deepEqual(r.effects, [{ type: 'wait', ms: 500 }]);
  r = ac.step(r.state, view(base, { now: 4000 }));
  assert.deepEqual(r.effects, [{ type: 'failed', reason: 'none' }]);
  assert.equal(r.state.phase, 'idle');
  // The error comes back after the send.
  const second = tooLong('Prompt is too long', { uuid: 'again' });
  assert.deepEqual(ac.step(sent, view([...base, user('retry'), second], { now: 2000, working: true })).effects, [{ type: 'failed', reason: 'again' }]);
});

test('a second compaction is told from the first by its own boundary key; a boundary without uuid or timestamp still counts', () => {
  const first = [boundary('b1')];
  const sent = ac.compactionSent(ac.initial(), first, 1);
  assert.deepEqual(ac.step(sent, view(first, { working: true })).effects, [], 'the old boundary is the baseline, not the end');
  assert.deepEqual(ac.step(sent, view([...first, boundary('b2')])).effects, [{ type: 'done' }]);
  assert.equal(ac.lastBoundaryKey([{ type: 'system', subtype: 'compact_boundary' }]), '#0');
  assert.equal(ac.lastBoundaryKey([]), '');
});

test('a stale error does nothing: a later successful turn or a later prompt makes it history (an old session opened again)', () => {
  const reply = { type: 'assistant', uuid: 'r1', message: { role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'done' }] } };
  for (const after of [[user('again'), reply], [user('a new prompt')], [reply], [user('again'), tooLong('Some other API error', { uuid: 'other' })]]) {
    const records = [user('x'), tooLong(), ...after];
    assert.equal(ac.findTooLong(records), undefined, JSON.stringify(after).slice(0, 60));
    assert.deepEqual(ac.step(ac.initial(), view(records, { now: 99000 })).effects, []);
  }
  const quiet = [user('x'), tooLong(), { type: 'system', subtype: 'turn_duration' }, { type: 'queue-operation', operation: 'enqueue' }, user('meta', { isMeta: true }), user('side', { isSidechain: true })];
  assert.equal(ac.findTooLong(quiet).prompt, 'x', 'bookkeeping records do not make it stale');
});

test('only text the user typed is queued again: injected records give no prompt, and no older message stands in for them', () => {
  const injected = [
    user('<teammate-message teammate_id="a">do it</teammate-message>'), user('  <user-prompt-submit-hook>x</user-prompt-submit-hook>'), user('<task-notification>done</task-notification>'),
    user('from the harness', { rowSource: 'harness' }), user('from the system', { promptSource: 'system' }), user('from a peer', { origin: { kind: 'peer' } }),
  ];
  for (const last of injected) assert.equal(ac.findTooLong([user('older typed'), last, tooLong()]).prompt, undefined, last.message.content);
  assert.equal(ac.findTooLong([user('typed', { origin: { kind: 'human' }, promptSource: 'typed' }), tooLong()]).prompt, 'typed');
  assert.equal(ac.findTooLong([user('a < b and <3'), tooLong()]).prompt, 'a < b and <3');
  const long = 'y'.repeat(500000);
  assert.equal(ac.findTooLong([user(long), tooLong()]).prompt.length, long.length);
});

test('boundaryAfterError: the first boundary after that error, else nothing', () => {
  const records = [boundary('before'), user('x'), tooLong(), boundary('ours', 'manual'), boundary('later')];
  assert.equal(ac.boundaryAfterError(records, 'e-Prompt is too long'), 'ours');
  assert.equal(ac.boundaryAfterError(records, 'unknown'), undefined);
  assert.equal(ac.boundaryAfterError(records.slice(0, 3), 'e-Prompt is too long'), undefined);
});
