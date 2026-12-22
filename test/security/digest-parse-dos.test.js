'use strict';
// Security review F-3: a reply whose block holds more than about 125,000 items that fail validation makes parseMessage throw a RangeError
// (`out.invalid.push(...result.invalid)`, src/core/digest-parse.js:100: spread arguments exceed the engine's stack). The host reads replies in a
// loop whose failure is swallowed (panel-digest.js scan): the scan stalls on that reply for good, so no later question or answer is ever read.
// These tests assert the intended contract ("Never throws") and the host consequence. They FAIL on 69b4246.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMessage } = require('../../src/core/digest-parse');
const { DigestIndex } = require('../../src/core/digest-index');
const { cleanup } = require('../core/helpers');
const support = require('./digest-support');

test.after(cleanup);

/** A block with `n` items that are not objects: each is one invalid item, 2 bytes of input. */
const hostile = (n) => `\`\`\`familiar-digest\n{"v":1,"items":[${new Array(n).fill('1').join(',')}]}\n\`\`\``;

for (const n of [100000, 130000, 1000000]) {
  test(`parseMessage never throws: ${n} invalid items in one block`, () => {
    assert.doesNotThrow(() => parseMessage(hostile(n)));
    const parsed = parseMessage(hostile(n));
    assert.equal(parsed.invalid.length, n, 'every invalid item is counted');
  });
}

test('the index survives a reply with 200,000 invalid items and still reads the next reply', () => {
  const index = new DigestIndex();
  assert.doesNotThrow(() => index.addAssistant({ id: 'a1', at: 1, text: hostile(200000) }));
  index.addAssistant({ id: 'a2', at: 2, text: support.reply([support.question('O-4', 'Allow?', ['yes'])]) });
  assert.deepEqual(index.counts(), { waiting: 1, decided: 0 });
});

test('host: one hostile reply does not stop the digest from reading later replies', async () => {
  const { t, panel } = await support.open((tr) => {
    tr.text(hostile(200000));
    tr.text(support.reply([support.question('O-4', 'Allow writing a hook?', ['yes', 'no'])]));
  }, { waitScan: false });
  try {
    await support.waitFor(() => support.lastCounts(panel).waiting === 1, 'the question after the hostile reply is counted', 4000);
    assert.equal(support.lastCounts(panel).scanning, false, 'the scan ended');
  } finally {
    t.cleanup();
  }
});
