'use strict';
// The host side of the side question popup against the fake editor: what the typed /btw and the menu rows do, what each `sq.*` message
// does, the refusals, and that nothing reaches the session. The CLI is a fake runner: no process, no real ~/.claude. The Undo timer is
// tested with injected timers in test/core/side-question.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { waitFor } = require('./harness');
const { cleanup } = require('../core/helpers');
const { setup, sid, DOCS } = require('./panel-fixture');
const sideQuestion = require('../../src/core/side-question');

test.after(cleanup);

const flush = () => new Promise((resolve) => setImmediate(resolve));
const ok = (text) => JSON.stringify({ type: 'result', result: text, is_error: false });

async function open(runner) {
  const input = {
    available: true,
    agentRow: async () => ({ jobId: 'aa000001', cwd: DOCS, state: 'done', row: { id: 'aa000001', kind: 'background', pid: 7, state: 'done', sessionId: sid(1), cwd: DOCS } }),
    records: async () => [],
    commands: async () => ({ names: new Set(['compact']), terminal: new Set() }),
    sent: [],
    send: async (sessionId, text) => { input.sent.push([sessionId, text]); return { status: 'sent' }; },
    poll: async () => undefined,
    claudePath: () => '/fake/claude',
  };
  const t = setup({ input });
  const calls = [];
  t.panels.sideQuestions.runner = async (file, args, options) => { calls.push({ file, args, options }); return runner(file, args, options, calls.length); };
  const panel = await t.open(1);
  return { t, panel, input, calls };
}
const last = (panel) => panel.got('sq.state').at(-1);

test('a typed /btw with a question opens the popup, asks a fork that is never saved, and stores the answer; the session gets nothing', async () => {
  const { t, panel, input, calls } = await open(async () => ok('It holds the parser.'));
  try {
    panel.send({ v: 1, type: 'composer.send', text: '/btw why that file?', clientId: 'c1', attachments: [] });
    await waitFor(() => last(panel) && last(panel).items.length === 1, 'the answer');
    const state = last(panel);
    assert.equal(state.open, true);
    assert.deepEqual(state.items.map((x) => [x.q, x.a, x.err]), [['why that file?', 'It holds the parser.', null]]);
    assert.equal(state.announce, 'ok');
    assert.equal(panel.got('sq.state').find((m) => m.pending).pending.q, 'why that file?', 'asking was shown first');
    assert.equal(input.sent.length, 0, 'never a message of the session');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].file, '/fake/claude');
    assert.equal(calls[0].options.cwd, DOCS);
    assert.ok(calls[0].options.timeoutMs > 0 && calls[0].options.group === true, 'bounded, and the CLI children end with it');
    for (const flag of ['-p', '--fork-session', '--no-session-persistence', '--settings']) assert.ok(calls[0].args.includes(flag), flag);
    assert.equal(calls[0].args[calls[0].args.indexOf('--resume') + 1], sid(1));
    assert.ok(calls[0].args.at(-1).endsWith('why that file?'));
  } finally {
    t.cleanup();
  }
});

test('a bare /btw opens the popup on what is there without asking; the Side question menu row does the same, and Ask: text asks', async () => {
  const { t, panel, calls } = await open(async () => ok('A'));
  try {
    panel.send({ v: 1, type: 'composer.send', text: '/btw', clientId: 'c1', attachments: [] });
    await waitFor(() => panel.got('sq.state').length === 1, 'the popup');
    assert.deepEqual([last(panel).open, last(panel).items], [true, []]);
    assert.equal(calls.length, 0);
    panel.send({ v: 1, type: 'sq.close' });
    await flush();
    panel.send({ v: 1, type: 'composer.command', id: 'btw' });
    await waitFor(() => panel.got('sq.state').length === 2 && last(panel).open, 'reopened by the row');
    assert.equal(calls.length, 0);
    panel.send({ v: 1, type: 'composer.command', id: 'btw', text: 'what next?' });
    await waitFor(() => last(panel).items.length === 1, 'asked by the Ask row');
    assert.equal(last(panel).items[0].q, 'what next?');
  } finally {
    t.cleanup();
  }
});

test('sq.open (the selection toolbar) opens the popup on what is there and asks nothing', async () => {
  const { t, panel, calls } = await open(async () => ok('A'));
  try {
    panel.send({ v: 1, type: 'sq.open' });
    await waitFor(() => panel.got('sq.state').length === 1, 'the popup');
    assert.deepEqual([last(panel).open, last(panel).items], [true, []]);
    assert.equal(calls.length, 0);
  } finally {
    t.cleanup();
  }
});

test('refused: empty after trimming and a second question while one is answered start no process; 3,000 characters do', async () => {
  let finish;
  const { t, panel, calls } = await open(() => new Promise((resolve) => { finish = () => resolve(ok('done')); }));
  try {
    panel.send({ v: 1, type: 'sq.ask', text: '   ' });
    await flush();
    assert.equal(calls.length, 0);
    panel.send({ v: 1, type: 'sq.ask', text: 'a'.repeat(3000) });
    await waitFor(() => calls.length === 1, 'the first question');
    panel.send({ v: 1, type: 'sq.ask', text: 'second' });
    await flush();
    assert.equal(calls.length, 1, 'one at a time per session');
    finish();
    await waitFor(() => last(panel).items.length === 1, 'the answer');
    assert.equal(last(panel).pending, null);
  } finally {
    t.cleanup();
  }
});

test('a failed answer is an error row with the cause; Retry asks the same question again and replaces the row', async () => {
  const { t, panel, calls } = await open(async (file, args, options, n) => {
    if (n === 1) throw Object.assign(new Error('the claude program was not found'), { code: 'ENOENT' });
    return ok('second try');
  });
  try {
    panel.send({ v: 1, type: 'sq.ask', text: 'q1' });
    await waitFor(() => last(panel) && last(panel).items.length === 1, 'the failure');
    const failed = last(panel);
    assert.equal(failed.announce, 'fail');
    assert.equal(failed.items[0].a, null);
    assert.ok(failed.items[0].err && failed.items[0].err.length <= 300);
    panel.send({ v: 1, type: 'sq.retry', id: failed.items[0].id });
    await waitFor(() => last(panel).items.length === 1 && last(panel).items[0].a === 'second try', 'the retry');
    assert.equal(calls.length, 2);
    panel.send({ v: 1, type: 'sq.retry', id: 999 });
    await flush();
    assert.equal(calls.length, 2, 'an unknown id asks nothing');
  } finally {
    t.cleanup();
  }
});

test('a CLI that reports an error or prints nothing readable is an error row, not an answer', async () => {
  const replies = [JSON.stringify({ result: 'No conversation found', is_error: true }), 'not json', ok('   ')];
  const { t, panel } = await open(async (file, args, options, n) => replies[n - 1]);
  try {
    for (let n = 1; n <= 3; n += 1) {
      panel.send({ v: 1, type: 'sq.ask', text: `q${n}` });
      await waitFor(() => last(panel) && last(panel).items.length === n, `row ${n}`);
    }
    assert.deepEqual(last(panel).items.map((x) => x.a), [null, null, null]);
    assert.match(last(panel).items[0].err, /No conversation found/);
  } finally {
    t.cleanup();
  }
});

test('25 questions asked: all 25 are kept', async () => {
  const { t, panel } = await open(async () => ok('A'));
  try {
    for (let n = 1; n <= 25; n += 1) {
      panel.send({ v: 1, type: 'sq.ask', text: `q${n}` });
      await waitFor(() => last(panel) && last(panel).items.at(-1) && last(panel).items.at(-1).q === `q${n}` && !last(panel).pending, `q${n}`);
    }
    assert.equal(last(panel).items.length, 25);
    assert.equal(last(panel).items[0].q, 'q1');
  } finally {
    t.cleanup();
  }
});

test('closing while a question runs keeps it running; the answer is stored and announced, and the exchanges survive closing and reopening the tab', async () => {
  let finish;
  const { t, panel } = await open(() => new Promise((resolve) => { finish = () => resolve(ok('late')); }));
  try {
    panel.send({ v: 1, type: 'sq.ask', text: 'slow one' });
    await waitFor(() => last(panel) && last(panel).pending, 'pending');
    panel.send({ v: 1, type: 'sq.close' });
    finish();
    await waitFor(() => last(panel).items.length === 1, 'the answer arrived');
    assert.equal(last(panel).open, false, 'a closed popup stays closed when the answer arrives');
    assert.equal(last(panel).announce, 'ok', 'and the answer is still announced');
    panel.dispose();
    const again = await t.open(1);
    again.send({ v: 1, type: 'composer.send', text: '/btw', clientId: 'c2', attachments: [] });
    await waitFor(() => again.got('sq.state').length > 0, 'reopened');
    assert.deepEqual(again.got('sq.state').at(-1).items.map((x) => x.a), ['late']);
  } finally {
    t.cleanup();
  }
});

test('Clear removes every exchange and offers Undo; Undo brings them back', async () => {
  const { t, panel } = await open(async () => ok('A'));
  try {
    panel.send({ v: 1, type: 'sq.ask', text: 'q1' });
    await waitFor(() => last(panel) && last(panel).items.length === 1, 'asked');
    panel.send({ v: 1, type: 'sq.clear' });
    await waitFor(() => last(panel).items.length === 0 && last(panel).undo === true, 'cleared');
    panel.send({ v: 1, type: 'sq.undo' });
    await waitFor(() => last(panel).items.length === 1 && last(panel).undo === false, 'restored');
  } finally {
    t.cleanup();
  }
});

test('read-only and untrusted sessions: a reason in the state, no process, earlier answers kept', async () => {
  const { t, panel, calls } = await open(async () => ok('A'));
  try {
    panel.send({ v: 1, type: 'sq.ask', text: 'q1' });
    await waitFor(() => last(panel) && last(panel).items.length === 1, 'asked');
    t.panels.sideQuestions.trusted = () => false;
    panel.send({ v: 1, type: 'sq.ask', text: 'q2' });
    await waitFor(() => last(panel).reason === 'offline', 'offline');
    assert.equal(calls.length, 1);
    assert.equal(last(panel).items.length, 1);
    t.panels.sideQuestions.trusted = () => true;
    t.panels.entries.get(sid(1)).composer.facts = { readOnly: true };
    panel.send({ v: 1, type: 'sq.ask', text: 'q3' });
    await waitFor(() => last(panel).reason === 'readonly', 'read-only');
    assert.equal(calls.length, 1);
  } finally {
    t.cleanup();
  }
});

test('Copy writes the raw Markdown of the answer to the clipboard; an unknown id writes nothing', async () => {
  const { t, panel } = await open(async () => ok('**raw** `md`'));
  try {
    const written = [];
    t.panels.sideQuestions.clipboard = { writeText: async (text) => { written.push(text); } };
    panel.send({ v: 1, type: 'sq.ask', text: 'q1' });
    await waitFor(() => last(panel) && last(panel).items.length === 1, 'asked');
    panel.send({ v: 1, type: 'sq.copy', id: last(panel).items[0].id });
    panel.send({ v: 1, type: 'sq.copy', id: 424242 });
    await waitFor(() => written.length === 1, 'copied');
    await flush();
    assert.deepEqual(written, ['**raw** `md`']);
    assert.deepEqual(panel.got('transcript.clipped').map((m) => m.ok), [true, false], 'the page is told how each copy went');
  } finally {
    t.cleanup();
  }
});

test('extra keys of a question are dropped by the protocol (the host owns the session and folder); a very long one is asked whole', async () => {
  const { t, panel, calls } = await open(async () => ok('A'));
  try {
    panel.send({ v: 1, type: 'sq.ask', text: 'fine', sessionId: sid(9), cwd: '/etc' });
    await waitFor(() => calls.length === 1, 'asked');
    assert.equal(calls[0].options.cwd, DOCS);
    assert.equal(calls[0].args[calls[0].args.indexOf('--resume') + 1], sid(1));
    await waitFor(() => !last(panel).pending, 'answered');
    panel.send({ v: 1, type: 'sq.ask', text: 'x'.repeat(100000) });
    await waitFor(() => calls.length === 2, 'the long question is asked');
    assert.ok(calls[1].args.at(-1).endsWith('x'.repeat(100000)));
  } finally {
    t.cleanup();
  }
});

// R-5: `-p` skips the CLI's trust dialog, so the folder must be covered by the window's trust.
test('security: a session whose folder lies outside the trusted workspace folders starts no process and says why', async () => {
  const { t, panel, calls } = await open(async () => ok('A'));
  try {
    t.fake.state.folders = [path.resolve('another-folder')];
    panel.send({ v: 1, type: 'sq.ask', text: 'q1' });
    await waitFor(() => last(panel) && last(panel).reason === 'offline', 'the reason');
    await flush();
    assert.equal(calls.length, 0);
  } finally {
    t.cleanup();
  }
});
