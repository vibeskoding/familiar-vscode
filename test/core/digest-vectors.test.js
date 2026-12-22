'use strict';
// The shared vectors of the decision digest (test/fixtures/digest/vectors.json): replies and prompts in, the rows out (state, section, order,
// counts, the texts a click would send). The mobile app runs the same file against its own implementation, so every expectation is written from the
// spec (sections 4, 6 and 9), not read back from this code. Each case is a list of events in transcript order: an assistant reply, a user prompt
// (`own` is true when this client sent it), or `{ seen: [{ key, rev }] }` (`rev` is the id of the reply of the revision) for the decisions the user marked Seen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { DigestIndex } = require('../../src/core/digest-index');
const { wireRow } = require('../../src/core/digest-wire');

const VECTORS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'digest', 'vectors.json'), 'utf8'));

/** The fields a vector pins for one wire row. */
function project(row) {
  const out = { key: row.key, kind: row.kind, section: row.section, state: row.state, msg: row.msg, text: row.text };
  if (row.answer !== undefined) out.answer = row.answer;
  if (row.stale) out.stale = true;
  if (row.tag !== undefined) out.tag = row.tag;
  if (row.kind === 'question') Object.assign(out, { safe: row.options.map((o) => o.safe), rec: row.options.map((o) => o.rec), sends: row.sends });
  else out.undoText = row.undoText;
  return out;
}

function run(events) {
  const index = new DigestIndex();
  const seen = new Set();
  /** This client's sends that are still on their way: key -> the reply of the revision the user clicked. */
  const sent = new Map();
  for (const event of events) {
    if (event.seen) for (const s of event.seen) seen.add(`${s.key}@${s.rev}`);
    else if (event.sent) sent.set(event.sent.key, event.sent.msg);
    else if (event.role === 'assistant') index.addAssistant({ id: event.id, at: event.at, text: event.text });
    else {
      const hit = index.match(event.text);
      const rev = index.addUser({ id: event.id, at: event.at, text: event.text, own: event.own === true, sentMsg: (key) => sent.get(key) });
      if (hit && (rev || index.stale.get(hit.rev.item.key) === hit.rev.id)) sent.delete(hit.rev.item.key);
    }
  }
  const isSeen = (key, rev) => seen.has(`${key}@${rev}`);
  return { counts: index.counts(isSeen), rows: index.rows(isSeen).map((row) => project(wireRow(row, undefined, { ok: true }))) };
}

test('the vectors file is well formed: named cases, events in order, expectations with counts and rows', () => {
  assert.ok(VECTORS.length >= 40, `${VECTORS.length} cases`);
  assert.equal(new Set(VECTORS.map((c) => c.name)).size, VECTORS.length, 'names are unique');
  for (const c of VECTORS) {
    assert.ok(Array.isArray(c.events) && c.events.length > 0, c.name);
    const times = c.events.filter((e) => e.at !== undefined).map((e) => e.at);
    assert.deepEqual([...times].sort((a, b) => a - b), times, `${c.name}: events are in time order`);
    assert.ok(Number.isInteger(c.expect.counts.waiting) && Number.isInteger(c.expect.counts.decided) && Array.isArray(c.expect.rows), c.name);
  }
});

for (const c of VECTORS) {
  test(`vector: ${c.name}`, () => {
    const { counts, rows } = run(c.events);
    assert.deepEqual(rows, c.expect.rows);
    assert.deepEqual(counts, c.expect.counts);
  });
}
