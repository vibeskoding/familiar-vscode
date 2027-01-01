'use strict';
// A line a plugin logged (`<plugin>: <line>`, an informational system record at level notice): drawn as one quiet line, and nothing else. It is
// no reply, prompt, turn end or anchor, never splits a run of records, and of a plugin's lines in a row only the latest shows.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { TranscriptIndex, classify, K, E, HEAD_BYTES } = require('../../src/core/transcript-index');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { pluginLine } = require('../../src/core/notice');
const { Transcript } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const record = (content, over = {}) => ({ type: 'system', subtype: 'informational', level: 'notice', isMeta: false, content, ...over });
const log = (t, content, over, opts) => {
  const { type, ...body } = record(content, over);
  return t.add(type, body, opts);
};
const kinds = (ix) => ix.entries.map((e) => e.kind);

function fileOf(t) {
  const file = path.join(tempDir('plugin-lines-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  return file;
}

async function indexOf(t) {
  const ix = new TranscriptIndex();
  await ix.update(fileOf(t));
  return ix;
}

/** The items of the whole list, as the panel gets them. */
async function itemsOf(t) {
  const session = new TranscriptSession({ file: fileOf(t), cwd: '/w/repo' });
  await session.refresh();
  return { session, items: (await session.window(0, session.size)).items };
}

const linesOf = async (t) => (await itemsOf(t)).items.filter((i) => i.k === 'plugin').map((i) => `${i.name}|${i.text}`);

test('rule: a lower-case kebab-case name, a colon, one space, then the line', () => {
  assert.deepEqual(pluginLine(record('ccrew-progress: Sekarang menunggu 40 detik')), { name: 'ccrew-progress', text: 'Sekarang menunggu 40 detik' });
  for (const content of ['a: x', '9lives: x', 'my.plugin_2: y', `${'a'.repeat(64)}: x`, 'two-lines: a\nb', 'x: \u00e9 \ud83d\ude00']) {
    assert.ok(pluginLine(record(content)), content);
  }
});

test('rule: the CLI\'s own notes, other levels, subtypes and shapes are no plugin line', () => {
  const notes = [
    'Backgrounding after the current tool finishes\u2026', 'Compacted using a summary\u2026', 'Remote Control disconnected \u2014 retry',
    'dev/edot/x is idle \u2014 finished a turn at 18:59 \u2026', 'Unknown command: /renam. Did you mean /rename?', 'Plugins: a@b installed and active.',
    'Args from unknown skill: x', 'A process claiming the address uds:/run/x', 'Cross-session message held for review',
  ];
  const shapes = ['', 'name', 'name:', 'name: ', 'name:x', 'name:  x', 'Name: x', ' name: x', '-name: x', 'na me: x', `${'a'.repeat(65)}: x`, '\u00f1ame: x'];
  for (const content of [...notes, ...shapes]) assert.equal(pluginLine(record(content)), undefined, JSON.stringify(content));
  for (const over of [{ level: 'warning' }, { level: 'info' }, { level: undefined }, { subtype: 'local_command' }, { type: 'user' }, { isMeta: true }, { content: ['a: x'] }]) {
    assert.equal(pluginLine(record('a: x', over)), undefined, JSON.stringify(over));
  }
  assert.equal(pluginLine(null), undefined);
});

test('classify: a plugin line is its own kind, with its identity when the content pushes it past the head; every other note stays skipped', () => {
  const kindOf = (o) => {
    const line = Buffer.from(JSON.stringify(o));
    return classify(line.subarray(0, HEAD_BYTES), line, false);
  };
  const long = kindOf({ parentUuid: 'p1', ...record(`a: ${'x'.repeat(HEAD_BYTES * 2)}`), uuid: 'u1', timestamp: '2026-12-01T10:00:00.000Z' });
  assert.deepEqual([long.kind, long.plugin, long.uuid, long.time > 0], [K.PLUGIN, 'a', 'u1', true]);
  assert.equal(kindOf(record('a: x', { level: 'warning' })).kind, K.SKIP);
  assert.equal(kindOf(record('Compacted using a summary')).kind, K.SKIP);
});

test('item: the words on one line, hidden characters shown, the name apart, no id, and markup stays text', async () => {
  const t = new Transcript();
  t.user('go');
  log(t, 'a: one\ntwo \u202e**[x](command:y)** <b>z</b>  ');
  const { items } = await itemsOf(t);
  const line = items[1];
  assert.deepEqual([line.k, line.name, line.text, 'id' in line], ['plugin', 'a', 'one two <U+202E>**[x](command:y)** <b>z</b>', false]);
});

test('a line never splits a tool group, a shell entry or a compaction from its summary: it stands after it', async () => {
  const group = new Transcript();
  group.user('go');
  const a = group.tool('Bash', { command: 'ls' });
  log(group, 'a: during the call');
  group.result(a.id, 'x');
  const b = group.tool('Read', { file_path: '/w/repo/x.js' });
  group.result(b.id, 'y');
  group.text('done');
  const ix = await indexOf(group);
  assert.deepEqual(kinds(ix), [E.USER, E.TOOLS, E.PLUGIN, E.ASSISTANT]);
  assert.equal(ix.recordsOf(1).length, 4, 'two calls and two results; the line is not one of them');

  const compact = new Transcript();
  compact.user('a');
  compact.compact();
  log(compact, 'a: between');
  compact.summary('The summary');
  const folded = await itemsOf(compact);
  assert.deepEqual(folded.items.map((i) => i.k), ['user', 'compact', 'plugin']);
  assert.equal(folded.items[1].summary, 'The summary');

  const shell = new Transcript();
  shell.add('user', { message: { role: 'user', content: '<bash-input> ls</bash-input>' } });
  log(shell, 'a: between');
  shell.add('user', { message: { role: 'user', content: '<bash-stdout>x</bash-stdout><bash-stderr></bash-stderr>' } });
  assert.deepEqual(kinds(await indexOf(shell)), [E.SHELL, E.PLUGIN]);
});

test('of each plugin a run shows the latest line, also when several write in turn; lines with content between them stay', async () => {
  const t = new Transcript();
  t.user('go');
  log(t, 'a: 1');
  t.add('system', { subtype: 'turn_duration', durationMs: 1 });
  log(t, 'a: 2');
  log(t, 'b: 3');
  log(t, 'a: 4');
  t.text('reply');
  log(t, 'a: 5');
  const call = t.tool('Bash', { command: 'ls' });
  log(t, 'a: 6');
  t.result(call.id, 'x');
  log(t, 'a: 7');
  const other = t.tool('Bash', { command: 'pwd' });
  t.result(other.id, 'y');
  log(t, 'a: 8');
  assert.deepEqual(await linesOf(t), ['b|3', 'a|4', 'a|5', 'a|8']);
});

test('a line is no reply, prompt, turn end, anchor or history message', async () => {
  const t = new Transcript();
  t.user('go');
  const reply = t.text('done');
  const line = log(t, 'a: after the turn');
  const { session, items } = await itemsOf(t);
  const ix = session.index;
  assert.deepEqual(kinds(ix), [E.USER, E.ASSISTANT, E.PLUGIN]);
  assert.equal(items[1].last, 2, 'the reply is still the final one');
  assert.equal(ix.turnKind(), K.ASSISTANT);
  assert.equal(ix.lastUuid(), reply);
  assert.equal(ix.entryOfUuid(line), -1, 'no bookmark, fork or scroll goes to it');
  assert.equal(ix.entryOfUuid(reply), 1);
  assert.deepEqual((await session.textBatch(0, session.size)).items.map((i) => i.text), ['go', 'done']);
  assert.equal((await session.prompts()).length, 1);
});

test('after a rewind a line neither confirms nor undoes the cut, and the cut is still taken', async () => {
  const t = new Transcript();
  t.user('one');
  const answered = t.text('first');
  const second = t.user('two');
  t.text('second');
  const file = fileOf(t);
  const ix = new TranscriptIndex();
  await ix.update(file);
  log(t, 'a: before the rewind was seen');
  fs.writeFileSync(file, t.text_());
  await ix.update(file);
  assert.equal(ix.cutBefore(second, ix.lastUuid()), true);
  assert.deepEqual(kinds(ix), [E.USER, E.ASSISTANT]);
  log(t, 'a: a late line of the old turn');
  fs.writeFileSync(file, t.text_());
  await ix.update(file);
  assert.equal(ix.lastUuid(), answered, 'the rewound messages stay away');
  assert.deepEqual(kinds(ix), [E.USER, E.ASSISTANT, E.PLUGIN]);
});

test('a line between a task notification and its closing reply does not break the run of closing lines', async () => {
  const t = new Transcript();
  t.user('go');
  const note = () => t.add('user', { message: { role: 'user', content: '<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<summary>Done</summary>\n</task-notification>' } });
  note();
  t.text('Still waiting.');
  note();
  log(t, 'a: x');
  t.text('Still waiting.');
  const ix = await indexOf(t);
  assert.deepEqual(ix.entries.filter((e) => e.fold).map((e) => e.fold.earlier), [0, 1]);
});

test('reading record by record gives the same list as reading the whole file, and says from where it changed', async () => {
  const t = new Transcript();
  t.user('go');
  const a = t.tool('Bash', { command: 'ls' });
  log(t, 'a: 1');
  log(t, 'a: 2');
  t.result(a.id, 'x');
  const b = t.tool('Bash', { command: 'pwd' });
  log(t, 'a: 3');
  log(t, 'b: 4');
  t.result(b.id, 'y');
  t.compact();
  log(t, 'b: 5');
  t.summary('s');
  t.user('again');
  log(t, 'b: 6');
  log(t, 'b: 7');
  log(t, 'a: 8');
  log(t, 'b: 9');
  log(t, 'a: 10');
  t.text('done');
  const file = path.join(tempDir('plugin-lines-'), 's.jsonl');
  const shape = (ix) => ix.entries.map((e) => [e.kind, e.a, e.b, e.r0, e.r1, e.last]);
  const live = new TranscriptIndex();
  let before = [];
  for (let n = 1; n <= t.lines.length; n += 1) {
    fs.writeFileSync(file, `${t.lines.slice(0, n).join('\n')}\n`);
    const { from } = await live.update(file);
    const whole = new TranscriptIndex();
    await whole.update(file);
    assert.deepEqual(shape(live), shape(whole), `after ${n} records`);
    assert.deepEqual(shape(live).slice(0, from), before.slice(0, from), `nothing before ${from} changed after ${n} records`);
    before = shape(live);
  }
  assert.deepEqual(kinds(live), [E.USER, E.TOOLS, E.PLUGIN, E.PLUGIN, E.COMPACT, E.PLUGIN, E.USER, E.PLUGIN, E.PLUGIN, E.ASSISTANT]);
});
