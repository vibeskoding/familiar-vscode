'use strict';
// Which sent messages the records of a transcript hold: one ledger for every reader. The rule at work in the panel is in one-bubble.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Deliveries, FileOrder, sourcesOf, sourceAt, commandFate, isQueued } = require('../../src/core/delivery-match');
const probe = require('../../src/core/input-probe');
const { summarise } = require('../../src/core/record-tail');

const T0 = Date.parse('2026-12-22T17:04:21.000Z');
let n = 0;
const record = (content, { at = T0, ...extra } = {}) => ({ type: 'user', uuid: `u${(n += 1)}`, timestamp: new Date(at).toISOString(), message: { role: 'user', content }, ...extra });
const midTurn = (prompt, at = T0) => ({ type: 'attachment', uuid: `a${(n += 1)}`, timestamp: new Date(at).toISOString(), attachment: { type: 'queued_command', commandMode: 'prompt', prompt, origin: { kind: 'human' } } });
const wait = (clientId, text, sentAt = T0 - 100) => ({ clientId, text, sentAt });
const ledger = (...messages) => {
  const made = new Deliveries();
  for (const message of messages) made.add(message);
  return made;
};
const match = (messages, records) => ledger(...messages).match(sourcesOf(records)).taken.map((t) => t.clientId);
const picture = () => record([{ type: 'image', source: { type: 'base64', data: 'AA' } }]);

const NOTICE = '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>';

test('a task notification or other system input is no prompt; a typed record with a human origin or none is', () => {
  assert.equal(probe.inputKind(record(NOTICE, { origin: { kind: 'task-notification' }, promptSource: 'system', isMeta: false })), undefined);
  assert.equal(probe.inputKind(record('x', { origin: { kind: 'task-notification' } })), undefined);
  assert.equal(probe.inputKind(record('x', { promptSource: 'system' })), undefined);
  assert.equal(probe.inputKind(record('x', { origin: { kind: 'human' }, promptSource: 'typed' })), 'prompt');
  assert.equal(probe.inputKind(record('x')), 'prompt');
});

test('a task notification takes no message', () => {
  assert.deepEqual(match([wait('w', 'hello')], [record(NOTICE, { origin: { kind: 'task-notification' }, promptSource: 'system' })]), []);
});

test('a prompt that says something else takes nothing: another client typed it', () => {
  assert.deepEqual(match([wait('w', 'hello')], [record('something else'), midTurn('hell'), record('hello there')]), []);
});

test('a picture alone takes the message that was one, else the oldest that carries one, never plain words', () => {
  assert.deepEqual(match([wait('w', 'words'), wait('l', 'look [Image #1]'), wait('p', '[Image #1]')], [picture()]), ['p']);
  assert.deepEqual(match([wait('w', 'words'), wait('l', 'look [Image #1]')], [picture()]), ['l']);
  assert.deepEqual(match([wait('w', 'words')], [picture()]), []);
});

test('after the send is the place in the file: an older stamp behind a newer queue entry counts, a record before the send never does', () => {
  const entry = (at) => ({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date(at).toISOString(), content: 'x' });
  assert.deepEqual(match([wait('a', 'hi', T0)], [entry(T0 + 60000), midTurn('hi', T0 - 5000)]), ['a'], 'however old its own stamp is');
  assert.deepEqual(match([wait('a', 'hi', T0)], [midTurn('hi', T0)]), ['a'], 'the same millisecond');
  assert.deepEqual(match([wait('a', 'hi', T0)], [midTurn('hi', T0 - 1), entry(T0 + 60000)]), [], 'it stands before everything written since');
  const order = new FileOrder();
  assert.deepEqual([...order.sources([entry(T0 + 9)]), ...order.sources([midTurn('hi', T0)])].map((s) => s.at), [T0 + 9], 'the place goes on over batches');
  assert.equal(sourceAt({ id: 'r', at: T0 + 9, record: midTurn('hi', T0) }).at, T0 + 9);
  assert.equal(sourceAt({ id: 'r', at: T0, record: midTurn('hi', T0 + 9) }).at, T0 + 9);
});

test('a stamp nobody typed at says nothing about the place: a tool input that names a far day', () => {
  const reply = { type: 'assistant', uuid: 'x', timestamp: '2030-01-01T00:00:00.000Z', message: { content: [] } };
  assert.deepEqual(match([wait('a', 'hi', T0)], [reply, midTurn('hi', T0 - 1)]), []);
});

test('one record takes one of two identical messages, the older, and says so ever after', () => {
  const book = ledger(wait('b', 'continue', T0 - 50), wait('a', 'continue'));
  const first = midTurn('continue');
  const second = midTurn('continue', T0 + 10);
  assert.deepEqual(book.match(sourcesOf([first])).taken, [{ clientId: 'a', record: first.uuid }]);
  assert.deepEqual(book.match(sourcesOf([first])).taken, []);
  assert.deepEqual(book.heldBy(first.uuid), ['a']);
  assert.equal(book.isWaiting('b'), true);
  assert.deepEqual(book.match(sourcesOf([first, second])).taken, [{ clientId: 'b', record: second.uuid }]);
  book.add(wait('a', 'continue'));
  assert.equal(book.isWaiting('a'), false, 'a message that was taken is never waited for again');
  assert.deepEqual(book.heldBy('unknown'), []);
});

test('one that was called Not sent is looked at last: the same words sent again take the record, and a late first record still finds the first', () => {
  const book = ledger(wait('lost', 'lanjut', T0), wait('again', 'lanjut', T0 + 60000));
  book.lose('lost');
  const second = record('lanjut', { at: T0 + 60010 });
  assert.deepEqual(book.match(sourcesOf([second])).taken, [{ clientId: 'again', record: second.uuid }]);
  const late = record('lanjut', { at: T0 + 61000 });
  assert.deepEqual(book.match(sourcesOf([late])).taken, [{ clientId: 'lost', record: late.uuid }]);
  const only = ledger({ ...wait('lost', 'lanjut', T0), lost: true });
  assert.deepEqual(only.match(sourcesOf([record('lanjut', { at: T0 + 9 })])).taken.map((t) => t.clientId), ['lost'], 'with no other it is the message');
  const retried = ledger({ ...wait('a', 'lanjut', T0), lost: true }, wait('b', 'lanjut', T0 + 1));
  retried.add(wait('a', 'lanjut', T0 + 5));
  assert.deepEqual(retried.match(sourcesOf([record('lanjut', { at: T0 + 9 })])).taken.map((t) => t.clientId), ['a'], 'sent again, it is on its way as any other');
});

test('a picture too large to read is the picture on its way, not words that were lost before it', () => {
  const book = ledger({ ...wait('words', 'please fix the login', T0), lost: true }, wait('pic', '[Image #1]', T0 + 5000));
  const line = JSON.stringify(record([{ type: 'text', text: '[Image #1]' }, { type: 'image', source: { data: 'A'.repeat(1500000) } }], { at: T0 + 5100 }));
  assert.deepEqual(book.match(sourcesOf([summarise(line.slice(0, 8192), line.slice(-8192))])).taken.map((t) => t.clientId), ['pic']);
});

test('one record joined from a lost and a new message holds both, each line once', () => {
  const lost = { ...wait('lost', 'first', T0), lost: true };
  assert.deepEqual(match([lost, wait('new', 'second', T0 + 1)], [record('first\n\nsecond', { at: T0 + 2 })]).sort(), ['lost', 'new']);
  assert.deepEqual(match([wait('a', 'ok', T0), wait('b', 'ok', T0 + 1), wait('c', 'yes', T0 + 1)], [record('ok\nyes', { at: T0 + 2 })]).sort(), ['a', 'c']);
  assert.deepEqual(match([wait('a', 'ok', T0), wait('b', 'ok', T0 + 1), wait('c', 'yes', T0 + 1)], [record('ok\nyes\nok', { at: T0 + 2 })]).sort(), ['a', 'b', 'c']);
  assert.deepEqual(match([wait('a', 'ok\nyes', T0), wait('b', 'yes\nno', T0 + 1)], [record('ok\nyes\nno', { at: T0 + 2 })]), ['a'], 'they share a line');
});

test('a message typed again keeps the time of its first try, and takes its new words', () => {
  const book = ledger(wait('a', 'old words', T0));
  book.add(wait('a', 'new words', T0 + 5000));
  assert.deepEqual(book.match(sourcesOf([midTurn('old words', T0 + 1)])).taken, []);
  assert.deepEqual(book.match(sourcesOf([midTurn('new words', T0 + 2)])).taken.length, 1);
});

test('a dropped message is taken by no record', () => {
  const book = ledger(wait('a', 'hi'), wait('b', 'hi'));
  book.drop('a');
  assert.deepEqual(book.match(sourcesOf([midTurn('hi'), midTurn('hi')])).taken.map((t) => t.clientId), ['b']);
});

test('a joined record takes every message that stands in it as whole lines, in order; words inside a line are not a message', () => {
  assert.deepEqual(match([wait('a', 'first one'), wait('b', 'second one'), wait('c', 'third')], [record('first one\n\nsecond one')]), ['a', 'b']);
  assert.deepEqual(match([wait('a', 'go'), wait('b', 'go')], [record('go\n\ngo')]), ['a', 'b']);
  assert.deepEqual(match([wait('a', 'go'), wait('b', 'go'), wait('c', 'go')], [record('go\n\ngo')]), ['a', 'b']);
  assert.deepEqual(match([wait('a', 'ok')], [record('that is ok\nlook into it')]), []);
  assert.deepEqual(match([wait('a', 'one\n\ntwo')], [record('zero\none\ntwo\nthree')]), ['a'], 'blank lines apart');
});

test('a message typed right behind what a stop put back into the box is in the record of both (seen 2026-12-30: it read "waiting for the agent" for an hour)', () => {
  const stopped = record('paper dicky', { at: T0 });
  const glued = record('paper dickysorry, paper billy/irvanda', { at: T0 + 11000 });
  const mine = wait('w', 'sorry, paper billy/irvanda', T0 + 10000);
  assert.deepEqual(match([mine], [stopped, glued]), ['w']);
  const live = ledger();
  live.match(sourcesOf([stopped]));
  live.add(mine);
  assert.deepEqual(live.match(sourcesOf([glued])).taken, [{ clientId: 'w', record: glued.uuid }], 'read one at a time');
  const reloaded = ledger();
  reloaded.match(sourcesOf([stopped, glued, record('later', { at: T0 + 20000 })]));
  reloaded.add(mine);
  assert.deepEqual(reloaded.match(sourcesOf([stopped, glued])).taken, [{ clientId: 'w', record: glued.uuid }], 'found after a reload, when the list was read before the message was known');
  const popped = { type: 'queue-operation', operation: 'popAll', timestamp: new Date(T0 + 1).toISOString(), content: 'taken back' };
  assert.deepEqual(match([mine], [popped, record('taken backsorry, paper billy/irvanda', { at: T0 + 11000 })]), ['w'], 'behind a message taken out of the queue');
});

test('messages one right behind the other are all in the record; words behind anything else are not a message', () => {
  assert.deepEqual(match([wait('a', 'first'), wait('b', 'second', T0 - 50)], [record('firstsecond')]), ['a', 'b']);
  assert.deepEqual(match([wait('b', 'second')], [record('other'), record('firstsecond', { at: T0 + 1 })]), [], 'the prompt before it says something else');
  assert.deepEqual(match([wait('b', 'second')], [record('first'), record('firstsecond and more', { at: T0 + 1 })]), []);
  assert.deepEqual(match([wait('b', 'second')], [record('first'), record('<command-name>/x</command-name>', { at: T0 + 1 }), record('firstsecond', { at: T0 + 2 })]), [], 'a command stands between them');
  assert.deepEqual(match([wait('b', 'again')], [record('fix the test'), record('Fix the test again', { at: T0 + 1 })]), [], 'typed on, with a space, in a terminal');
  assert.deepEqual(match([wait('b', '...')], [record('first'), record('first', { at: T0 + 1 })]), [], 'a message without a letter or digit is not guessed');
});

test('a message is passed once one sent after it was taken', () => {
  const book = ledger(wait('a', 'lost one', T0 - 100), wait('b', 'next', T0 - 50));
  assert.equal(book.isPassed(T0 - 100), false);
  book.match(sourcesOf([record('next')]));
  assert.deepEqual([book.isPassed(T0 - 100), book.isPassed(T0 - 50), book.isPassed(T0)], [true, false, false]);
  const other = ledger(wait('a', 'still queued', T0 - 100), wait('c', '/rename x', T0 - 50));
  assert.equal(other.match(sourcesOf([record('<command-name>/rename</command-name>\n<command-args>x</command-args>')])).taken.length, 1);
  assert.equal(other.isPassed(T0 - 100), false, 'the CLI runs some commands ahead of its queue');
});

test('a text whose marks, spaces or letters the CLI wrote otherwise is still the message', () => {
  assert.deepEqual(match([wait('a', 'say \u201chi\u201d \u2026 caf\u00e9')], [record('say "hi" ... cafe\u0301')]), ['a']);
  assert.deepEqual(match([wait('a', '!!!')], [record('???')]), [], 'marks alone are compared as they are');
});

test('a command record takes the command typed, by name and arguments; a prompt that says it is not its record', () => {
  const command = (name, args) => record(`<command-name>/${name}</command-name>\n<command-message>${name}</command-message>\n<command-args>${args}</command-args>`);
  assert.deepEqual(match([wait('m', 'plain'), wait('c', '/model  sonnet')], [command('model', 'sonnet')]), ['c']);
  assert.deepEqual(match([wait('c', '/model opus')], [command('model', 'sonnet')]), []);
  assert.deepEqual(match([wait('m', 'plain'), wait('c', '/context')], [command('status', '')]), []);
  assert.deepEqual(match([wait('s', '! ls -l')], [record('<bash-input> ls -l</bash-input>')]), ['s']);
  assert.deepEqual(match([wait('c', '/compact')], [{ type: 'system', subtype: 'local_command', uuid: 'l1', timestamp: new Date(T0).toISOString(), content: '<command-name>/compact</command-name><command-args></command-args>' }]), ['c']);
});

test('a record too large to hold is known by how it begins, and by its place when nothing of it can be read', () => {
  const long = 'word '.repeat(100).trim();
  const large = (content) => ({ ...record(content), oversize: true });
  assert.deepEqual(match([wait('b', 'word'), wait('a', long)], [large(long.slice(0, 52))]), ['a']);
  assert.deepEqual(match([wait('a', `look [Image #1] ${long}`)], [large('look [Ima')]), ['a']);
  assert.deepEqual(match([wait('a', 'other')], [large(long.slice(0, 52))]), []);
  const unread = (messages) => ledger(...messages).match([sourceAt({ id: 'big', at: T0, record: undefined })]).taken.map((t) => t.clientId);
  assert.deepEqual(unread([wait('c', '/model x'), wait('b', 'see [Image #1]')]), ['b']);
  assert.equal(sourceAt({ id: 'x', at: T0, record: { type: 'custom-title' } }), undefined);
});

test('a message put back into the CLI\'s box is told once, and takes a later record only when no other message says the same', () => {
  const back = (content, at = T0) => ({ type: 'queue-operation', operation: 'popAll', timestamp: new Date(at).toISOString(), content });
  const book = ledger(wait('a', 'go'), wait('b', 'go'), wait('c', '/compact'), wait('d', 'go', T0 + 5));
  const both = [back('go'), back('go'), back('/compact')];
  assert.deepEqual(book.match(sourcesOf(both)), { taken: [], back: ['a', 'b'] }, 'a command that left the queue is never called Not sent');
  assert.deepEqual(book.match(sourcesOf(both)), { taken: [], back: [] });
  assert.deepEqual(book.match(sourcesOf([...both, midTurn('go', T0 + 9)])).taken.map((t) => t.clientId), ['d']);
  assert.deepEqual(book.match(sourcesOf([...both, midTurn('go', T0 + 10)])).taken.map((t) => t.clientId), ['a']);
});

test('ten thousand records are remembered in bounded memory and matched in linear time', () => {
  const book = new Deliveries();
  const started = process.cpuUsage();
  for (let i = 0; i < 10000; i += 1) {
    book.add(wait(`m${i}`, `message ${i}`, T0 + i));
    book.match(sourcesOf([midTurn(`message ${i}`, T0 + i)]));
  }
  assert.equal(book.waiting.length, 0);
  assert.ok(book.records.size <= 1000 && book.taken.size <= 1000);
  assert.ok(process.cpuUsage(started).user < 5e6);
});

test('the CLI has a message in its queue when an entry since the send says it', () => {
  assert.equal(isQueued([enqueue('hello  there')], 'hello there', T0), true);
  assert.equal(isQueued([enqueue('hello there', -1)], 'hello there', T0), false);
  assert.equal(isQueued([enqueue('hello'), null, {}], 'hello there', T0), false);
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

test('a command\'s queue entry or record counts from the send on, not earlier', () => {
  assert.equal(commandFate([enqueue('/compact', 0)], '/compact', T0), 'queued');
  assert.equal(commandFate([enqueue('/compact', -1)], '/compact', T0), undefined);
  assert.equal(commandFate([localCommand('compact', '', -1)], '/compact', T0), undefined);
});
