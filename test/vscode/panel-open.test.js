'use strict';
// Opening on the host: the latest page of a large file before the whole, a new session that loads once its job is attached, a message sent
// before it is ready (held, sent once), and a read that fails or takes too long (one error, Retry). Fake editor, fake files under .cache.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { setup, sid, DOCS } = require('./panel-fixture');
const { Transcript } = require('../core/transcript-fixture');
const { cleanup } = require('../core/helpers');

test.after(cleanup);

function writeSession(t, n, text) {
  const file = path.join(t.configDir, 'projects', '-work-docs', `${sid(n)}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const big = () => {
  const tr = new Transcript();
  for (let i = 0; i < 1500; i += 1) {
    tr.user(`q${i} ${'x'.repeat(900)}`);
    tr.text(`a${i} ${'y'.repeat(900)}`);
  }
  return tr.text_();
};

const inits = (panel) => panel.got('transcript.init').filter((m) => m.status !== 'loading');

test('a large session: the latest page first, then the whole list with how far the numbers moved; a small one gets one init', async () => {
  const t = setup();
  try {
    writeSession(t, 1, big());
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length === 2, 'both inits');
    const [first, whole] = inits(panel);
    assert.ok(first.n < whole.n);
    assert.equal(first.history, undefined);
    assert.equal(whole.n, 3000);
    assert.equal(whole.history, whole.n - first.n);
    assert.match(first.items.at(-1).md, /^a1499/);
    writeSession(t, 2, new Transcript().text_());
    const tr = new Transcript();
    tr.user('hi');
    writeSession(t, 3, tr.text_());
    const small = await t.open(3);
    await waitFor(() => inits(small).length === 1, 'one init');
    assert.equal(inits(small)[0].history, undefined);
  } finally {
    t.cleanup();
  }
});

function makeInput(sent) {
  return {
    available: true, tracking: false,
    agentRow: async () => ({ state: 'done', row: { id: 'aa000501', kind: 'background', state: 'done' }, cwd: DOCS }),
    records: async () => [], commands: async () => undefined, poll: async () => {}, addDir: async () => ({ status: 'sent' }),
    send: async (sessionId, text, options) => { sent.push([sessionId, text, options.clientId]); return { status: 'sent' }; },
  };
}

test('new session: a message sent while it starts is held, goes out once after the attach, and the transcript loads without a tab switch', async () => {
  const sent = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const t = setup({ input: makeInput(sent), start: async (cwd) => { await gate; return { ok: true, jobId: 'aa000501', sessionId: sid(501), row: { id: 'aa000501', kind: 'background', sessionId: sid(501), cwd } }; } });
  try {
    t.fake.state.quickPick = (items) => items[0];
    t.panels.openNew(DOCS).catch(() => {});
    await waitFor(() => t.all.length === 1, 'the draft tab');
    const draft = t.all[0];
    draft.send({ v: 1, type: 'ready' });
    await waitFor(() => draft.got('composer.session').length > 0, 'the footer');
    assert.equal(draft.got('composer.session').at(-1).draft, true);
    // "Send now" (Ctrl or Cmd+Enter) is held too: there is no session to write to yet.
    draft.send({ v: 1, type: 'composer.send', text: 'first', clientId: 'c1', attachments: [], now: true });
    await waitFor(() => (draft.got('queue.items').at(-1) || { items: [] }).items.length === 1, 'the held item');
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.deepEqual(sent, [], 'nothing is written before the session exists');
    release();
    await waitFor(() => sent.length === 1, 'the send', 5000);
    assert.deepEqual(sent[0], [sid(501), 'first', 'c1']);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(sent.length, 1, 'once');
    assert.ok(inits(draft).some((m) => m.status === 'empty'), 'the new session\'s transcript was loaded, as empty and not as deleted');
    assert.equal((draft.got('queue.items').at(-1)).items.length, 0);
  } finally {
    t.cleanup();
  }
});

test('new session: /exit while it starts closes the tab and is never held or written', async () => {
  const sent = [];
  const t = setup({ input: makeInput(sent), start: () => new Promise(() => {}) });
  try {
    t.fake.state.quickPick = (items) => items[0];
    t.panels.openNew(DOCS).catch(() => {});
    await waitFor(() => t.all.length === 1, 'the draft tab');
    const draft = t.all[0];
    draft.send({ v: 1, type: 'ready' });
    await waitFor(() => draft.got('composer.session').length > 0, 'the footer');
    draft.send({ v: 1, type: 'composer.send', text: '/exit', clientId: 'x1', attachments: [] });
    await waitFor(() => draft.disposed, 'the tab closed');
    assert.deepEqual(sent, []);
  } finally {
    t.cleanup();
  }
});

test('a tab the user opens focuses the box once; a tab shown again does not', async () => {
  const t = setup();
  try {
    const panel = await t.open(1);
    await waitFor(() => panel.got('composer.focus').length === 1, 'the focus');
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('init').length === 2, 'the page again');
    assert.equal(panel.got('composer.focus').length, 1);
  } finally {
    t.cleanup();
  }
});

test('a read that cannot finish shows one error; Retry reads again', async () => {
  const t = setup();
  try {
    writeSession(t, 1, (() => { const tr = new Transcript(); tr.user('hi'); return tr.text_(); })());
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length === 1, 'the first init');
    const entry = t.panels.entries.get(sid(1));
    t.panels.transcripts.drop(entry);
    const patient = t.panels.transcripts.loadTimeoutMs;
    t.panels.transcripts.loadTimeoutMs = 1;
    const read = t.panels.transcripts.load.bind(t.panels.transcripts);
    t.panels.transcripts.load = () => new Promise((resolve) => setTimeout(resolve, 30));
    await t.panels.transcripts.onReady(entry);
    assert.equal(panel.got('transcript.status').at(-1).status, 'error');
    t.panels.transcripts.load = read;
    // The one millisecond is for the read that cannot finish, not for the one Retry starts.
    t.panels.transcripts.loadTimeoutMs = patient;
    panel.send({ v: 1, type: 'transcript.retry' });
    await waitFor(() => inits(panel).length === 2, 'the retried read');
    assert.equal(inits(panel).at(-1).n, 1);
  } finally {
    t.cleanup();
  }
});
