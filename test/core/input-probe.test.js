'use strict';
// What the composer reads from a transcript tail: arrival of a message, a draft that may remain (S2), and the footer's facts.
const test = require('node:test');
const assert = require('node:assert/strict');
const probe = require('../../src/core/input-probe');

const T0 = Date.parse('2026-12-22T10:00:00.000Z');
const at = (s) => new Date(T0 + s * 1000).toISOString();
const user = (text, s, extra = {}) => ({ type: 'user', timestamp: at(s), message: { role: 'user', content: text }, ...extra });
const reply = (s, extra = {}) => ({
  type: 'assistant', timestamp: at(s), effort: 'high', message: { model: 'claude-haiku-5-5', usage: { input_tokens: 2, cache_read_input_tokens: 1000, cache_creation_input_tokens: 500 } }, ...extra,
});

test('parseTail skips the cut first line, garbage and non-objects', () => {
  const text = ['cut off","x":1}', '{"type":"user"}', 'null', '[1]', '{bad', '{"type":"assistant"}'].join('\n');
  assert.deepEqual(probe.parseTail(text).map((r) => r.type), ['user', 'assistant']);
});

test('inputKind tells prompts, command records and interrupts from tool results, meta and sidechain records', () => {
  assert.equal(probe.inputKind(user('hello', 0)), 'prompt');
  assert.equal(probe.inputKind(user([{ type: 'text', text: 'hi' }], 0)), 'prompt');
  assert.equal(probe.inputKind(user('<command-name>/context</command-name> <command-args></command-args>', 0)), 'command');
  assert.equal(probe.inputKind(user('<local-command-stdout>ok</local-command-stdout>', 0)), undefined);
  assert.equal(probe.inputKind(user('<local-command-caveat>x</local-command-caveat>', 0, { isMeta: true })), undefined);
  assert.equal(probe.inputKind(user('[Request interrupted by user]', 0)), 'interrupt');
  assert.equal(probe.inputKind(user('[Request interrupted by user for tool use]', 0)), 'interrupt');
  assert.equal(probe.inputKind(user([{ type: 'tool_result', content: 'x' }], 0)), undefined);
  assert.equal(probe.inputKind(user('side', 0, { isSidechain: true })), undefined);
  assert.equal(probe.inputKind(user('harness text', 0, { rowSource: 'harness' })), undefined);
  assert.equal(probe.inputKind(reply(0)), undefined);
  assert.equal(probe.inputKind(undefined), undefined);
});

test('inputsSince counts prompts and commands at or after the time, and queue entries unless asked not to', () => {
  const records = [user('old', -10), user('new', 1), user('<command-name>/x</command-name>', 2), { type: 'queue-operation', operation: 'enqueue', timestamp: at(3), content: 'q' }, { type: 'queue-operation', operation: 'dequeue', timestamp: at(4) }];
  assert.equal(probe.inputsSince(records, T0), 3);
  assert.equal(probe.inputsSince(records, T0, { queued: false }), 2);
  assert.equal(probe.inputsSince(records, T0 + 1000), 3);
  assert.equal(probe.inputsSince(records, T0 + 1001), 2);
  assert.equal(probe.inputsSince([], T0), 0);
});

test('a command that runs locally is a command through its system local_command record; its meta stdout record is nothing', () => {
  const local = { type: 'system', subtype: 'local_command', timestamp: at(1), content: '<command-name>/context</command-name>' };
  assert.equal(probe.inputKind(local), 'command');
  assert.equal(probe.inputKind({ ...local, content: '<local-command-stdout>x</local-command-stdout>' }), undefined);
  assert.equal(probe.inputKind({ type: 'user', isMeta: true, rowSource: 'local', timestamp: at(1), message: { content: '## Context Usage' } }), undefined);
  assert.equal(probe.inputsSince([local], T0), 1);
  assert.equal(probe.draftMayRemain([user('essay', 0), local]), false, 'a command ends the scan: nothing is left in the box');
});

test('a shell command is a command through its bash-input record; its stdout record is nothing (observed with "! echo famspike")', () => {
  assert.equal(probe.inputKind(user('<bash-input> echo famspike</bash-input>', 0)), 'command');
  assert.equal(probe.inputKind(user('<bash-stdout>famspike</bash-stdout><bash-stderr></bash-stderr>', 0)), undefined);
  assert.equal(probe.inputKind(user('<bash-stderr>Command failed: it was not run</bash-stderr>', 0)), undefined, 'a command the CLI did not run');
  assert.equal(probe.inputKind(user('<local-command-stderr>no</local-command-stderr>', 0)), undefined);
  assert.equal(probe.inputsSince([user('<bash-input> echo famspike</bash-input>', 1)], T0), 1);
  assert.equal(probe.draftMayRemain([user('essay', 0), user('<bash-input> ls</bash-input>', 1)]), false);
});

test('draftMayRemain with an age: a prompt younger than the minimum is a turn, not a restored draft', () => {
  const records = [user('essay', 0)];
  assert.equal(probe.draftMayRemain(records, { nowMs: T0 + 1999, minAgeMs: 2000 }), false);
  assert.equal(probe.draftMayRemain(records, { nowMs: T0 + 2000, minAgeMs: 2000 }), true);
  assert.equal(probe.draftMayRemain(records), true);
});

test('interruptedSince looks for the interrupt record after the time', () => {
  const records = [user('[Request interrupted by user]', 5)];
  assert.equal(probe.interruptedSince(records, T0), true);
  assert.equal(probe.interruptedSince(records, T0 + 6000), false);
});

test('draftMayRemain: a last prompt with no reply and no interrupt may have left its text in the box', () => {
  assert.equal(probe.draftMayRemain([user('essay', 0)]), true);
  assert.equal(probe.draftMayRemain([user('essay', 0), reply(1)]), false);
  assert.equal(probe.draftMayRemain([user('essay', 0), user('[Request interrupted by user]', 1)]), false);
  assert.equal(probe.draftMayRemain([user('a', 0), reply(1), user('b', 2)]), true);
  assert.equal(probe.draftMayRemain([]), false);
  assert.equal(probe.draftMayRemain([user('essay', 0), reply(1, { isApiErrorMessage: true })]), true);
  assert.equal(probe.draftMayRemain([user('essay', 0), reply(1, { message: { model: '<synthetic>' } })]), true);
});

test('sessionInfo: mode, model, effort and context tokens from the newest records; undefined when absent', () => {
  const records = [
    { type: 'permission-mode', permissionMode: 'plan', sessionId: 's' }, reply(1), { type: 'permission-mode', permissionMode: 'acceptEdits' },
    reply(2, { effort: 'low', message: { model: 'claude-sonnet-5', usage: { input_tokens: 10, cache_read_input_tokens: 90, cache_creation_input_tokens: 0 } } }),
  ];
  assert.deepEqual(probe.sessionInfo(records), { mode: 'acceptEdits', model: 'claude-sonnet-5', effort: 'low', ultracode: undefined, contextTokens: 100 });
  assert.deepEqual(probe.sessionInfo([]), { mode: undefined, model: undefined, effort: undefined, ultracode: undefined, contextTokens: undefined });
  assert.equal(probe.sessionInfo([{ type: 'permission-mode', permissionMode: 7 }]).mode, undefined);
  assert.equal(probe.sessionInfo([{ type: 'permission-mode', permissionMode: 'plan' }, user('hi', 1, { permissionMode: 'bypassPermissions' })]).mode, 'bypassPermissions', 'the mode is on every prompt');
  assert.equal(probe.sessionInfo([reply(1, { isSidechain: true })]).model, undefined);
});

test('lastPrompt is the text of the newest typed prompt, not a command, a stop or a tool result', () => {
  const user = (content) => ({ type: 'user', timestamp: '2026-12-29T00:00:00Z', message: { role: 'user', content } });
  assert.equal(probe.lastPrompt([user('old'), user('a\nb'), user('<command-name>/compact</command-name>'), user([{ type: 'text', text: '[Request interrupted by user]' }]), user([{ type: 'tool_result', content: 'x' }])]), 'a\nb');
  assert.equal(probe.lastPrompt([]), undefined);
});
