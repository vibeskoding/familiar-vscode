'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('../../src/core/attach-group');

test('when one attach of a job ends, the others of that job end once and no other job\'s does', () => {
  const ended = [];
  const leaves = {};
  const add = (job, name) => { leaves[name] = join(job, () => { ended.push(name); assert.equal(leaves[name](), 0, 'its own leave does nothing more'); }); };
  add('j1', 'input');
  add('j1', 'reader');
  add('j1', 'second');
  add('j2', 'other');
  assert.equal(leaves.reader(), 2);
  assert.deepEqual(ended.sort(), ['input', 'second']);
  assert.equal(leaves.reader(), 0, 'a second call does nothing');
  assert.equal(leaves.other(), 0, 'alone');
  add('j1', 'next');
  assert.equal(leaves.input(), 0, 'an attach ended with its group cannot end a later one');
  assert.equal(leaves.next(), 0);
});

test('an attach the user is looking at is not ended with the others, and leaves alone later', () => {
  const ended = [];
  let front = true;
  const shown = join('j3', () => ended.push('shown'), () => front);
  const reader = join('j3', () => ended.push('reader'));
  assert.equal(reader(), 0);
  assert.deepEqual(ended, []);
  join('j3', () => ended.push('next'));
  front = false;
  assert.equal(shown(), 1);
  assert.deepEqual(ended, ['next']);
});
