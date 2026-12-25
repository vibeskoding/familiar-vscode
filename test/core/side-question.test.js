'use strict';
// The rules and the store of the side question (src/core/side-question.js) and its messages (sq-protocol.js, through panel-protocol.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const sq = require('../../src/core/side-question');
const protocol = require('../../src/core/panel-protocol');
const panelCopy = require('../../src/core/panel-copy');
const { COPY } = require('../../src/core/sq-copy');

const SID = '00000000-0000-4000-8000-000000000001';

test('validate: any length after trimming, an empty question is the only refusal; line breaks become spaces', () => {
  assert.deepEqual(sq.validate('  why?  '), { ok: true, text: 'why?' });
  assert.deepEqual(sq.validate('a\r\nb\n\n c'), { ok: true, text: 'a b c' });
  assert.deepEqual(sq.validate('a b'), { ok: true, text: 'a b' });
  assert.deepEqual(sq.validate(''), { ok: false, reason: 'empty' });
  assert.deepEqual(sq.validate(' \n\t '), { ok: false, reason: 'empty' });
  assert.deepEqual(sq.validate(undefined), { ok: false, reason: 'empty' });
  assert.deepEqual(sq.validate(null), { ok: false, reason: 'empty' });
  assert.equal(sq.validate('a'.repeat(1)).ok, true, 'lower bound');
  assert.equal(sq.validate('a'.repeat(2000)).ok, true, 'the old limit');
  assert.equal(sq.validate('a'.repeat(2001)).ok, true, 'the old limit + 1');
  assert.equal(sq.validate('a'.repeat(3000)).ok, true, '3,000 characters');
  assert.equal(sq.validate('\u{1F600}'.repeat(3000)).ok, true);
  assert.equal(sq.validate('a'.repeat(1024 * 1024)).text.length, 1024 * 1024, 'a megabyte is kept whole');
  assert.equal(sq.validate(` ${'a'.repeat(2000)} `).text.length, 2000, 'spaces at the ends are trimmed');
});

test('buildArgs: a fork that is never saved, no tool, the question last and untouched', () => {
  const args = sq.buildArgs(SID, 'what is "x" && $(y)?');
  assert.deepEqual(args.slice(0, 5), ['-p', '--resume', SID, '--fork-session', '--no-session-persistence']);
  assert.ok(args.includes('--permission-mode') && args[args.indexOf('--permission-mode') + 1] === 'dontAsk');
  assert.ok(!args.includes('--tools') && !args.includes('--append-system-prompt'), 'the prompt cache of the session stays valid');
  assert.ok(args.at(-1).endsWith('what is "x" && $(y)?'));
  assert.match(args.at(-1), /Do not use any tool/);
});

test('buildArgs: the CLI itself refuses every tool call, by a permission rule and by a hook, without changing the tool list', () => {
  const args = sq.buildArgs(SID, 'why?');
  assert.equal(args.filter((a) => a === '--settings').length, 1);
  const settings = JSON.parse(args[args.indexOf('--settings') + 1]);
  assert.deepEqual(settings.permissions, { ask: ['*'] }, 'every call needs a prompt, which dontAsk refuses; nothing is allowed here');
  const [group, ...others] = settings.hooks.PreToolUse;
  assert.equal(others.length, 0);
  assert.equal(group.matcher, '*');
  assert.deepEqual(group.hooks, [{ type: 'command', command: 'exit 2', onFailure: 'block' }]);
  assert.deepEqual(Object.keys(settings), ['permissions', 'hooks'], 'the user choice to turn hooks off is not overridden');
  for (const flag of ['--tools', '--disallowedTools', '--disallowed-tools', '--allowedTools', '--allowed-tools', '--strict-mcp-config', '--setting-sources']) {
    assert.ok(!args.includes(flag), `${flag} would change the tool list and miss the session's prompt cache`);
  }
  assert.ok(args.indexOf('--settings') < args.length - 3, 'another option follows the value, so the question stays the prompt');
});

test('parseResult: the answer; an error flag, an empty answer, other JSON and no JSON are failures with a one-line cause', () => {
  assert.deepEqual(sq.parseResult(JSON.stringify({ type: 'result', result: 'pelican', is_error: false })), { ok: true, text: 'pelican' });
  assert.deepEqual(sq.parseResult(JSON.stringify({ result: 'No conversation found', is_error: true })), { ok: false, reason: 'No conversation found' });
  assert.equal(sq.parseResult(JSON.stringify({ is_error: true, subtype: 'error_during_execution' })).reason, 'error_during_execution');
  assert.equal(sq.parseResult(JSON.stringify({ result: '  ', is_error: false })).ok, false);
  assert.equal(sq.parseResult('[]').ok, false);
  assert.equal(sq.parseResult('null').ok, false);
  assert.equal(sq.parseResult('').ok, false);
  assert.equal(sq.parseResult('plain text').ok, false);
  const long = sq.parseResult(JSON.stringify({ result: `a\nb\u0007${'x'.repeat(1000)}`, is_error: true }));
  assert.ok(long.reason.length > 1000 && !/[\n\u0007]/.test(long.reason), 'the CLI reason is not cut');
});

/** A store on fakes: `answers` are the results in order; timers are collected, never started. */
function store(answers = []) {
  const changes = [];
  const timers = [];
  const calls = [];
  const s = new sq.SideQuestions({
    answer: async (sessionId, question, context) => { calls.push({ sessionId, question, context }); const next = answers.shift(); return typeof next === 'function' ? next() : next || { ok: true, text: `A:${question}` }; },
    onChange: (sessionId, announce) => changes.push([sessionId, announce]),
    setTimer: (fn, ms) => { const timer = { fn, ms, cleared: false }; timers.push(timer); return timer; },
    clearTimer: (timer) => { if (timer) timer.cleared = true; },
  });
  return { s, changes, timers, calls };
}

test('ask: pending first, then the exchange with one announcement; a bad question changes nothing', async () => {
  const { s, changes, calls } = store();
  assert.deepEqual(await s.ask(SID, '  '), { status: 'refused', reason: 'empty' });
  assert.equal(calls.length, 0);
  assert.equal(changes.length, 0);
  const done = s.ask(SID, 'why?', { cwd: '/w' });
  assert.deepEqual(s.view(SID).pending, { id: 1, q: 'why?' });
  assert.deepEqual(await done, { status: 'asked' });
  assert.deepEqual(s.view(SID).items, [{ id: 1, q: 'why?', a: 'A:why?', err: null }]);
  assert.deepEqual(changes, [[SID, undefined], [SID, 'ok']]);
  assert.equal(calls[0].context.cwd, '/w');
  assert.ok(calls[0].context.signal instanceof AbortSignal);
});

test('one question at a time per session; another session is independent', async () => {
  let finish;
  const { s } = store([() => new Promise((resolve) => { finish = () => resolve({ ok: true, text: 'late' }); })]);
  const first = s.ask(SID, 'one');
  assert.deepEqual(await s.ask(SID, 'two'), { status: 'refused', reason: 'busy' });
  const other = await s.ask('00000000-0000-4000-8000-000000000002', 'elsewhere');
  assert.deepEqual(other, { status: 'asked' });
  finish();
  await first;
  assert.deepEqual(s.view(SID).items.map((x) => x.a), ['late']);
  assert.equal(s.view(SID).pending, null);
});

test('every exchange is kept: 25 asked, 25 kept in order; ids keep counting; a 3,000 character question is asked whole', async () => {
  const { s, calls } = store();
  for (let n = 1; n <= 25; n += 1) await s.ask(SID, `q${n}`);
  const items = s.view(SID).items;
  assert.equal(items.length, 25);
  assert.deepEqual([items[0].q, items.at(-1).q, items.at(-1).id], ['q1', 'q25', 25]);
  const before = calls.length;
  assert.deepEqual(await s.ask(SID, 'x'.repeat(3000)), { status: 'asked' });
  assert.equal(calls.length, before + 1);
  assert.equal(s.view(SID).items.at(-1).q.length, 3000);
});

test('a failed answer is kept as an error row and announced as a failure; a thrown error is the same; retry replaces the row with the new try', async () => {
  const { s, changes } = store([{ ok: false, reason: 'timed out' }, () => { throw new Error('boom\nline'); }, { ok: true, text: 'fine' }]);
  await s.ask(SID, 'q1');
  assert.deepEqual(s.view(SID).items[0], { id: 1, q: 'q1', a: null, err: 'timed out' });
  assert.deepEqual(changes.at(-1), [SID, 'fail']);
  await s.ask(SID, 'q2');
  assert.equal(s.view(SID).items[1].err, 'boom line');
  assert.deepEqual(await s.retry(SID, 1), { status: 'asked' });
  assert.deepEqual(s.view(SID).items.map((x) => [x.q, x.a, x.err]), [['q2', null, 'boom line'], ['q1', 'fine', null]]);
  assert.deepEqual(await s.retry(SID, 3), { status: 'refused', reason: 'unknown' }, 'an answered exchange is not retried');
  assert.deepEqual(await s.retry(SID, 99), { status: 'refused', reason: 'unknown' });
});

test('clear keeps the cleared ones for 8 seconds for Undo; Undo restores them before newer ones; the offer expires; nothing to clear does nothing', async () => {
  const { s, timers, changes } = store();
  assert.equal(s.clear(SID), false);
  assert.equal(s.undo(SID), false);
  await s.ask(SID, 'q1');
  await s.ask(SID, 'q2');
  assert.equal(s.clear(SID), true);
  assert.deepEqual([s.view(SID).items.length, s.view(SID).undo], [0, true]);
  assert.equal(timers.at(-1).ms, 8000);
  await s.ask(SID, 'q3');
  assert.equal(s.undo(SID), true);
  assert.deepEqual(s.view(SID).items.map((x) => x.q), ['q1', 'q2', 'q3']);
  assert.equal(s.view(SID).undo, false);
  assert.equal(timers.at(-1).cleared, true);
  s.clear(SID);
  const before = changes.length;
  timers.at(-1).fn();
  assert.equal(s.view(SID).undo, false);
  assert.equal(changes.length, before + 1);
  assert.equal(s.undo(SID), false, 'after the offer expired');
});

test('undo brings back every cleared exchange before the new ones', async () => {
  const { s } = store();
  for (let n = 1; n <= 25; n += 1) await s.ask(SID, `q${n}`);
  s.clear(SID);
  await s.ask(SID, 'new');
  s.undo(SID);
  const items = s.view(SID).items;
  assert.equal(items.length, 26);
  assert.deepEqual([items[0].q, items.at(-1).q], ['q1', 'new']);
});

test('answerOf: the raw Markdown of an answered exchange only', async () => {
  const { s } = store([{ ok: true, text: '**raw**' }, { ok: false, reason: 'x' }]);
  await s.ask(SID, 'a');
  await s.ask(SID, 'b');
  assert.equal(s.answerOf(SID, 1), '**raw**');
  assert.equal(s.answerOf(SID, 2), undefined);
  assert.equal(s.answerOf(SID, 3), undefined);
  assert.equal(s.answerOf('00000000-0000-4000-8000-000000000009', 1), undefined);
});

test('dispose aborts the question in flight, clears the timers and reports nothing afterwards', async () => {
  let signal;
  const { s, changes, timers } = store([() => new Promise(() => undefined)]);
  s.answerFn = async (sessionId, question, context) => { signal = context.signal; return new Promise(() => undefined); };
  s.ask(SID, 'hangs');
  await new Promise((resolve) => setImmediate(resolve));
  s.clear('00000000-0000-4000-8000-000000000002');
  const before = changes.length;
  s.dispose();
  assert.equal(signal.aborted, true);
  assert.equal(s.threads.size, 0);
  assert.equal(changes.length, before, 'no change is reported by dispose');
  assert.equal(timers.length, 0);
});

test('protocol: the inbound messages are cleaned to their keys; sq.state fits its schema, with no item limit below the wire bound', () => {
  assert.deepEqual(protocol.parseInbound({ v: 1, type: 'sq.ask', text: 'hi', sessionId: 'x', path: '/etc' }), { ok: true, msg: { text: 'hi', v: 1, type: 'sq.ask' } });
  assert.equal(protocol.parseInbound({ v: 1, type: 'sq.ask' }).ok, false);
  assert.equal(protocol.parseInbound({ v: 1, type: 'sq.retry', id: -1 }).ok, false);
  assert.equal(protocol.parseInbound({ v: 1, type: 'sq.retry', id: 3 }).ok, true);
  for (const type of ['sq.open', 'sq.clear', 'sq.undo', 'sq.close']) assert.equal(protocol.parseInbound({ v: 1, type }).ok, true, type);
  const base = { open: true, items: [], pending: null, reason: null, undo: false };
  assert.equal(protocol.message('sq.state', base).type, 'sq.state');
  const item = { id: 1, q: 'q', a: 'a', err: null };
  assert.doesNotThrow(() => protocol.message('sq.state', { ...base, items: Array.from({ length: 500 }, (u, i) => ({ ...item, id: i, q: 'q'.repeat(3000) })) }));
  assert.equal(protocol.parseInbound({ v: 1, type: 'sq.ask', text: 'q'.repeat(100000) }).ok, true, 'a long question reaches the host');
  assert.throws(() => protocol.message('sq.state', { ...base, reason: 'nope' }));
  assert.equal(protocol.message('sq.state', { ...base, announce: 'ok' }).announce, 'ok');
});

test('copy: every string of the catalogue 9.6 exists; the family reaches the transcript page; the strings use one ellipsis character and no brand name', () => {
  for (const key of ['sq.title', 'sq.placeholder', 'sq.ask', 'sq.note', 'sq.copy', 'sq.copied', 'sq.clear', 'sq.cleared', 'sq.close', 'sq.empty', 'sq.ex1', 'sq.ex2', 'sq.ex3', 'sq.asking', 'sq.wait', 'sq.error', 'sq.readonly', 'sq.older', 'sq.announce.ok', 'sq.announce.fail']) {
    assert.ok(Object.hasOwn(COPY, key), key);
    assert.equal(panelCopy.COPY[key], COPY[key]);
  }
  assert.equal(panelCopy.copy('sq.older', { n: 14 }), '14 older questions');
  assert.equal(panelCopy.copy('sq.error', { reason: 'timed out' }), 'Could not get an answer: timed out');
  assert.ok(Object.keys(panelCopy.transcriptCopy().strings).filter((k) => k.startsWith('sq.')).length === Object.keys(COPY).length);
  for (const text of Object.values(COPY)) assert.ok(!/\.\.\.|Claude|Anthropic/.test(text), text);
});
