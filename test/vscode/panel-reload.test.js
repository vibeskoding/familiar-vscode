'use strict';
// A panel restored after Reload Window, and the page's Reload panel button. Fake editor.
const test = require('node:test');
const assert = require('node:assert/strict');
const { waitFor } = require('./harness');
const { setup, sid, DOCS } = require('./panel-fixture');
const { FakeWebviewPanel } = require('./fake-vscode');
const { cleanup } = require('../core/helpers');
const panelProtocol = require('../../src/core/panel-protocol');

test.after(cleanup);

const restored = () => new FakeWebviewPanel('familiar.panel', 'New session', {}, {}, 'https://fake.vscode-cdn.net');
const draftState = { v: panelProtocol.STATE_VERSION, draftId: 'nabc1', title: 'New session', bookmarksOpen: false, cwd: DOCS };

test('a restored new-session tab offers Retry instead of starting for ever, keeps what was held, and sends it once after the retry', async () => {
  const sent = [];
  const input = {
    available: true, tracking: false,
    agentRow: async () => ({ state: 'done', row: { id: 'aa000501', kind: 'background', state: 'done' }, cwd: DOCS }),
    records: async () => [], commands: async () => undefined, poll: async () => {}, addDir: async () => ({ status: 'sent' }),
    send: async (sessionId, text, options) => { sent.push([sessionId, text, options.clientId]); return { status: 'sent' }; },
  };
  const t = setup({ input, start: async (cwd) => ({ ok: true, jobId: 'aa000501', sessionId: sid(501), row: { id: 'aa000501', kind: 'background', sessionId: sid(501), cwd } }) });
  try {
    await t.context.globalState.update('familiar.sendQueue', { 'draft:nabc1': [{ id: 'c9', text: 'typed before the reload', files: [], named: [] }] });
    const panel = restored();
    await t.panels.revive(panel, draftState);
    assert.match(panel.webview.html, /class="boot-line" role="status">Starting the session…</);
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('transcript.status').some((m) => m.status === 'startFailed'), 'the offer of Retry');
    assert.equal(panel.got('transcript.status').at(-1).note, 'The window reloaded before the session started');
    await waitFor(() => (panel.got('queue.items').at(-1) || { items: [] }).items.length === 1, 'the held item');
    panel.send({ v: 1, type: 'transcript.retry' });
    await waitFor(() => sent.length === 1, 'the send', 5000);
    assert.deepEqual(sent[0], [sid(501), 'typed before the reload', 'c9']);
    await waitFor(() => !(t.context.globalState.get('familiar.sendQueue') || {})['draft:nabc1'], 'the draft key dropped');
  } finally {
    t.cleanup();
  }
});

test('panel.reload builds the page again with a fresh nonce; a restored session page is the loading page', async () => {
  const t = setup();
  try {
    const panel = await t.open(1);
    const before = panel.webview.html;
    assert.match(before, /class="boot-line" role="status">Loading this session…</);
    panel.send({ v: 1, type: 'panel.reload' });
    await waitFor(() => panel.webview.html !== before, 'the new page');
    assert.match(panel.webview.html, /id="boot-reload"/);
  } finally {
    t.cleanup();
  }
});
