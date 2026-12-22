'use strict';
// The known-bug marker of the E2E suites (lib/expect-fail.js): a failing body passes, a passing body fails, an expired marker fails.
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { knownBug } = require('./lib/expect-fail');

const FUTURE = '2999-01-01';
const meta = (extra = {}) => ({ bug: 'T-1', owner: 'someone', added: '2999-01-01', expires: '2999-01-10', ...extra });
/** Registers through a fake `it` and returns the function the real runner would call. */
const run = (marker, body) => {
  let registered;
  marker((title, fn) => { registered = { title, fn }; })('a title', body);
  return registered;
};

describe('knownBug', () => {
  it('passes while the body still fails, and says which bug in the title', async () => {
    const test = run(knownBug(meta()), async () => { assert.equal(1, 2); });
    assert.match(test.title, /^TODO known bug T-1 \(someone, expires 2999-01-10\): a title$/);
    await test.fn();
  });

  it('fails when the body passes: the bug is fixed and the marker must go', async () => {
    const test = run(knownBug(meta()), async () => undefined);
    await assert.rejects(test.fn(), /now passes: the bug is fixed, remove the knownBug marker/);
  });

  it('fails once the expiry date has passed, even if the body still fails', async () => {
    const test = run(knownBug(meta({ added: '2020-01-01', expires: '2020-01-10' })), async () => { throw new Error('x'); });
    await assert.rejects(test.fn(), /has expired/);
  });

  it('refuses a marker without owner or dates, or with an expiry more than 14 days out', () => {
    assert.throws(() => knownBug(meta({ owner: '' })), /needs bug, owner/);
    assert.throws(() => knownBug(meta({ expires: 'soon' })), /needs bug, owner/);
    assert.throws(() => knownBug(meta({ added: FUTURE, expires: '2999-01-16' })), /more than 14 days/);
    assert.doesNotThrow(() => knownBug(meta({ added: FUTURE, expires: '2999-01-15' })));
  });
});
