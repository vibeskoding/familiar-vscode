'use strict';
// The header pill of the chat panel: the figures of the session's own edits (counted from its transcript, no git, no trust gate), the
// cadence of the reads, and the changes view a click opens.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { cleanup, tempDir } = require('../core/helpers');
const { setup, sid, DOCS, OTHER } = require('./panel-fixture');

test.after(cleanup);

/** Let promise callbacks run (setImmediate is not mocked by mock.timers). */
const flush = () => new Promise((resolve) => setImmediate(resolve));
const lastView = (panel) => [...panel.got('init'), ...panel.got('diff')].map((m) => m.diff).filter((d) => d !== undefined).pop();

// ---------- the pill, with the reader stubbed ----------

test('the pill: the figures of the session reach the page as text, tooltip and accessible name', async () => {
  const t = setup();
  try {
    const panel = await t.open(1);
    await waitFor(() => t.calls.readEdits.length > 0, 'the read');
    const view = panel.got('init')[0].diff || (await waitFor(() => panel.got('diff')[0], 'the diff message')).diff;
    assert.deepEqual(view, {
      added: '+12', removed: '−3', aria: '12 lines added, 3 lines removed in this session',
      tip: '1 file changed in work-docs: 12 added, 3 removed. Click to review',
    });
    assert.ok(t.calls.readEdits[0].signal, 'a read ends with the extension');
  } finally {
    t.cleanup();
  }
});

test('the pill: abbreviates large figures, and hides when the session has no edits or no transcript', async () => {
  const states = { edits: { files: 2, added: 925, removed: 5512 }, none: null, empty: { files: 0, added: 0, removed: 0 } };
  for (const [name, edits] of Object.entries(states)) {
    const t = setup({ edits });
    try {
      const panel = await t.open(1);
      await waitFor(() => t.calls.readEdits.length > 0, 'read');
      await flush();
      const last = lastView(panel);
      if (name === 'edits') assert.deepEqual([last.added, last.removed], ['+925', '−5.5k']);
      else assert.equal(last, null, name);
    } finally {
      t.cleanup();
    }
  }
});

test('the pill: a folder that is outside the open folders or untrusted still counts the session\'s edits (nothing is read from the folder)', async () => {
  const t = setup({ fake: { trusted: false } });
  try {
    await t.panels.open({ sessionId: sid(1), name: 'elsewhere', cwd: OTHER });
    const panel = t.all[0];
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('init').length, 'init');
    await waitFor(() => t.calls.readEdits.length > 0, 'a read');
    await flush();
    assert.equal(lastView(panel).added, '+12');
    assert.equal(lastView(panel).off, undefined, 'there is no dash');
  } finally {
    t.cleanup();
  }
});

test('the pill: a read within 2 seconds of the last is reused, a forced one is fresh, a failed read keeps the last figures', async () => {
  let fail = false;
  const t = setup({ edits: () => (fail ? new Error('unreadable') : { files: 1, added: 5, removed: 0 }) });
  try {
    await t.open(1);
    const entry1 = t.panels.entries.get(sid(1));
    await waitFor(() => entry1.result, 'the first read to finish');
    await entry1.poller.trigger();
    await entry1.poller.trigger();
    assert.equal(t.calls.readEdits.length, 1, 'throttled');
    fail = true;
    await entry1.poller.trigger({ force: true });
    assert.equal(t.calls.readEdits.length, 2);
    assert.equal(entry1.view.added, '+5', 'the last figures stay');
  } finally {
    t.cleanup();
  }
});

test('closing a tab aborts the read behind it: the signal ends, nothing is posted afterwards, no timer stays', async () => {
  let signal;
  const t = setup();
  try {
    t.panels.readEdits = (entry, given) => { signal = given; return new Promise((resolve, reject) => given.addEventListener('abort', () => reject(given.reason), { once: true })); };
    await t.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS });
    const panel = t.all[0];
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => signal, 'the read to start');
    assert.equal(signal.aborted, false);
    panel.dispose();
    assert.equal(signal.aborted, true, 'the closed tab ended its read');
    await flush();
    assert.deepEqual(panel.got('diff'), []);
    assert.equal(t.life.pending.size, 0);
  } finally {
    t.cleanup();
  }
});

test('reads never overlap: reveal, view state, ready and clicks together keep one read in flight', async () => {
  let inflight = 0;
  let worst = 0;
  const t = setup();
  try {
    t.panels.readEdits = async () => {
      inflight += 1;
      worst = Math.max(worst, inflight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inflight -= 1;
      return { files: 1, added: 1, removed: 0 };
    };
    await t.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS });
    const panel = t.all[0];
    panel.send({ v: 1, type: 'ready' });
    panel.hide();
    panel.show();
    await t.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS });
    panel.send({ v: 1, type: 'diff.open' });
    t.panels.refreshAll();
    await waitFor(() => t.panels.entries.get(sid(1)).view, 'a figure');
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(worst, 1, 'one read at a time');
  } finally {
    t.cleanup();
  }
});

// ---------- the real reader: the session's transcript ----------

const FILE_A = path.join(DOCS, 'a.txt');
const FILE_B = path.join(DOCS, 'sub', 'b.txt');
const use = (id, name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const created = (id) => JSON.stringify({ type: 'user', toolUseResult: { type: 'create' }, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
/** A mixed session: a new file of 3 lines (Write), a one-line Edit of it, and a two-edit MultiEdit of a file that already existed. */
const MIXED = [
  use('w1', 'Write', { file_path: FILE_A, content: 'one\ntwo\nthree\n' }), created('w1'),
  use('e1', 'Edit', { file_path: FILE_A, old_string: 'two', new_string: 'TWO\nTWO2' }),
  use('m1', 'MultiEdit', { file_path: FILE_B, edits: [{ old_string: 'x\ny', new_string: 'x\nz' }, { old_string: 'gone', new_string: '' }] }),
];

async function real(lines, options = {}) {
  const file = path.join(tempDir('test-pill-'), 'session.jsonl');
  fs.writeFileSync(file, lines.length ? `${lines.join('\n')}\n` : '');
  const t = setup({ edits: false, diffOptions: { transcriptFile: () => file, readDisk: async () => options.disk }, fake: options.fake });
  const panel = await t.open(1);
  return { t, panel, file };
}

test('the pill counts the lines of the session\'s own Write, Edit and MultiEdit calls, summed over files, with no git and no trust', async () => {
  const s = await real(MIXED, { fake: { trusted: false } });
  try {
    await waitFor(() => lastView(s.panel), 'the figures');
    // Write: +3. Edit: -1 +2. MultiEdit: edit 1 shares its context line "x" so it is -1 +1; edit 2 removes 1 line and adds none.
    assert.deepEqual(lastView(s.panel), {
      added: '+6', removed: '−3', aria: '6 lines added, 3 lines removed in this session',
      tip: '2 files changed in work-docs: 6 added, 3 removed. Click to review',
    });
  } finally {
    s.t.cleanup();
  }
});

test('the pill: the figures equal the sum of the figures of the edited files, and the changes view lists the same files', async () => {
  const s = await real(MIXED);
  try {
    await waitFor(() => lastView(s.panel), 'the figures');
    const diffrebuild = require('../../src/core/diffrebuild');
    const planned = diffrebuild.plan(await diffrebuild.scanTranscript(s.file), { cwd: DOCS, roots: [DOCS] });
    const files = diffrebuild.listFiles(planned);
    assert.deepEqual(files.map((f) => [f.name, f.added, f.removed]), [['a.txt', 5, 1], ['b.txt', 1, 2]]);
    const sum = diffrebuild.summary(planned);
    assert.deepEqual(sum, { files: 2, added: files.reduce((n, f) => n + f.added, 0), removed: files.reduce((n, f) => n + f.removed, 0) });
    assert.deepEqual([sum.added, sum.removed], [6, 3]);
    s.panel.send({ v: 1, type: 'diff.open' });
    const call = await waitFor(() => s.t.fake.state.executed.find((e) => e[0] === 'vscode.changes'), 'vscode.changes');
    assert.equal(call[1], 'Changes in Session 1 · 2 files');
    assert.deepEqual(call[2].map((r) => path.basename(r[0].fsPath)), ['a.txt', 'b.txt']);
  } finally {
    s.t.cleanup();
  }
});

test('the pill: a session without edits shows no pill, a failed call counts nothing, and a new edit shows after the transcript grows', async () => {
  const none = await real([JSON.stringify({ type: 'user', message: { content: 'hello' } })]);
  try {
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(lastView(none.panel), null);
  } finally {
    none.t.cleanup();
  }
  const failed = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'e1', is_error: true, content: 'no' }] } });
  const bad = await real([use('e1', 'Edit', { file_path: FILE_A, old_string: 'a', new_string: 'b' }), failed]);
  try {
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(lastView(bad.panel), null, 'the failed call changed nothing');
    fs.appendFileSync(bad.file, `${use('e2', 'Edit', { file_path: FILE_A, old_string: 'a', new_string: 'b\nc' })}\n`);
    await bad.t.panels.entries.get(sid(1)).poller.trigger({ force: true });
    assert.equal(lastView(bad.panel).added, '+2');
  } finally {
    bad.t.cleanup();
  }
});

test('click on the pill: one changes tab with a section per edited file; the tab is closed and opened again on the next click', async () => {
  const s = await real(MIXED);
  try {
    await waitFor(() => lastView(s.panel), 'the figures');
    s.panel.send({ v: 1, type: 'diff.open' });
    const first = await waitFor(() => s.t.fake.state.executed.find((e) => e[0] === 'vscode.changes'), 'vscode.changes');
    const [a, b] = first[2];
    assert.equal(a[1], undefined, 'a file the session created has no left side');
    assert.equal(a[2].scheme, 'familiar-diff');
    assert.ok(b[1] && b[2], 'an edited file has both sides');
    assert.deepEqual(s.t.fake.state.closedTabs, []);
    s.t.fake.state.tabGroups.push({ tabs: [{ label: first[1] }] });
    await waitFor(() => !s.t.panels.entries.get(sid(1)).opening, 'the first click to finish');
    s.panel.send({ v: 1, type: 'diff.open' });
    await waitFor(() => s.t.fake.state.executed.filter((e) => e[0] === 'vscode.changes').length === 2, 'the second view');
    assert.deepEqual(s.t.fake.state.closedTabs, [first[1]]);
  } finally {
    s.t.cleanup();
  }
});

test('click on the pill: the title says one file in the singular; nothing opens for a session without edits', async () => {
  const one = await real([use('w1', 'Write', { file_path: FILE_A, content: 'x' }), created('w1')]);
  try {
    await waitFor(() => lastView(one.panel), 'the figures');
    one.panel.send({ v: 1, type: 'diff.open' });
    const call = await waitFor(() => one.t.fake.state.executed.find((e) => e[0] === 'vscode.changes'), 'vscode.changes');
    assert.equal(call[1], 'Changes in Session 1 · 1 file');
  } finally {
    one.t.cleanup();
  }
  const none = await real([]);
  try {
    none.panel.send({ v: 1, type: 'diff.open' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(none.t.fake.state.executed.some((e) => e[0] === 'vscode.changes'), false);
  } finally {
    none.t.cleanup();
  }
});

test('click on the pill: a failure to open the changes shows one fixed sentence, never a path', async () => {
  const s = await real(MIXED);
  try {
    s.t.fake.vscode.commands.registerCommand('vscode.changes', () => { throw new Error(`fatal: ${DOCS}/secret failed`); });
    await waitFor(() => lastView(s.panel), 'the figures');
    s.panel.send({ v: 1, type: 'diff.open' });
    await waitFor(() => s.t.fake.state.messages.some((m) => m.level === 'error'), 'the notice');
    assert.deepEqual(s.t.fake.state.messages.filter((m) => m.level === 'error').map((m) => m.message), ['The changes could not be opened']);
  } finally {
    s.t.cleanup();
  }
});
