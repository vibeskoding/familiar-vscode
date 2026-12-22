'use strict';
// Shared helpers of the digest security tests (review of 2026-12-22, record .cache/20261222_chat-panel/reviews/digest-security.md).
// The host fixture mirrors test/vscode/panel-digest.test.js: a fake editor, a session file under .cache and a fake input channel that records what is sent.
const fs = require('fs');
const path = require('path');
const { setup, sid } = require('../vscode/panel-fixture');
const { waitFor } = require('../vscode/harness');
const { Transcript } = require('../core/transcript-fixture');

/** A reply that ends with a digest block holding `items` (an array or a ready JSON string). */
const reply = (items) => `Plan.\n\n\`\`\`familiar-digest\n${typeof items === 'string' ? items : JSON.stringify({ v: 1, items })}\n\`\`\`\n`;
const question = (id, text, labels) => ({ kind: 'question', id, text, options: labels.map((label) => ({ label })) });

/** An input channel that records every send and retry; `state.sendResult` decides the answer. */
function makeInput() {
  const calls = { send: [], retry: [] };
  const state = { sendResult: { status: 'sent' } };
  const row = () => ({ jobId: 'aa000001', cwd: '/w', state: 'done', row: { id: 'aa000001', kind: 'background', pid: 7, state: 'done', sessionId: sid(1), cwd: '/w' } });
  return {
    available: true, calls, state, tracking: false,
    agentRow: async () => row(), records: async () => [], commands: async () => undefined,
    send: async (sessionId, text, options) => { calls.send.push([sessionId, text, options && options.clientId]); return state.sendResult; },
    retry: async (clientId) => { calls.retry.push(clientId); return { status: 'sent' }; },
    stop: async () => 'stopped', pressMode: async () => 'sent', reveal: async () => 'shown', sendNow: async () => ({ status: 'sent' }), takeBack: async () => ({ status: 'nothing' }), rewind: async () => 'shown', addDir: async () => ({ status: 'sent' }), poll: async () => {},
  };
}

const lastCounts = (panel) => panel.got('digest.counts').slice(-1)[0];
// A key the host does not hold (yet) comes back as `{ key, state: 'missing' }` (inline cards use it); it is not a row, so a wait for a row is not fooled by it.
const lastRows = (panel) => panel.got('digest.state').flatMap((m) => m.rows).reduce((all, r) => (r.state === 'missing' ? { ...all, [r.key]: undefined } : { ...all, [r.key]: r }), {});
const click = (panel, type, payload) => panel.send({ v: 1, type, ...payload });
const settle = () => new Promise((resolve) => setTimeout(resolve, 80));

/** Open session 1 with a transcript built by `build(tr)`; resolves `{ t, input, panel, tr, file, append }`. `append(build)` adds records to the file and the same Transcript object (unique uuids). */
async function open(build, { waitScan, ...options } = {}) {
  const input = makeInput();
  const t = setup({ input, ...options });
  const tr = new Transcript();
  tr.user('start');
  build(tr);
  const file = path.join(t.configDir, 'projects', '-work-docs', `${sid(1)}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, tr.text_());
  let panel;
  try {
    panel = await t.open(1);
    // `waitScan: false` for a test that asserts on the scan itself (a stalled scan must fail that test, not hang the run).
    await waitFor(() => panel.got('digest.counts').length > 0 && (waitScan === false || !lastCounts(panel).scanning), 'the digest counts', 15000);
  } catch (error) {
    t.cleanup();
    throw error;
  }
  const append = (more) => {
    const from = tr.lines.length;
    more(tr);
    fs.appendFileSync(file, `${tr.lines.slice(from).join('\n')}\n`);
  };
  return { t, input, panel, tr, file, append };
}

/** Watch `keys` and resolve the revision id of each. */
async function revs(panel, keys) {
  click(panel, 'digest.watch', { keys });
  await waitFor(() => keys.every((k) => lastRows(panel)[k]), 'the watched rows');
  return Object.fromEntries(keys.map((k) => [k, lastRows(panel)[k].rev]));
}

module.exports = { reply, question, makeInput, lastCounts, lastRows, click, settle, open, revs, waitFor };
