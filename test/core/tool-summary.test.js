'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize, runningHeader, phrase } = require('../../src/core/tool-summary');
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
  assert.equal(summarize(rows, t).sentence, 'Searched a time, fetched a page, ran an agent, used a tool, created a file, edited a file');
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

test('phrase: a, an, the number; templates without the noun marker keep the number', () => {
  assert.equal(phrase('Ran {n} agent(s)', 1), 'Ran an agent');
  assert.equal(phrase('Ran {n} command(s)', 1), 'Ran a command');
  assert.equal(phrase('Ran {n} command(s)', 0), 'Ran 0 commands');
  assert.equal(phrase('Did {n}', 3), 'Did 3');
});

test('runningHeader: one command is "Running a command", otherwise the call count (TRN-A)', () => {
  assert.equal(runningHeader([{ kind: 'run' }], t), 'Running a command');
  assert.equal(runningHeader([{ kind: 'run' }, { kind: 'read' }, { kind: 'think' }, { kind: 'edit' }], t), '3 tool calls');
});
