'use strict';
// A rewind in the transcript index: the next prompt branches (record shapes of CLI 2.1.357, 2026-12-29), and until then the list is cut by whoever saw
// the rewind; what is written next confirms or undoes that cut.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { TranscriptIndex, E } = require('../../src/core/transcript-index');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { Transcript } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const kinds = (ix) => ix.entries.map((e) => e.kind);
const TALK = [E.USER, E.ASSISTANT, E.USER, E.ASSISTANT, E.USER, E.ASSISTANT];

/** What the CLI writes after the reply: hook and duration records, which are linked but not drawn. */
const endTurn = (t) => {
  t.add('attachment', { attachment: { type: 'hook_success', hookName: 'Stop' } });
  return t.add('system', { subtype: 'turn_duration', durationMs: 1008 });
};

/** Three turns. `start`: records before the first prompt (a SessionStart hook), without which the first prompt has no parent. */
function talk({ start = true } = {}) {
  const t = new Transcript();
  const root = start ? t.add('attachment', { attachment: { type: 'hook_additional_context' } }) : null;
  const users = [];
  const ends = [];
  for (const word of ['one', 'two', 'three']) {
    users.push(t.user(word));
    t.text(`reply ${word}`);
    ends.push(endTurn(t));
  }
  return { t, root, users, ends };
}

async function indexOf(t) {
  const file = path.join(tempDir('transcript-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const ix = new TranscriptIndex();
  await ix.update(file);
  t.lines = [];
  const append = async () => {
    fs.appendFileSync(file, t.text_());
    t.lines = [];
    return ix.update(file);
  };
  return { ix, file, append };
}

test('a rewind to the first message: the next prompt has no parent, or the one of the first, and starts the list over', async () => {
  for (const start of [false, true]) {
    const { t, root } = talk({ start });
    const { ix, append } = await indexOf(t);
    assert.deepEqual(kinds(ix), TALK);
    t.user('anew', { parent: root });
    const r = await append();
    assert.deepEqual(kinds(ix), [E.USER], `with ${start ? 'a hook record' : 'nothing'} before the first message`);
    assert.equal(r.from, 0);
    t.text('fresh');
    await append();
    assert.deepEqual(kinds(ix), [E.USER, E.ASSISTANT]);
  }
});

test('a record with no parent that is no rewind drops nothing: a compaction, a sidechain, a result, a notice, a conversation that did not begin so', async () => {
  const { t } = talk({ start: false });
  const { ix, append } = await indexOf(t);
  t.add('system', { subtype: 'compact_boundary', content: 'Conversation compacted', logicalParentUuid: t.leaf }, { parent: null });
  t.summary('What was said');
  t.user('a prompt of a subagent', { parent: null, sidechain: true });
  t.result('toolu_x', 'late', { parent: null });
  t.add('user', { message: { role: 'user', content: 'copied' }, logicalParentUuid: t.leaf }, { parent: null });
  await append();
  assert.deepEqual(kinds(ix).slice(0, 7), [...TALK, E.COMPACT]);
  assert.equal(ix.entries.at(-1).kind, E.USER);

  const other = talk({ start: true });
  const begun = await indexOf(other.t);
  other.t.user('no parent, though the first message had one', { parent: null });
  await begun.append();
  assert.deepEqual(kinds(begun.ix), [...TALK, E.USER]);
});

test('a cut takes the message and what followed off the list; the next prompt confirms it, and a late record of the old turn does not bring it back', async () => {
  const { t, users, ends } = talk();
  const { ix, append } = await indexOf(t);
  const { epoch } = ix;
  assert.equal(ix.cutBefore(users[1], 'some-other-record'), false, 'something was said since the rewind was seen');
  assert.equal(ix.cutBefore('unknown'), false);
  assert.deepEqual(kinds(ix), TALK);
  assert.equal(ix.cutBefore(users[1], ix.lastUuid()), true);
  assert.deepEqual(kinds(ix), [E.USER, E.ASSISTANT]);
  assert.equal(ix.epoch, epoch + 1, 'a new list');
  assert.equal(ix.entryOfUuid(users[2]), -1);

  t.add('attachment', { attachment: { type: 'hook_success', hookName: 'Stop' } }, { parent: ends[2] });
  t.raw({ type: 'last-prompt', leafUuid: '00000000-0000-0000-0000-000000000000', explicit: true });
  await append();
  assert.deepEqual(kinds(ix), [E.USER, E.ASSISTANT]);

  t.user('two, better', { parent: ends[0] });
  t.text('reply');
  const r = await append();
  assert.deepEqual(kinds(ix), [E.USER, E.ASSISTANT, E.USER, E.ASSISTANT]);
  assert.equal(r.from, 1, 'the reply before is no longer the newest');
  assert.equal(ix.uncut(), false, 'the prompt settled it');
});

test('a half written last line changes nothing until it is whole', async () => {
  const { t, users, ends } = talk();
  const { ix, file } = await indexOf(t);
  ix.cutBefore(users[2]);
  t.user('three, better', { parent: ends[1] });
  const line = t.text_();
  fs.appendFileSync(file, line.slice(0, 60));
  await ix.update(file);
  assert.equal(ix.size, 4);
  assert.ok(ix.cut, 'still waiting for the next prompt');
  fs.appendFileSync(file, line.slice(60));
  await ix.update(file);
  assert.deepEqual([ix.size, ix.cut], [5, undefined]);
});

test('messages the CLI has again come back: put back by the caller, or by a prompt that continues them; also after two rewinds', async () => {
  for (const how of ['caller', 'prompt']) {
    const { t, users, ends } = talk();
    const { ix, append } = await indexOf(t);
    const whole = JSON.stringify(ix.entries);
    ix.cutBefore(users[2]);
    ix.cutBefore(users[1]);
    assert.equal(ix.size, 2);
    if (how === 'caller') {
      assert.equal(ix.uncut(), true);
      assert.equal(JSON.stringify(ix.entries), whole);
      assert.equal(ix.uncut(), false);
      continue;
    }
    t.user('after the restart', { parent: ends[2] });
    const r = await append();
    assert.deepEqual([kinds(ix), r.from], [[...TALK, E.USER], 1]);
  }
});

test('a session whose file is only read from its end keeps the cut for the caller to make again once the whole file is read', async () => {
  const { t, users } = talk();
  const file = path.join(tempDir('transcript-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const session = new TranscriptSession({ file });
  await session.refresh();
  const last = session.index.lastUuid();
  assert.equal(await session.cutBefore(users[2], last), true);
  await session.backfill();
  assert.equal(session.size, 6);
  assert.equal(await session.cutBefore(users[2], last), true);
  assert.equal(session.size, 4);
  assert.equal(await session.uncut(), true);
  assert.equal(session.size, 6);
});
