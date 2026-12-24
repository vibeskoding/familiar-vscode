'use strict';
// The /rewind list's source (TranscriptSession.prompts): the user's prompts newest first, each with its entry and the time its record carries.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { Transcript, SESSION } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

test('prompts: newest first, each with the time of its own record', async () => {
  const t = new Transcript();
  t.user('first');
  t.text('reply one');
  t.user('second – ünïcode');
  t.text('reply two');
  t.user('third');
  const file = path.join(tempDir('transcript-prompts-'), `${SESSION}.jsonl`);
  const text = t.text_();
  fs.writeFileSync(file, text);
  const stamps = text.split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((r) => r.type === 'user').map((r) => Date.parse(r.timestamp));
  const session = new TranscriptSession({ file, cwd: '/w/repo' });
  await session.refresh();
  const prompts = await session.prompts();
  assert.deepEqual(prompts.map((p) => p.text), ['third', 'second – ünïcode', 'first']);
  assert.deepEqual(prompts.map((p) => p.at), [...stamps].reverse());
  assert.ok(prompts.every((p) => Number.isInteger(p.item)));
});
