'use strict';
// The token count of the working line: the freshest the CLI tells. Its screen counter moves while a turn thinks or runs a tool and is gone while
// reply text streams; the transcript gives an exact sum, but only when a whole block of the reply is written.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFake, installFake } = require('./fake-vscode');

const hook = installFake(createFake());
const { Transcripts } = require('../../src/vscode/panel-transcript');
test.after(() => hook.uninstall());

const tx = (tokens, since = 1000, open = true) => ({ working: null, session: { turnState: () => ({ tokens, since, open, phase: 'think' }) } });
const workingOf = (entry, state) => Transcripts.prototype.workingOf.call({}, entry, state);

test('the screen counter is used while it is ahead of the transcript, written as the CLI wrote it', () => {
  const entry = { working: true, screenCount: { text: '82' } };
  assert.deepEqual(workingOf(entry, tx(0)), { since: 1000, phase: 'think', tokens: 82, shown: '82' });
  entry.screenCount = { text: '3.4k' };
  assert.deepEqual(workingOf(entry, tx(82)), { since: 1000, phase: 'think', tokens: 3400, shown: '3.4k' });
  assert.deepEqual(workingOf(entry, tx(3449)), { since: 1000, phase: 'think', tokens: 3449 }, 'a finished block gives the exact figure');
});

test('a count read in an earlier turn is not shown in the next one, and none stays once the session stops working', () => {
  const entry = { working: true, screenCount: { text: '5.2k' } };
  workingOf(entry, tx(0, 1000));
  assert.deepEqual(workingOf(entry, tx(0, 2000)), { since: 2000, phase: 'think' });
  entry.screenCount = { text: '25' };
  assert.equal(workingOf(entry, tx(0, 2000)).tokens, 25);
  entry.working = false;
  assert.equal(workingOf(entry, tx(0, 2000)), null);
  assert.equal(entry.screenCount, undefined);
});
