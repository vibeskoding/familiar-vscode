'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { pastTreeRace } = require('./lib/host-noise');

const RACE = 'TreeError [familiar.background] Data tree node not found: 1/background:11111111-1111-4111-8111-111111110000:c0111111';

/** A command that fails with each of `errors` in turn and then works; `calls()` says how often it ran. */
function failing(...errors) {
  let calls = 0;
  const command = async () => {
    calls += 1;
    if (errors.length) throw errors.shift();
  };
  return { command, calls: () => calls };
}

test("a command refused for the race of VS Code's tree runs again until it works", async () => {
  const { command, calls } = failing(new Error(RACE), new Error(RACE));
  await pastTreeRace('open', command);
  assert.equal(calls(), 3);
});

test('any other failure is thrown at once, also after the race', async () => {
  const wrong = new Error('command not found');
  const first = failing(wrong);
  await assert.rejects(pastTreeRace('open', first.command), wrong);
  assert.equal(first.calls(), 1);
  const second = failing(new Error(RACE), new Error('TreeError [other.view] Data tree node not found: 1'));
  await assert.rejects(pastTreeRace('open', second.command), /other\.view/);
  assert.equal(second.calls(), 2);
});
