'use strict';
// Which waiting messages a transcript holds: records of the tail (the delivery poll) and items about to be drawn (the page), one rule for both.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Claims, fromRecord, fromItem, commandFate, heldBy, EARLY_STAMP_MS } = require('../../src/core/delivery-match');
const probe = require('../../src/core/input-probe');

const T0 = Date.parse('2026-12-22T17:04:21.000Z');
let n = 0;
const record = (content, { at = T0, ...extra } = {}) => ({ type: 'user', uuid: `u${(n += 1)}`, timestamp: new Date(at).toISOString(), message: { role: 'user', content }, ...extra });
const midTurn = (prompt, at = T0) => ({ type: 'attachment', uuid: `a${(n += 1)}`, timestamp: new Date(at).toISOString(), attachment: { type: 'queued_command', commandMode: 'prompt', prompt, origin: { kind: 'human' } } });
const wait = (clientId, text, { sentAt = T0 - 100, failed = false } = {}) => ({ clientId, text, sentAt, failed });
const ids = (found) => found.map((w) => w.clientId);
const match = (waiting, records, claims = new Claims()) => ids(claims.match(waiting, records.map(fromRecord)));

const NOTICE = '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>';

test('a task notification or other system input is no prompt; a typed record with a human origin or none is', () => {
  assert.equal(probe.inputKind(record(NOTICE, { origin: { kind: 'task-notification' }, promptSource: 'system', isMeta: false })), undefined);
  assert.equal(probe.inputKind(record('x', { origin: { kind: 'task-notification' } })), undefined);
  assert.equal(probe.inputKind(record('x', { promptSource: 'system' })), undefined);
  assert.equal(probe.inputKind(record('x', { origin: { kind: 'human' }, promptSource: 'typed' })), 'prompt');
  assert.equal(probe.inputKind(record('x')), 'prompt');
});

test('a task notification settles neither a waiting nor a failed message', () => {
  const notice = record(NOTICE, { origin: { kind: 'task-notification' }, promptSource: 'system' });
  assert.deepEqual(match([wait('w', 'hello'), wait('f', 'there', { failed: true })], [notice]), []);
});

test('the oldest-left fallback takes a waiting message, never a failed one unless the record is picture-only', () => {
  assert.deepEqual(match([wait('f', 'hello', { failed: true })], [record('something else')]), []);
  assert.deepEqual(match([wait('f', 'hello', { failed: true }), wait('w', 'there')], [record('edited by the CLI')]), ['w']);
  const picture = record([{ type: 'image', source: { type: 'base64', data: 'AA' } }]);
  assert.deepEqual(match([wait('f', '[Image #1]', { failed: true })], [picture]), ['f']);
});

test('a mid-turn record stamped a little before the send is still that message; one far before is not', () => {
  const sentAt = T0 + 164;
  assert.deepEqual(match([wait('a', 'hi', { sentAt })], [midTurn('hi', T0)]), ['a']);
  assert.deepEqual(match([wait('a', 'hi', { sentAt })], [midTurn('hi', sentAt - EARLY_STAMP_MS)]), ['a']);
  assert.deepEqual(match([wait('a', 'hi', { sentAt })], [midTurn('hi', sentAt - EARLY_STAMP_MS - 1)]), []);
});

test('one record settles one of two identical messages, and is never used again', () => {
  const claims = new Claims();
  const first = midTurn('continue');
  const two = [wait('a', 'continue'), wait('b', 'continue')];
  assert.deepEqual(match(two, [first], claims), ['a']);
  assert.deepEqual(match([two[1]], [first], claims), []);
  assert.deepEqual(match([two[1]], [first, midTurn('continue', T0 + 10)], claims), ['b']);
});

test('a joined record settles every message it holds', () => {
  assert.deepEqual(match([wait('a', 'first one'), wait('b', 'second one'), wait('c', 'third')], [record('first one\n\nsecond one')]), ['a', 'b']);
});

test('a command record settles the command typed, by name and arguments, with no fallback', () => {
  const command = (name, args) => record(`<command-name>/${name}</command-name>\n<command-message>${name}</command-message>\n<command-args>${args}</command-args>`);
  assert.deepEqual(match([wait('m', 'plain'), wait('c', '/model  sonnet')], [command('model', 'sonnet')]), ['c']);
  assert.deepEqual(match([wait('c', '/model opus')], [command('model', 'sonnet')]), []);
  assert.deepEqual(match([wait('m', 'plain'), wait('c', '/context')], [command('status', '')]), []);
  assert.deepEqual(match([wait('s', '! ls -l')], [record('<bash-input> ls -l</bash-input>')]), ['s']);
  assert.deepEqual(match([wait('c', '/compact')], [{ type: 'system', subtype: 'local_command', uuid: 'l1', timestamp: new Date(T0).toISOString(), content: '<command-name>/compact</command-name><command-args></command-args>' }]), ['c']);
});

test('drawn items match the same way: a long paste that was cut, a picture message too large to draw, a command notice', () => {
  const claims = new Claims();
  const long = 'word '.repeat(100).trim();
  const item = (fields) => fromItem({ i: 0, id: `i${(n += 1)}`, ts: T0, ...fields });
  assert.deepEqual(ids(claims.match([wait('a', long)], [item({ k: 'user', text: long.slice(0, 50), cut: true })])), ['a']);
  assert.deepEqual(ids(claims.match([wait('b', 'see [Image #1]')], [item({ k: 'large', prompt: true })])), ['b']);
  assert.deepEqual(ids(claims.match([wait('c', '/model sonnet')], [item({ k: 'notice', variant: 'command', name: '/model', detail: 'sonnet' })])), ['c']);
  assert.equal(fromItem({ k: 'assistant', md: 'x' }), undefined);
  assert.equal(fromItem({ k: 'large', size: 1 }), undefined);
  assert.equal(fromItem({ k: 'notice', variant: 'task' }), undefined);
});

const stamp = (ms) => new Date(T0 + ms).toISOString();
const enqueue = (content, ms = 5) => ({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp(ms), sessionId: 's', content });
const localCommand = (name, args, ms = 5) => ({ type: 'system', subtype: 'local_command', uuid: `l${(n += 1)}`, timestamp: stamp(ms), content: `<command-name>/${name}</command-name>\n<command-args>${args}</command-args>` });

test('what the CLI did with a command typed during a turn: its own record, its queue entry, or nothing (a command it ran at once)', () => {
  assert.equal(commandFate([localCommand('model', 'sonnet')], '/model sonnet', T0), 'record');
  assert.equal(commandFate([enqueue('/compact')], '/compact', T0), 'queued');
  assert.equal(commandFate([enqueue('/compact'), localCommand('compact', '')], '/compact', T0), 'record', 'its record wins over its queue entry');
  assert.equal(commandFate([enqueue('/compact')], '/context', T0), undefined, 'another command\'s entry');
  assert.equal(commandFate([enqueue('/model opus')], '/model sonnet', T0), undefined, 'other arguments');
  assert.equal(commandFate([enqueue('/rename  café-名前 ')], '/rename café-名前', T0), 'queued', 'white space folded, Unicode kept');
  assert.equal(commandFate([enqueue('!ls -l')], '! ls -l', T0), 'queued');
  assert.equal(commandFate([enqueue('ls -l')], '!ls -l', T0), 'queued', 'a shell input queued without its !');
  // What a mid-turn /rename leaves (CLI 2.1.357): a title record with no time stamp, a dequeue of another input, and a meta reminder at the end of the turn.
  const rename = [{ type: 'custom-title', customTitle: 'dev/vk/x', sessionId: 's' }, { type: 'queue-operation', operation: 'dequeue', timestamp: stamp(10), sessionId: 's' },
    record('<system-reminder>\nThe user named this session "dev/vk/x".\n</system-reminder>', { at: T0 + 30000, isMeta: true, rowSource: 'local' })];
  assert.equal(commandFate(rename, '/rename dev/vk/x', T0), undefined);
  assert.equal(commandFate([record('/rename dev/vk/x', { at: T0 + 5 })], '/rename dev/vk/x', T0), undefined, 'a prompt that says the words is no command record');
  assert.equal(commandFate([], '/color red', T0), undefined);
  assert.equal(commandFate([enqueue('/rename x')], 'rename x', T0), undefined, 'a message that is not a command');
  assert.equal(commandFate([enqueue({ text: '/compact' }), null, {}], '/compact', T0), undefined, 'a malformed entry');
});

test('a command\'s queue entry or record counts from EARLY_STAMP_MS before the send, not earlier', () => {
  assert.equal(commandFate([enqueue('/compact', -EARLY_STAMP_MS)], '/compact', T0), 'queued');
  assert.equal(commandFate([enqueue('/compact', -EARLY_STAMP_MS - 1)], '/compact', T0), undefined);
  assert.equal(commandFate([localCommand('compact', '', -EARLY_STAMP_MS - 1)], '/compact', T0), undefined);
});

test('after a reload the whole transcript settles a saved message by its prompt and a saved command by its own record only', () => {
  const left = [{ id: 'p', text: 'hello there', sentAt: T0 }, { id: 'c', text: '/model sonnet', sentAt: T0 }, { id: 'later', text: 'hello there', sentAt: T0 + 10000 }];
  const idsOf = (found) => found.map((i) => i.id);
  assert.deepEqual(idsOf(heldBy(record('/model sonnet', { at: T0 + 5 }), left)), [], 'a prompt that says the command is not its record');
  assert.deepEqual(idsOf(heldBy(localCommand('model', 'opus'), left)), [], 'other arguments');
  assert.deepEqual(idsOf(heldBy(localCommand('model', 'sonnet'), left)), ['c']);
  assert.deepEqual(idsOf(heldBy(record('hello there\n\nand more', { at: T0 + 5 }), left)), ['p'], 'a joined record; the one sent after it stays');
  assert.deepEqual(idsOf(left), ['later']);
  assert.deepEqual(idsOf(heldBy(record('hello there', { at: T0 + 9999 }), left)), [], 'a record before the send');
  assert.deepEqual(idsOf(heldBy({ type: 'custom-title', customTitle: 'x' }, left)), []);
  assert.deepEqual(idsOf(heldBy(record([{ type: 'image', source: { type: 'base64', data: 'AA' } }], { at: T0 + 20000 }), left)), [], 'no fallback for a picture-only record');
  assert.deepEqual(idsOf(heldBy(record('<bash-input>ls</bash-input>', { at: T0 + 20000 }), [{ id: 's', text: '!ls', sentAt: T0 }])), ['s']);
});
