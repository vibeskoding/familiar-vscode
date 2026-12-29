'use strict';
// The rule for repeated closing lines (closing-lines.js): which lines are the same, which carry news, and what folds in a transcript.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { closingKey, markFolds, MAX_CHARS } = require('../../src/core/closing-lines');
const { TranscriptIndex } = require('../../src/core/transcript-index');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { Transcript } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const WAIT = 'Still running. I will tell you when it is ready.';
const key = (text) => closingKey([{ type: 'text', text }]);
const note = (id, summary = `Background command "${id}" completed`) => `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n<summary>${summary}</summary>\n</task-notification>`;

test('closingKey: the same line in other clothes is equal', () => {
  for (const same of ['still running; I\u2019ll tell you when it\u2019s ready', 'Still running \u2014 I\'ll let you know once it is ready.', '  Is still running. I will let you know as soon as it\'s ready!  ', 'Running, and I will tell you when it is ready\u2026']) {
    assert.equal(key(same), key(WAIT), same);
  }
  const other = '\u307e\u3060\u5b9f\u884c\u4e2d\u3067\u3059\u3002';
  assert.equal(key(other), other, 'a line in another language is compared by its own words');
});

test('closingKey: any news makes another line', () => {
  for (const news of ['Not running. I will tell you when it is ready.', 'Still running (3 of 5). I will tell you when it is ready.', 'Still running. I tell you when it is ready.', 'Still running lint. I will tell you when it is ready.', 'Still running. I will tell you when it is ready. \u2705', 'Running again. I will tell you when it is ready.']) {
    assert.ok(key(news), news);
    assert.notEqual(key(news), key(WAIT), news);
  }
  assert.notEqual(key('I stopped.'), key('It stopped.'), 'who did it is news');
  assert.notEqual(key('It is running.'), key('Running.'));
  assert.notEqual(key('A waits for B.'), key('B waits for A.'));
  assert.notEqual(key('The build is ready.'), key('The build will be ready.'));
  assert.notEqual(key('Took 3.5 s.'), key('Took 35 s.'));
});

test('closingKey: a question, Markdown, a second paragraph, a long line or another block is never a closing line', () => {
  for (const text of ['Still running. Shall I stop it?', '- Still running', '1. Still running', 'Still running `npm test`', '# Still running', '| Still | running |', '> Still running', '**Still running**', 'See https://example.com', 'Still\n\nrunning', 'Still\nrunning', '', '...', 'the']) {
    assert.equal(key(text), undefined, JSON.stringify(text));
  }
  assert.ok(key('x'.repeat(MAX_CHARS)));
  assert.equal(key('x'.repeat(MAX_CHARS + 1)), undefined);
  assert.equal(closingKey([{ type: 'text', text: WAIT }, { type: 'text', text: WAIT }]), undefined);
  for (const odd of [undefined, null, 'text', [], [null], [{ type: 'text' }], [{ type: 'image' }]]) assert.equal(closingKey(odd), undefined);
});

/** The replies of `t` as `[text, earlier]`, `earlier` undefined for one that is in no run, by one read of the file. */
async function folds(t) {
  const file = path.join(tempDir('closing-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const session = new TranscriptSession({ file, cwd: '/w/repo' });
  await session.refresh();
  const { items } = await session.window(0, session.size);
  return items.filter((i) => i.k === 'assistant').map((i) => (i.fold ? i.fold.earlier : undefined));
}
const start = () => {
  const t = new Transcript();
  t.user('go');
  t.text(WAIT);
  return t;
};
const wake = (t, text, between = () => undefined) => {
  t.user(note(`b${t.n}`));
  between(t);
  t.text(text);
};

test('a run after notifications folds into its latest line; the first line, which follows no notification, stays', async () => {
  const t = start();
  for (let i = 0; i < 4; i += 1) wake(t, WAIT);
  assert.deepEqual(await folds(t), [undefined, 0, 0, 0, 3]);
});

test('thinking, reading calls and a second notification do not end a run', async () => {
  const t = start();
  wake(t, WAIT, () => t.thinking());
  wake(t, WAIT, () => t.result(t.tool('Read', { file_path: '/w/repo/a.js' }).id, 'x'));
  wake(t, WAIT, () => t.user(note('twice')));
  assert.deepEqual(await folds(t), [undefined, 0, 0, 2]);
});

test('news, a changing call before or after the line, a second reply, a prompt and a command end a run', async () => {
  const bash = (t) => t.result(t.tool('Bash', { command: 'npm run fix' }).id, 'ok');
  const between = async (change) => {
    const t = start();
    wake(t, WAIT);
    change(t);
    wake(t, WAIT);
    return folds(t);
  };
  const none = (n) => Array(n).fill(undefined);
  assert.deepEqual(await between((t) => wake(t, 'The build failed.')), none(4));
  assert.deepEqual(await between((t) => wake(t, WAIT, bash)), none(4), 'a call that may have changed something, before the line');
  assert.deepEqual(await between(bash), none(3), 'and after it');
  assert.deepEqual(await between((t) => t.text('One more thing.')), none(4));
  assert.deepEqual(await between((t) => t.user('and now?')), none(3));
  assert.deepEqual(await between((t) => t.user('<command-name>/model</command-name>\n<command-message>model</command-message>')), none(3));
});

test('live: each update says which entries changed, and the result is that of one whole read', async () => {
  const t = start();
  const file = path.join(tempDir('closing-'), 's.jsonl');
  const ix = new TranscriptIndex();
  const grow = async () => {
    fs.writeFileSync(file, t.text_());
    const before = ix.entries.map((e) => JSON.stringify([e.fold && e.fold.first.r0, e.fold && e.fold.earlier]));
    const { from } = await ix.update(file);
    ix.entries.slice(0, from).forEach((e, i) => assert.equal(JSON.stringify([e.fold && e.fold.first.r0, e.fold && e.fold.earlier]), before[i], `entry ${i} changed before ${from}`));
    const whole = new TranscriptIndex();
    await whole.update(file);
    const shape = (index) => index.entries.map((e) => [e.kind, e.r0, e.fold && e.fold.first.r0, e.fold && e.fold.earlier]);
    assert.deepEqual(shape(ix), shape(whole));
    return ix.entries.map((e) => e.fold && e.fold.earlier).filter((n) => n !== undefined);
  };
  await grow();
  wake(t, WAIT);
  assert.deepEqual(await grow(), []);
  wake(t, WAIT);
  assert.deepEqual(await grow(), [0, 1]);
  wake(t, WAIT);
  assert.deepEqual(await grow(), [0, 0, 2]);
  t.tool('Edit', { file_path: '/w/repo/a.js', old_string: 'a', new_string: 'b' });
  assert.deepEqual(await grow(), [0, 1], 'the latest line turned out to come before a change: it stands on its own again');
  t.user('thanks');
  assert.deepEqual(await grow(), [0, 1]);
});

test('a long run costs linear time: each entry is looked at once', () => {
  const entries = Array.from({ length: 20000 }, (_, i) => ({ n: i }));
  let looks = 0;
  markFolds(entries, 0, (entry) => {
    looks += 1;
    return entry.n % 2 ? { key: 'same' } : { wake: true };
  });
  assert.equal(looks, entries.length);
  assert.equal(entries[entries.length - 1].fold.earlier, entries.length / 2 - 1);
});
