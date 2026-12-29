'use strict';
// A rewind read from the session's screen: the screens are those of a real session of CLI 2.1.357 (test/fixtures/rewind-2.1.357), the longer ones are drawn.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { readRewound, findRewound } = require('../../src/core/rewound');
const { readScreen } = require('../../src/core/screen-reply');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { Transcript } = require('./transcript-fixture');
const { terminal, said, more, prompt, status } = require('./screen-fixture');
const { tempDir, cleanup } = require('./helpers');
const { screens } = require('../fixtures/rewind-2.1.357/screens.json');

test.after(cleanup);

const real = (name) => readRewound(screens[name].map(([text, indent, tone, bg]) => ({ text, indent, tone, bg: bg === 1 })));
const THREE = 'three: write the word bye into a.txt with the Edit or Write tool, then reply only ok';
const LONG = `long: reply only ok. ${Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ')}`;
const MULTI = '\n\n<pasted_content id="fac7">\nmulti: reply only ok\nline b\nline c\nline d\nline e\nline f\n</pasted_content id="fac7">';

/** The session of `turns` (`[message, reply]`, a reply of undefined for none), and the uuid of each message. */
async function sessionOf(turns, add = () => {}) {
  const t = new Transcript();
  const users = turns.map(([message, reply]) => {
    const uuid = t.user(message);
    if (reply !== undefined) t.text(reply);
    return uuid;
  });
  add(t);
  const file = path.join(tempDir('rewound-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const session = new TranscriptSession({ file });
  await session.refresh();
  return { session, users };
}

const ok = (...messages) => messages.map((message) => [message, 'ok']);

/** What `findRewound` says of a screen `lines` with `draft` in the box. */
async function drawn(lines, draft, { height = 30, label = '' } = {}) {
  const width = 60;
  const box = [`${label}${'─'.repeat(width - label.length)}`, `❯ ${draft}`, '─'.repeat(width), '  model │ footer'];
  const all = [...lines, '', status('Cooked for 3s'), '', ...box];
  const term = await terminal(all.slice(-height), { width, height });
  return readRewound(readScreen(term).rows);
}

test('real screens: the rewind to a message is found, also a long one, a folded paste and the second of two equal ones', async () => {
  for (const [name, turns, at] of [
    ['three', ok('one: reply only ok', 'two: reply only ok', THREE, 'four: reply only ok'), 2],
    ['long', ok('one: reply only ok', 'two: reply only ok', LONG), 2],
    ['multi', ok('one: reply only ok', 'two: reply only ok', MULTI), 2],
    ['twice', ok('one: reply only ok', 'two: reply only ok', 'five: reply only ok', 'five: reply only ok'), 3],
  ]) {
    const { session, users } = await sessionOf(turns);
    const last = session.index.lastUuid();
    assert.deepEqual(await findRewound(session, real(name)), { uuid: users[at], last }, name);
  }
});

test('real screens: before the rewind, in the dialog, after "Restore code" and with an old message recalled, nothing is found', async () => {
  const { session } = await sessionOf(ok('one: reply only ok', 'two: reply only ok', THREE, 'four: reply only ok'));
  assert.equal(real('list'), undefined, 'a dialog: ask again');
  assert.equal(real('confirm'), undefined);
  for (const name of ['before', 'codeOnly', 'recalled']) {
    assert.deepEqual(real(name), { box: '' }, name);
    assert.equal(await findRewound(session, real(name)), undefined, name);
  }
  assert.equal(await findRewound(session, undefined), undefined);
});

test('real screen: "Summarize from here" keeps the message in the box and is no rewind', async () => {
  const { session } = await sessionOf(ok('one: reply only ok', 'two: reply only ok', 'five: reply only ok'), (t) => {
    t.compact();
    t.summary('This session is being continued from a previous conversation');
  });
  assert.equal(await findRewound(session, real('summarized')), undefined);
});

test('a rewind to the first message leaves an empty conversation under the banner', async () => {
  const { session, users } = await sessionOf(ok('one', 'two'));
  const seen = await drawn([' ▐▛███▛█   Claude Code v2.1.357', ' ▝▝   ▝▝   ~/work'], 'one');
  assert.equal((await findRewound(session, seen)).uuid, users[0]);
  assert.equal(await findRewound(session, await drawn(['some text'], 'one')), undefined, 'without the banner the screen may have been scrolled');
});

const reply = (word, lines = 40) => Array.from({ length: lines }, (_, i) => `${word} line ${i}`).join('\n');
const rowsOf = (word, lines = 40) => reply(word, lines).split('\n').map((line, i) => (i ? more(line) : said(line)));

test('a reply longer than the screen is known by its end', async () => {
  const { session, users } = await sessionOf([['a', reply('alpha')], ['b', reply('beta')], ['c', reply('gamma')]]);
  assert.equal((await findRewound(session, await drawn([prompt('a'), ...rowsOf('alpha')], 'b', { height: 20 }))).uuid, users[1]);
  assert.equal((await findRewound(session, await drawn([prompt('b'), ...rowsOf('beta')], 'c', { height: 20 }))).uuid, users[2]);
  assert.equal(await findRewound(session, await drawn([prompt('c'), ...rowsOf('gamma')], 'b', { height: 20 })), undefined, 'the whole conversation with an old message in the box');
  assert.equal(await findRewound(session, await drawn([prompt('a'), ...rowsOf('alpha')], 'c', { height: 20 })), undefined, 'the reply above is not the one before that message');
  assert.equal(await findRewound(session, await drawn([prompt('a'), ...rowsOf('alpha')], 'b, and more', { height: 20 })), undefined, 'a draft of the user');
});

test('Markdown the terminal draws otherwise is still the same reply', async () => {
  const { session, users } = await sessionOf([['a', 'See **the guide** at [the docs](https://example.com/a/b) for the rest'], ['b', 'fine']]);
  assert.equal((await findRewound(session, await drawn([prompt('a'), said('See the guide at the docs for the rest')], 'b'))).uuid, users[1]);
});

test('a typed command among the messages does not count as one', async () => {
  const { session, users } = await sessionOf(ok('one', 'two'), (t) => t.user('<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args></command-args>'));
  assert.equal((await findRewound(session, await drawn([prompt('one'), said('ok'), prompt('/model'), '  ⎿  Set model'], 'two'))).uuid, users[1]);
});

test('nothing is taken off when the screen fits more than one point, or no agent answered the message', async () => {
  const same = await sessionOf(ok('go on', 'go on', 'go on', 'go on'));
  assert.equal(await findRewound(same.session, await drawn([prompt('go on'), said('ok')], 'go on')), undefined, 'the whole conversation fits too');
  const long = await sessionOf([['go on', reply('same')], ['go on', reply('same')], ['go on', 'done']]);
  assert.equal(await findRewound(long.session, await drawn(rowsOf('same'), 'go on', { height: 20 })), undefined, 'two rewinds fit');
  // Stop before the first word: the CLI puts the message back in the box, and the panel keeps it in the list.
  const stopped = await sessionOf([...ok('one'), ['two', undefined]]);
  assert.equal(await findRewound(stopped.session, await drawn([prompt('one'), said('ok')], 'two')), undefined);
  const short = await sessionOf(ok('one', 'two', 'three'));
  assert.equal(await findRewound(short.session, await drawn([said('ok')], 'three')), undefined, '"ok" alone names no reply');
});

test('a queued message and parallel calls: the rewind to the message after them is found, and its place is right', async () => {
  const { session } = await sessionOf([['start', undefined]], (t) => {
    const start = t.leaf;
    const a = t.tool('Read', { file_path: '/w/repo/a' }, { parent: start });
    const b = t.tool('Read', { file_path: '/w/repo/b' }, { parent: start });
    t.result(a.id, 'a', { parent: a.uuid });
    t.result(b.id, 'b', { parent: b.uuid });
    t.midTurn('and this too');
    t.text('both are done now');
    t.user('next');
    t.text('ok');
  });
  const found = await findRewound(session, await drawn([prompt('start'), more('Read 2 files'), prompt('and this too'), said('both are done now')], 'next'));
  assert.equal(await session.cutBefore(found.uuid, found.last), true);
  assert.equal(await session.textOf(session.size - 1), 'both are done now');
});

test('a long conversation is read once: no message or reply twice, whatever the box holds', async () => {
  const turns = Array.from({ length: 400 }, (_, i) => [i % 2 ? 'go on' : `step ${i}`, `reply number ${i}`]);
  const { session, users } = await sessionOf(turns);
  const reads = new Map();
  const textOf = session.textOf.bind(session);
  session.textOf = (i) => {
    reads.set(i, (reads.get(i) || 0) + 1);
    return textOf(i);
  };
  const seen = await drawn([prompt('step 100'), said('reply number 100')], 'go on');
  assert.equal((await findRewound(session, seen)).uuid, users[101]);
  assert.ok([...reads.values()].every((n) => n === 1));
  assert.ok(reads.size <= session.size);
});

test('the conversation went on while the screen was compared: nothing is found', async () => {
  const { session } = await sessionOf(ok('one', 'two'));
  const seen = await drawn([prompt('one'), said('ok')], 'two');
  const textOf = session.textOf.bind(session);
  session.textOf = (i) => {
    session.index.entries = session.index.entries.slice();
    return textOf(i);
  };
  assert.equal(await findRewound(session, seen), undefined);
});

test('a reply that is slow to read as Markdown does not hold the window: only its end is compared', async () => {
  const end = 'more than twelve plain words stand here so only they are compared with it';
  for (const hostile of [']('.repeat(50000), `a${'\n'.repeat(100000)}b`]) {
    const { session, users } = await sessionOf([['one', `${hostile}\n${end}`], ['two', 'ok']]);
    const seen = await drawn([prompt('one'), more(end)], 'two');
    const cpu = process.cpuUsage();
    assert.equal((await findRewound(session, seen)).uuid, users[1]);
    const ms = process.cpuUsage(cpu).user / 1000;
    assert.ok(ms < 1000, `${Math.round(ms)} ms`);
  }
});
