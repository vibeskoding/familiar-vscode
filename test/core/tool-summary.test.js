'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize, phrase } = require('../../src/core/tool-summary');
const { copy } = require('../../src/core/panel-copy');

const t = (key, vars) => copy(key, vars);
const file = (p) => ({ name: p, path: `/w/${p}`, shown: p });

test('TOL-A: two reads of one file, four commands, one message, three edits of one file and a blocked command', () => {
  const rows = [
    { kind: 'read', state: 'done', file: file('a.js') }, { kind: 'read', state: 'done', file: file('a.js') },
    { kind: 'run', state: 'done' }, { kind: 'run', state: 'done' }, { kind: 'run', state: 'done' }, { kind: 'run', state: 'blocked' },
    { kind: 'message', state: 'done' },
    { kind: 'edit', state: 'done', file: file('b.js'), add: 30, del: 5 }, { kind: 'edit', state: 'done', file: file('b.js'), add: 30, del: 5 }, { kind: 'edit', state: 'done', file: file('b.js'), add: 20, del: 5 },
  ];
  const s = summarize(rows, t);
  assert.equal(s.sentence, 'Read a file, ran 4 commands, used a tool, edited a file');
  assert.deepEqual([s.added, s.removed, s.blocked, s.stopped, s.count], [80, 15, 1, 0, 10]);
});

test('parts appear in the contract order and only when present; the first part has a capital', () => {
  const rows = [{ kind: 'edit', state: 'done', file: file('x') }, { kind: 'search', state: 'done' }, { kind: 'agent', state: 'done' }, { kind: 'fetch', state: 'done' }, { kind: 'write', state: 'done' }, { kind: 'other', state: 'done' }];
  assert.equal(summarize(rows, t).sentence, 'Searched once, fetched a page, ran an agent, used a tool, created a file, edited a file');
  assert.equal(summarize([{ kind: 'write', state: 'done' }, { kind: 'write', state: 'done' }], t).sentence, 'Created 2 files');
  assert.equal(summarize([], t).sentence, '');
});

test('thinking rows are not calls; two distinct files count two; a read without a path counts as one call each', () => {
  const rows = [{ kind: 'think', state: 'done' }, { kind: 'read', state: 'done', file: file('a') }, { kind: 'read', state: 'done', file: file('b') }, { kind: 'read', state: 'done' }];
  const s = summarize(rows, t);
  assert.equal(s.sentence, 'Read 3 files');
  assert.equal(s.count, 3);
});

test('stopped calls are counted for the suffix', () => {
  assert.equal(summarize([{ kind: 'run', state: 'stopped' }, { kind: 'run', state: 'done' }], t).stopped, 1);
});

test('a failed call is counted for the suffix; a declined one never reads as done, alone or beside others', () => {
  const s = summarize([{ kind: 'edit', state: 'failed', file: file('a') }, { kind: 'run', state: 'failed' }, { kind: 'run', state: 'done' }], t);
  assert.deepEqual([s.sentence, s.failed, s.stopped], ['Ran 2 commands, edited a file', 2, 0]);
  const declined = { kind: 'run', state: 'stopped', rejected: true };
  assert.deepEqual([summarize([declined], t).sentence, summarize([declined], t).stopped], ['You declined a call', 0]);
  assert.equal(summarize([{ kind: 'run', state: 'done' }, declined, declined], t).sentence, 'Ran a command, you declined 2 calls');
  assert.equal(summarize([{ kind: 'run', state: 'done' }], t).failed, 0);
});

test('phrase: one time is "once", more are counted', () => {
  assert.deepEqual([0, 1, 2].map((n) => phrase('Searched {n} time(s)', n)), ['Searched 0 times', 'Searched once', 'Searched 2 times']);
});

test('phrase: a, an, the number; templates without the noun marker keep the number', () => {
  assert.equal(phrase('Ran {n} agent(s)', 1), 'Ran an agent');
  assert.equal(phrase('Ran {n} command(s)', 1), 'Ran a command');
  assert.equal(phrase('Ran {n} command(s)', 0), 'Ran 0 commands');
  assert.equal(phrase('Did {n}', 3), 'Did 3');
});

test('TOL-B: calls sent to the background read "started"; commands before agents; the others keep "ran"', () => {
  const rows = [{ kind: 'run', state: 'done', bg: true }, { kind: 'run', state: 'pending', bg: true }, { kind: 'agent', bg: true }, { kind: 'agent', bg: true }, { kind: 'agent', bg: true }, { kind: 'agent', bg: true }];
  assert.equal(summarize(rows, t).sentence, 'Started 2 commands, started 4 agents');
  assert.equal(summarize([{ kind: 'run', bg: true }, { kind: 'run' }, { kind: 'agent', bg: true }, { kind: 'agent' }], t).sentence, 'Started a command, ran a command, started an agent, ran an agent');
  assert.equal(summarize([{ kind: 'read', bg: true, file: file('a') }, { kind: 'think' }], t).sentence, 'Read a file', 'only commands and agents can start');
});

test('TOL-C: one sentence for a mixed group: distinct files, singular and plural, then the figures and counts', () => {
  const rows = [
    { kind: 'read', state: 'done', file: file('a.js') }, { kind: 'run', state: 'done' }, { kind: 'run', state: 'blocked' }, { kind: 'other', state: 'done' },
    { kind: 'edit', state: 'done', file: file('b.js'), add: 2, del: 2 }, { kind: 'run', state: 'pending', bg: true }, { kind: 'agent', state: 'pending', bg: true },
  ];
  const s = summarize(rows, t);
  assert.equal(s.sentence, 'Read a file, started a command, ran 2 commands, started an agent, used a tool, edited a file');
  assert.deepEqual([s.added, s.removed, s.blocked, s.count], [2, 2, 1, 7]);
});
