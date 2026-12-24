'use strict';
// Copy and Rewind of a sent message, host side: what goes to the clipboard, what the confirmation is told, and what follows a confirmed rewind.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, sid } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { Transcript } = require('../core/transcript-fixture');

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function fakeInput({ supported = true, outcome = 'done' } = {}) {
  const calls = [];
  return { calls, available: true, rewindSupported: () => supported, rewind: async (sessionId, plan) => { calls.push([sessionId, plan]); return outcome; } };
}

async function open(input, content) {
  const t = setup({ input, rows: { sessions: [] } });
  const tr = new Transcript();
  tr.add('user', { message: { role: 'user', content } });
  tr.text('seen');
  tr.user('second');
  tr.text('ok');
  const dir = path.join(t.configDir, 'projects', 'p');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid(1)}.jsonl`), tr.text_());
  const panel = await t.open(1);
  await waitFor(() => panel.got('transcript.init').some((m) => m.n > 0), 'the transcript');
  const entry = [...t.panels.entries.values()][0];
  entry.live = true;
  entry.working = false;
  const epoch = panel.got('transcript.init').filter((m) => m.n > 0).pop().epoch;
  return { t, panel, entry, epoch };
}

const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } };

test('copy: words alone go to the clipboard by the host; a picture alone and a message with a picture go to the page without a path', async () => {
  for (const [content, want] of [
    [[{ type: 'text', text: 'plain words' }], undefined],
    [[{ type: 'text', text: '[Image #1]' }, image], { text: '', pictures: 1 }],
    [[{ type: 'text', text: '> a quote\nsee [Image #1]' }, image], { text: '> a quote\nsee [Image #1]', pictures: 1 }],
  ]) {
    const { t, panel, epoch } = await open(fakeInput(), content);
    try {
      panel.send({ v: 1, type: 'transcript.copy', epoch, item: 0 });
      if (!want) {
        await waitFor(() => panel.got('transcript.copied').length, 'copied');
        assert.deepEqual(t.fake.state.clipboard, ['plain words']);
      } else {
        await waitFor(() => panel.got('transcript.clipboard').length, 'the clipboard message');
        const [msg] = panel.got('transcript.clipboard');
        assert.deepEqual([msg.text, msg.pictures.length], [want.text, want.pictures]);
        assert.equal(msg.pictures[0].data, PNG);
      }
    } finally {
      t.cleanup();
    }
  }
});

test('rewind: the page is told the message and whether it can be done; nothing is driven before the confirmation', async () => {
  for (const [options, working, reason] of [[{}, false, undefined], [{}, true, 'busy'], [{ supported: false }, false, 'unsupported']]) {
    const input = fakeInput(options);
    const { t, panel, entry, epoch } = await open(input, [{ type: 'text', text: 'first' }]);
    try {
      entry.working = working;
      entry.workingAt = Date.now();
      panel.send({ v: 1, type: 'transcript.rewind', epoch, item: 0 });
      await waitFor(() => panel.got('transcript.rewindAsk').length, 'the question');
      const [ask] = panel.got('transcript.rewindAsk');
      assert.deepEqual([ask.text, ask.later, ask.edits, ask.ready, ask.reason], ['first', 1, false, !reason, reason]);
      assert.equal(input.calls.length, 0);
    } finally {
      t.cleanup();
    }
  }
});

test('rewind confirmed: the drive gets the first line, the message and picture return to the box, and it leaves the list', async () => {
  const input = fakeInput();
  const { t, panel, epoch } = await open(input, [{ type: 'text', text: 'redo [Image #1]\nplease' }, image]);
  try {
    panel.send({ v: 1, type: 'transcript.rewindRun', epoch, item: 0, choice: 'conversation' });
    await waitFor(() => panel.got('transcript.rewindResult').length, 'the result');
    assert.deepEqual(input.calls, [[sid(1), { first: 'redo [Image #1]', skip: 0, choice: 'conversation' }]]);
    assert.equal(panel.got('transcript.rewindResult')[0].result, 'done');
    const [back] = panel.got('composer.reused');
    assert.equal(back.text, 'redo [Image #1]\nplease');
    assert.deepEqual(back.chips.map((c) => [c.kind, c.token]), [['image', 1]]);
    assert.equal(panel.got('transcript.init').pop().n, 0);
  } finally {
    t.cleanup();
  }
});

test('rewind that fails says why and changes nothing; code only keeps the conversation', async () => {
  for (const [outcome, choice] of [['notFound', 'conversation'], ['done', 'code']]) {
    const { t, panel, epoch } = await open(fakeInput({ outcome }), [{ type: 'text', text: 'first' }]);
    try {
      const before = panel.got('transcript.init').length;
      panel.send({ v: 1, type: 'transcript.rewindRun', epoch, item: 0, choice });
      await waitFor(() => panel.got('transcript.rewindResult').length, 'the result');
      assert.equal(panel.got('transcript.rewindResult')[0].result, outcome);
      assert.equal(panel.got('composer.reused').length, 0);
      assert.equal(panel.got('transcript.init').length, before);
    } finally {
      t.cleanup();
    }
  }
});

test('typed /rewind lists the messages, newest first; a pick asks the same confirmation and drives nothing yet', async () => {
  const input = fakeInput();
  const { t, panel, epoch } = await open(input, [{ type: 'text', text: 'first' }]);
  try {
    panel.send({ v: 1, type: 'command.run', name: 'rewind' });
    await waitFor(() => panel.got('command.view').length, 'the list');
    const [view] = panel.got('command.view');
    // The current point leads the list and is not a target; the messages follow with their numbers.
    assert.deepEqual(view.sections[0].rows.map((r) => [r.label, r.n, r.current]), [['Now', undefined, true], ['second', 2, undefined], ['first', 1, undefined]]);
    assert.equal(view.sections[0].rows[0].action, undefined);
    panel.send({ v: 1, type: 'command.act', seq: view.seq, id: view.sections[0].rows[2].action });
    await waitFor(() => panel.got('transcript.rewindAsk').length, 'the question');
    assert.deepEqual([panel.got('transcript.rewindAsk')[0].epoch, panel.got('transcript.rewindAsk')[0].text], [epoch, 'first']);
    assert.equal(input.calls.length, 0);
  } finally {
    t.cleanup();
  }
});
