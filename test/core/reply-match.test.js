'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { RecordedReplies, Reliability, KEPT } = require('../../src/core/reply-match');

test('the rendered screen text of a record is found in its Markdown source', () => {
  const recorded = new RecordedReplies();
  recorded.add(['## Title\n\nSome **bold** words and a [link](https://x.test).\n\n```js\nrun();\n```']);
  assert.ok(recorded.covers('Title\n\nSome bold words and a link (https://x.test).'));
  assert.ok(recorded.holds('Title\nSome bold words and a link https://x.test\nrun();'));
  assert.ok(!recorded.covers('Another reply altogether.'));
});

test('a screen that is a longer start of the record is covered but not held', () => {
  const recorded = new RecordedReplies();
  recorded.add(['A reply that is recorded in full, and long enough to have a head of its own here.']);
  assert.ok(recorded.covers('A reply that is recorded in full, and long enough to have a head of its own here. More.'));
  assert.ok(!recorded.holds('A reply that is recorded in full, and long enough to have a head of its own here. More.'));
});

test('only the last replies are kept; a text without letters counts as covered', () => {
  const recorded = new RecordedReplies();
  recorded.add(Array.from({ length: KEPT + 1 }, (_, i) => `reply number ${i} of the list`));
  assert.ok(!recorded.covers('reply number 0 of the list'));
  assert.ok(recorded.covers(`reply number ${KEPT} of the list`));
  assert.ok(recorded.covers('---'));
});

test('two mismatches among the last twenty turn the preview off', () => {
  const reliability = new Reliability();
  reliability.note(false);
  for (let i = 0; i < 5; i += 1) reliability.note(true);
  assert.ok(!reliability.unreliable);
  reliability.note(false);
  assert.ok(reliability.unreliable);
});

test('a table drawn as records, its words in another order, is covered by its record; a short or other text is not', () => {
  const recorded = new RecordedReplies();
  recorded.add(['| | Lokasi |\n|---|---|\n| Source (git) | /home/someone/tool, branch main, versi v0.4.6 |\n| Remote | git@github.com:someone/tool.git, repo publik |']);
  const drawn = 'Source (git)\nLokasi: /home/someone/tool, branch main, versi v0.4.6\n────────\nRemote\nLokasi: git@github.com:someone/tool.git, repo publik';
  assert.ok(recorded.covers(drawn));
  assert.ok(recorded.covers(`${drawn} · summary`), 'with a fragment of the CLI after it');
  assert.ok(!recorded.covers('Remote main tool'), 'fewer words than are compared in any order');
  assert.ok(!recorded.covers('Source of the new reply: the remote branch is not the one of the tool, so a new commit is made'));
});
