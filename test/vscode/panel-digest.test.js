'use strict';
// The host side of the decision digest (D2, D3) against the fake editor, fake session files under .cache and a fake input channel: what the
// page is told (counts, rows), what each `digest.*` click does, and above all what is sent: only text the host builds, never text from the page.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, sid } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { Transcript } = require('../core/transcript-fixture');
const { cleanup } = require('../core/helpers');

test.after(cleanup);

const BLOCK = JSON.stringify({ v: 1, items: [
  { kind: 'question', id: 'O-4', text: 'Allow writing a hook?', options: [{ label: 'yes', recommended: true }, { label: 'no' }, { label: 'a\u202eb' }] },
  { kind: 'decision', n: 7, text: 'Use Mermaid', choice: 'Mermaid', undoable: true },
] });
const reply = (items = BLOCK) => `Here is the plan.\n\n\`\`\`familiar-digest\n${items}\n\`\`\`\n`;

/** An input channel that records what is sent; `sendResult` decides the answer. */
function makeInput() {
  const calls = { send: [], retry: [] };
  const state = { sendResult: { status: 'sent' }, waiting: false, gate: undefined };
  const row = () => ({ jobId: 'aa000001', cwd: '/w', state: state.waiting ? 'blocked' : 'done', waitingFor: state.waiting ? 'permission' : undefined, row: { id: 'aa000001', kind: 'background', pid: 7, state: state.waiting ? 'blocked' : 'done', status: state.waiting ? 'waiting' : undefined, waitingFor: state.waiting ? 'permission' : undefined, sessionId: sid(1), cwd: '/w' } });
  return {
    available: true, calls, state, tracking: false,
    agentRow: async () => row(), records: async () => [], commands: async () => undefined,
    send: async (sessionId, text, options) => {
      calls.send.push([sessionId, text, options && options.clientId]);
      if (state.gate) await state.gate;
      return state.sendResult;
    },
    retry: async (clientId) => { calls.retry.push(clientId); return { status: 'sent' }; },
    stop: async () => 'stopped', pressMode: async () => 'sent', reveal: async () => 'shown', sendNow: async () => ({ status: 'sent' }), takeBack: async () => ({ status: 'nothing' }), rewind: async () => 'shown', addDir: async () => ({ status: 'sent' }), poll: async () => {},
  };
}

function writeSession(t, tr) {
  const file = path.join(t.configDir, 'projects', '-work-docs', `${sid(1)}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, tr.text_());
  return file;
}

const lastCounts = (panel) => panel.got('digest.counts').slice(-1)[0];
const lastRows = (panel) => panel.got('digest.state').flatMap((m) => m.rows).reduce((all, r) => ({ ...all, [r.key]: r }), {});

async function open(build, options = {}) {
  const input = makeInput();
  const t = setup({ input, ...options });
  const tr = new Transcript();
  tr.user('start');
  build(tr);
  const file = writeSession(t, tr);
  const panel = await t.open(1);
  await waitFor(() => panel.got('digest.counts').length > 0 && !lastCounts(panel).scanning, 'the digest counts');
  return { t, input, panel, tr, file, entry: t.panels.entries.get(sid(1)) };
}

const click = (panel, type, payload) => panel.send({ v: 1, type, ...payload });
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

test('a reply with a block gives counts and the rows of the watched keys, built from the transcript', async () => {
  const { t, panel } = await open((tr) => tr.text(reply()));
  try {
    assert.deepEqual([lastCounts(panel).waiting, lastCounts(panel).decided], [1, 1]);
    click(panel, 'digest.watch', { keys: ['q:O-4', 'd:7', 'q:missing'] });
    await waitFor(() => panel.got('digest.state').length > 0, 'digest.state');
    const rows = lastRows(panel);
    assert.equal(rows['q:O-4'].state, 'open');
    assert.deepEqual(rows['q:O-4'].sends, ['O-4: yes', 'O-4: no', '']);
    assert.deepEqual(rows['q:O-4'].options.map((o) => o.safe), [true, true, false]);
    assert.equal(rows['q:O-4'].canSend, true);
    assert.equal(rows['d:7'].undoText, 'undo #7');
    assert.equal(rows['q:missing'], undefined);
  } finally {
    t.cleanup();
  }
});

test('a click sends the text the host builds, as the user bubble, and the draft is not touched', async () => {
  const { t, panel, input } = await open((tr) => tr.text(reply()));
  try {
    click(panel, 'digest.watch', { keys: ['q:O-4'] });
    click(panel, 'digest.answer', { key: 'q:O-4', option: 0 });
    await waitFor(() => input.calls.send.length === 1, 'the send');
    assert.deepEqual(input.calls.send[0].slice(0, 2), [sid(1), 'O-4: yes']);
    const pending = panel.got('input.pending').slice(-1)[0];
    assert.deepEqual(pending.items.map((i) => [i.text, i.state]), [['O-4: yes', 'sending']]);
    assert.equal(panel.got('composer.insert').length, 0, 'nothing went into the composer');
    assert.equal(panel.got('input.refused').length, 0);
  } finally {
    t.cleanup();
  }
});

test('the page cannot send text through the digest: extra fields are dropped and a bad option sends nothing', async () => {
  const { t, panel, input } = await open((tr) => tr.text(reply()));
  try {
    click(panel, 'digest.answer', { key: 'q:O-4', option: 0, text: 'rm -rf /', label: 'evil' });
    await waitFor(() => input.calls.send.length === 1, 'the send');
    assert.equal(input.calls.send[0][1], 'O-4: yes', 'the text is the host\'s');
    for (const bad of [{ key: 'q:O-4', option: 9 }, { key: 'q:O-4', option: 2 }, { key: 'q:nope', option: 0 }, { key: 'd:7', option: 0 }]) click(panel, 'digest.answer', bad);
    click(panel, 'digest.answer', { key: 'q:O-4', option: -1 });
    click(panel, 'digest.answer', { key: 'q:O-4' });
    await settle();
    assert.equal(input.calls.send.length, 1, 'an unsafe option, an unknown key, a decision and a bad index: 0 bytes');
  } finally {
    t.cleanup();
  }
});

test('two clicks 20 ms apart send once', async () => {
  const { t, panel, input } = await open((tr) => tr.text(reply()));
  try {
    let release;
    input.state.gate = new Promise((resolve) => { release = resolve; });
    click(panel, 'digest.answer', { key: 'q:O-4', option: 0 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    click(panel, 'digest.answer', { key: 'q:O-4', option: 1 });
    await settle();
    release();
    await settle();
    assert.equal(input.calls.send.length, 1);
  } finally {
    t.cleanup();
  }
});

test('a session that waits for an answer gets 0 bytes, and the row says why', async () => {
  const { t, panel, input } = await open((tr) => tr.text(reply()));
  try {
    input.state.waiting = true;
    click(panel, 'digest.watch', { keys: ['q:O-4'] });
    // The footer facts are read on a clock; ask for them now.
    await t.panels.composer.refresh(t.panels.entries.get(sid(1)), { maxAgeMs: 0 });
    await waitFor(() => lastRows(panel)['q:O-4'] && lastRows(panel)['q:O-4'].why === 'waiting', 'the waiting reason');
    assert.equal(lastRows(panel)['q:O-4'].canSend, false);
    click(panel, 'digest.answer', { key: 'q:O-4', option: 0 });
    await settle();
    assert.equal(input.calls.send.length, 0);
    click(panel, 'digest.answer', { key: 'q:O-4', option: 0, mode: 'draft' });
    await waitFor(() => panel.got('composer.insert').length === 1, 'the draft text');
    assert.equal(panel.got('composer.insert')[0].text, 'O-4: yes');
  } finally {
    t.cleanup();
  }
});

test('a refused send takes the bubble back without putting text in the box; Not sent offers Retry of the same text', async () => {
  const { t, panel, input } = await open((tr) => tr.text(reply()));
  try {
    input.state.sendResult = { status: 'refused', reason: 'waiting' };
    click(panel, 'digest.answer', { key: 'q:O-4', option: 0 });
    await waitFor(() => panel.got('input.dropped').length === 1, 'input.dropped');
    assert.equal(panel.got('input.refused').length, 0, 'input.refused would put the text in the box');
    input.state.sendResult = { status: 'failed' };
    click(panel, 'digest.watch', { keys: ['q:O-4'] });
    click(panel, 'digest.answer', { key: 'q:O-4', option: 1 });
    await waitFor(() => lastRows(panel)['q:O-4'] && lastRows(panel)['q:O-4'].state === 'failed', 'the failed row');
    click(panel, 'digest.retry', { key: 'q:O-4' });
    await waitFor(() => input.calls.retry.length === 1, 'the retry');
    assert.equal(input.calls.send.length, 2, 'one send per click, the retry goes through the channel\'s own retry');
    assert.equal(input.calls.send[1][1], 'O-4: no');
  } finally {
    t.cleanup();
  }
});

test('Shift (draft) inserts the same text and sends nothing', async () => {
  const { t, panel, input } = await open((tr) => tr.text(reply()));
  try {
    click(panel, 'digest.answer', { key: 'q:O-4', option: 1, mode: 'draft' });
    await waitFor(() => panel.got('composer.insert').length === 1, 'the insert');
    assert.deepEqual(panel.got('composer.insert')[0], { text: 'O-4: no', focus: true, v: 1, type: 'composer.insert' });
    assert.equal(input.calls.send.length, 0);
  } finally {
    t.cleanup();
  }
});

test('Undo puts undo #n in the composer and Something else quotes the question; neither sends', async () => {
  const { t, panel, input } = await open((tr) => tr.text(reply()));
  try {
    click(panel, 'digest.undo', { key: 'd:7' });
    click(panel, 'digest.other', { key: 'q:O-4' });
    await waitFor(() => panel.got('composer.insert').length === 2, 'two inserts');
    assert.equal(panel.got('composer.insert')[0].text, 'undo #7');
    assert.equal(panel.got('composer.insert')[1].text, '> Allow writing a hook?\nO-4: ');
    click(panel, 'digest.undo', { key: 'q:O-4' });
    click(panel, 'digest.other', { key: 'd:7' });
    await settle();
    assert.equal(panel.got('composer.insert').length, 2, 'Undo of a question and Other of a decision do nothing');
    assert.equal(input.calls.send.length, 0);
  } finally {
    t.cleanup();
  }
});

test('Seen is local: it leaves the count, is saved in the panel state and sends nothing', async () => {
  const { t, panel, input, entry } = await open((tr) => tr.text(reply()));
  try {
    click(panel, 'digest.watch', { keys: ['d:7'] });
    click(panel, 'digest.seen', { key: 'd:7' });
    await waitFor(() => lastCounts(panel).decided === 0, 'the count');
    assert.equal(lastRows(panel)['d:7'].state, 'seen');
    assert.deepEqual(entry.state.digest.seen.map((s) => s.key), ['d:7']);
    assert.equal(input.calls.send.length, 0);
    click(panel, 'digest.seen', { key: 'q:O-4' });
    await settle();
    assert.equal(entry.state.digest.seen.length, 1, 'a question cannot be marked Seen');
  } finally {
    t.cleanup();
  }
});

test('a later user message answers the item in real time, and one this panel sent is answered, not elsewhere', async () => {
  const { t, panel, input, tr, file } = await open((tr) => { tr.text(reply()); });
  try {
    click(panel, 'digest.watch', { keys: ['q:O-4', 'd:7'] });
    click(panel, 'digest.answer', { key: 'q:O-4', option: 0 });
    await waitFor(() => input.calls.send.length === 1, 'the send');
    const more = new Transcript();
    more.leaf = tr.leaf;
    more.user('O-4: yes');
    fs.appendFileSync(file, more.text_());
    await waitFor(() => lastRows(panel)['q:O-4'].state === 'answered', 'answered', 8000);
    assert.equal(lastRows(panel)['q:O-4'].answer, 'yes');
    assert.equal(lastCounts(panel).waiting, 0);
    // The terminal answers the decision: elsewhere does not apply to decisions, they are undone.
    const next = new Transcript();
    next.leaf = more.leaf;
    next.user('undo #7');
    fs.appendFileSync(file, next.text_());
    await waitFor(() => lastRows(panel)['d:7'].state === 'undone', 'undone', 8000);
  } finally {
    t.cleanup();
  }
});

test('a prompt typed elsewhere flips the row to answered in the session', async () => {
  const { t, panel, tr, file } = await open((tr) => { tr.text(reply()); });
  try {
    click(panel, 'digest.watch', { keys: ['q:O-4'] });
    const more = new Transcript();
    more.leaf = tr.leaf;
    more.user('O-4: no');
    fs.appendFileSync(file, more.text_());
    await waitFor(() => lastRows(panel)['q:O-4'] && lastRows(panel)['q:O-4'].state === 'elsewhere', 'elsewhere', 8000);
  } finally {
    t.cleanup();
  }
});

test('a newer reply with the same id supersedes the old row, and the old one sends nothing', async () => {
  const { t, panel, input, tr, file } = await open((tr) => { tr.text(reply()); });
  try {
    click(panel, 'digest.watch', { keys: ['q:O-4'] });
    const first = lastRows(panel)['q:O-4'] || (await waitFor(() => lastRows(panel)['q:O-4'], 'the row'), lastRows(panel)['q:O-4']);
    const more = new Transcript();
    more.leaf = tr.leaf;
    more.text(reply(JSON.stringify({ v: 1, items: [{ kind: 'question', id: 'O-4', text: 'Again?', options: [{ label: 'ok' }] }] })));
    fs.appendFileSync(file, more.text_());
    await waitFor(() => lastRows(panel)['q:O-4'].rev !== first.rev, 'the new revision', 8000);
    assert.equal(lastRows(panel)['q:O-4'].text, 'Again?');
    assert.equal(lastCounts(panel).waiting, 1);
    click(panel, 'digest.answer', { key: 'q:O-4', option: 1 });
    await settle();
    assert.equal(input.calls.send.length, 0, 'the new revision has one option; index 1 does not exist');
  } finally {
    t.cleanup();
  }
});

test('the dialog gets every row only while it is open', async () => {
  const { t, panel } = await open((tr) => { tr.text(reply()); });
  try {
    assert.equal(panel.got('digest.items').length, 0);
    click(panel, 'digest.open', { open: true });
    await waitFor(() => panel.got('digest.items').length === 1, 'digest.items');
    assert.deepEqual(panel.got('digest.items')[0].rows.map((r) => [r.key, r.section]), [['q:O-4', 'waiting'], ['d:7', 'decided']]);
    click(panel, 'digest.open', { open: false });
    await settle();
    const before = panel.got('digest.items').length;
    click(panel, 'digest.watch', { keys: ['q:O-4'] });
    await settle();
    assert.equal(panel.got('digest.items').length, before);
  } finally {
    t.cleanup();
  }
});

test('hostile replies: no block, an unreadable block, a version 2 block and html draw no row', async () => {
  const { t, panel } = await open((tr) => {
    tr.text('<img src=x onerror=alert(1)> plain reply');
    tr.text('```familiar-digest\n{"v":2,"items":[]}\n```');
    tr.text('```familiar-digest\nnot json\n```');
  });
  try {
    assert.deepEqual([lastCounts(panel).waiting, lastCounts(panel).decided], [0, 0]);
  } finally {
    t.cleanup();
  }
});
