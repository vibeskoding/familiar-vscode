'use strict';
// Clipboard answers leave in the order the writes were asked for (core/clip-answer.js): the page matches them to its buttons by order.
const test = require('node:test');
const assert = require('node:assert/strict');
const { answerInOrder } = require('../../src/core/clip-answer');

test('a write that fails at once is told after a slow one asked before it; each owner has its own order', async () => {
  const told = [];
  const page = {};
  let finish;
  const slow = answerInOrder(page, () => new Promise((resolve) => { finish = resolve; }), (ok) => told.push(['first', ok]));
  const fast = answerInOrder(page, () => { throw new Error('refused'); }, (ok) => told.push(['second', ok]));
  await answerInOrder({}, () => undefined, (ok) => told.push(['other page', ok]));
  assert.deepEqual(told, [['other page', true]]);
  finish();
  await Promise.all([slow, fast]);
  assert.deepEqual(told, [['other page', true], ['first', true], ['second', false]]);
});

test('a failure to tell does not stop the answers that follow', async () => {
  const told = [];
  const page = {};
  await assert.rejects(answerInOrder(page, () => undefined, () => { throw new Error('page gone'); }), /page gone/);
  await answerInOrder(page, () => undefined, (ok) => told.push(ok));
  assert.deepEqual(told, [true]);
});
