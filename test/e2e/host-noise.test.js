'use strict';
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { test } = require('node:test');
const { withoutTreeRace } = require('./lib/host-noise');

const RACE = 'TreeError [familiar.background] Data tree node not found: 1/background:11111111-1111-4111-8111-111111110000:c0111111';

function setUp() {
  const target = new EventEmitter();
  const said = [];
  const seen = [];
  target.on('unhandledRejection', (reason) => seen.push(reason));
  const undo = withoutTreeRace(target, (text) => said.push(text));
  return { target, said, seen, undo };
}

test("the race of VS Code's tree reaches no listener and is printed", () => {
  const { target, said, seen } = setUp();
  assert.equal(target.emit('unhandledRejection', new Error(RACE)), true, 'counts as handled');
  assert.deepEqual(seen, []);
  assert.equal(said.length, 1);
  assert.match(said[0], /Data tree node not found/);
});

test('every other rejection and event is passed on, and the undo ends it', () => {
  const { target, said, seen, undo } = setUp();
  const others = [new Error(`wrapped: ${RACE}`), new Error('TreeError [other.view] Data tree node not found: 1'), new TypeError('x is undefined'), undefined, 'text'];
  for (const reason of others) target.emit('unhandledRejection', reason);
  assert.deepEqual(seen, others);
  let exceptions = 0;
  target.on('uncaughtException', () => { exceptions += 1; });
  target.emit('uncaughtException', new Error(RACE));
  assert.equal(exceptions, 1, 'an exception is not a rejection');
  assert.deepEqual(said, []);
  undo();
  target.emit('unhandledRejection', new Error(RACE));
  assert.equal(seen.length, others.length + 1);
});
